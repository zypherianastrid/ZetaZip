use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};

use bzip2::read::BzDecoder;
use flate2::read::DeflateDecoder;
use serde::Serialize;
use tempfile::TempDir;
use ts_rs::TS;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod as ZipCompressionMethod, ZipArchive, ZipWriter};

use crate::engine::{
    engine_for_format, ArchiveFormatKind, CompressionMethod, ConflictPolicy, CreateArchiveOptions,
    ExtractArchiveOptions,
};
use crate::error::ArchiveError;
use crate::jobs::{JobContext, JobKind};
use crate::security::path_guard::sanitize_entry_path;
use crate::security::{SecretString, SecurityLimits};

const MAX_IN_MEMORY_SCAN_BYTES: u64 = 512 * 1024 * 1024; // 512 MiB cap for deep raw scan
const ZIP_LFH_SIG: &[u8; 4] = b"PK\x03\x04";
const ZIP_CDH_SIG: &[u8; 4] = b"PK\x01\x02";
const ZIP_EOCD_SIG: &[u8; 4] = b"PK\x05\x06";
const ZIP_DD_SIG: &[u8; 4] = b"PK\x07\x08";

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub struct RepairArchiveResult {
    pub source_path: String,
    pub output_path: String,
    pub strategy: String,
    pub recovered_entries: usize,
    pub skipped_entries: usize,
    pub salvaged_partial_entries: usize,
    #[ts(type = "number")]
    pub recovered_bytes: u64,
    pub notes: Vec<String>,
}

/// Splits an archive filename into `(stem, ext)` preserving compound `.tar.*` extensions.
fn split_archive_stem_and_ext(file_name: &str) -> (&str, &str) {
    let lower = file_name.to_ascii_lowercase();
    for compound in [".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst"] {
        if lower.ends_with(compound) {
            let cut = file_name.len() - compound.len();
            return (&file_name[..cut], &file_name[cut + 1..]);
        }
    }
    if let Some(dot) = file_name.rfind('.') {
        if dot > 0 && dot + 1 < file_name.len() {
            return (&file_name[..dot], &file_name[dot + 1..]);
        }
    }
    (file_name, "zip")
}

/// Builds a non-destructive destination path like `<dir>/<stem>.repaired.<ext>`.
pub fn unique_repaired_output_path(source: &Path, target_ext: &str) -> PathBuf {
    let parent = source.parent().unwrap_or_else(|| Path::new("."));
    let fname = source
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("archive");
    let (stem, _) = split_archive_stem_and_ext(fname);
    let clean_ext = target_ext.trim_start_matches('.');

    let first = parent.join(format!("{stem}.repaired.{clean_ext}"));
    if !first.exists() {
        return first;
    }
    for idx in 2..=999 {
        let candidate = parent.join(format!("{stem}.repaired-{idx}.{clean_ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    parent.join(format!("{stem}.repaired-{}.{clean_ext}", uuid::Uuid::new_v4()))
}

fn read_bounded_salvage<R: Read>(
    reader: &mut R,
    max_bytes: u64,
) -> (Vec<u8>, Option<std::io::Error>) {
    let mut out = Vec::new();
    let mut chunk = [0u8; 32 * 1024];
    loop {
        let remaining = max_bytes.saturating_sub(out.len() as u64);
        if remaining == 0 {
            return (
                out,
                Some(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Entry exceeds safety size limit",
                )),
            );
        }
        let want = (remaining as usize).min(chunk.len());
        match reader.read(&mut chunk[..want]) {
            Ok(0) => return (out, None),
            Ok(n) => out.extend_from_slice(&chunk[..n]),
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return (out, Some(e)),
        }
    }
}

fn find_bytes(haystack: &[u8], needle: &[u8], start: usize) -> Option<usize> {
    if start >= haystack.len() || needle.is_empty() || haystack.len() - start < needle.len() {
        return None;
    }
    haystack[start..]
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|pos| pos + start)
}

fn find_next_zip_boundary(data: &[u8], start: usize) -> (usize, bool) {
    let candidates = [
        (find_bytes(data, ZIP_DD_SIG, start), true),
        (find_bytes(data, ZIP_LFH_SIG, start), false),
        (find_bytes(data, ZIP_CDH_SIG, start), false),
        (find_bytes(data, ZIP_EOCD_SIG, start), false),
    ];
    let mut best: Option<(usize, bool)> = None;
    for (pos_opt, is_dd) in candidates {
        if let Some(pos) = pos_opt {
            if best.is_none_or(|(b, _)| pos < b) {
                best = Some((pos, is_dd));
            }
        }
    }
    best.unwrap_or((data.len(), false))
}

fn persist_temp_file(tmp_path: &Path, dest_path: &Path) -> Result<(), ArchiveError> {
    if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    if fs::rename(tmp_path, dest_path).is_err() {
        fs::copy(tmp_path, dest_path)?;
        let _ = fs::remove_file(tmp_path);
    }
    Ok(())
}

fn repair_zip_standard(
    source_path: &Path,
    dest_path: &Path,
    limits: &SecurityLimits,
    password: Option<&SecretString>,
) -> Result<RepairArchiveResult, ArchiveError> {
    let file = File::open(source_path)?;
    let mut archive = ZipArchive::new(BufReader::new(file))
        .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;

    let tmp_dir = TempDir::new()?;
    let tmp_out = tmp_dir.path().join("repaired.zip");
    let out_file = File::create(&tmp_out)?;
    let mut writer = ZipWriter::new(out_file);

    let mut recovered_entries = 0usize;
    let mut skipped_entries = 0usize;
    let mut recovered_bytes = 0u64;
    let mut notes = Vec::new();
    let mut seen = HashSet::new();

    let total = archive.len();
    for idx in 0..total {
        if recovered_entries >= limits.max_entries {
            notes.push(format!("Reached safety entry limit ({}).", limits.max_entries));
            break;
        }
        let open_res = match password {
            Some(pw) if !pw.is_empty() => archive.by_index_decrypt(idx, pw.expose().as_bytes()),
            _ => archive.by_index(idx),
        };
        let mut entry = match open_res {
            Ok(e) => e,
            Err(e) => {
                skipped_entries += 1;
                if notes.len() < 8 {
                    notes.push(format!("Skipped unreadable entry #{idx}: {e}"));
                }
                continue;
            }
        };

        let raw_name = entry.name().to_string();
        let is_dir = entry.is_dir() || raw_name.ends_with('/') || raw_name.ends_with('\\');
        let clean_rel = match sanitize_entry_path(raw_name.trim_end_matches(['/', '\\'])) {
            Ok(p) => p,
            Err(_) => {
                skipped_entries += 1;
                if notes.len() < 8 {
                    notes.push(format!("Blocked unsafe entry path: {raw_name}"));
                }
                continue;
            }
        };
        let zip_name = clean_rel.to_string_lossy().replace('\\', "/");

        if is_dir {
            let dir_key = format!("{zip_name}/");
            if seen.insert(dir_key.clone()) {
                let _ = writer.add_directory(dir_key, SimpleFileOptions::default());
            }
            continue;
        }
        if !seen.insert(zip_name.clone()) {
            continue;
        }

        let remaining = limits.max_total_uncompressed_bytes.saturating_sub(recovered_bytes);
        let (buf, read_err) = read_bounded_salvage(&mut entry, remaining);
        if let Some(err) = read_err {
            if buf.is_empty() {
                skipped_entries += 1;
                if notes.len() < 8 {
                    notes.push(format!("Skipped damaged entry '{zip_name}': {err}"));
                }
                continue;
            }
            skipped_entries += 1;
            if notes.len() < 8 {
                notes.push(format!(
                    "Damaged entry '{zip_name}' skipped during standard pass ({err})"
                ));
            }
            continue;
        }

        let opts = SimpleFileOptions::default().compression_method(ZipCompressionMethod::Deflated);
        if let Err(e) = writer
            .start_file(&zip_name, opts)
            .and_then(|_| Ok(writer.write_all(&buf)?))
        {
            skipped_entries += 1;
            if notes.len() < 8 {
                notes.push(format!("Failed writing '{zip_name}': {e}"));
            }
            continue;
        }
        recovered_bytes = recovered_bytes.saturating_add(buf.len() as u64);
        recovered_entries += 1;
    }

    if total > 0 && recovered_entries == 0 && skipped_entries > 0 {
        return Err(ArchiveError::IntegrityFailed(
            "No intact entries found during standard ZIP pass".into(),
        ));
    }

    writer
        .finish()
        .map_err(|e| ArchiveError::Internal(format!("Failed finalizing repaired ZIP: {e}")))?;
    persist_temp_file(&tmp_out, dest_path)?;

    if skipped_entries == 0 {
        notes.push("All entries verified intact and archive structure rebuilt cleanly.".into());
    }

    Ok(RepairArchiveResult {
        source_path: source_path.to_string_lossy().into_owned(),
        output_path: dest_path.to_string_lossy().into_owned(),
        strategy: "zip-central-directory-rebuild".into(),
        recovered_entries,
        skipped_entries,
        salvaged_partial_entries: 0,
        recovered_bytes,
        notes,
    })
}

fn decompress_zip_payload(
    method: u16,
    payload: &[u8],
    max_bytes: u64,
) -> Result<(Vec<u8>, bool), String> {
    match method {
        0 => {
            if payload.len() as u64 > max_bytes {
                return Err("Stored entry exceeds safety size limit".into());
            }
            Ok((payload.to_vec(), false))
        }
        8 => {
            let mut decoder = DeflateDecoder::new(payload);
            let (buf, err) = read_bounded_salvage(&mut decoder, max_bytes);
            if err.is_none() {
                Ok((buf, false))
            } else if !buf.is_empty() {
                Ok((buf, true))
            } else {
                Err(err.map(|e| e.to_string()).unwrap_or_default())
            }
        }
        12 => {
            let mut decoder = BzDecoder::new(payload);
            let (buf, err) = read_bounded_salvage(&mut decoder, max_bytes);
            if err.is_none() {
                Ok((buf, false))
            } else if !buf.is_empty() {
                Ok((buf, true))
            } else {
                Err(err.map(|e| e.to_string()).unwrap_or_default())
            }
        }
        93 => {
            let mut decoder = zstd::stream::Decoder::new(payload)
                .map_err(|e| format!("Zstd init failed: {e}"))?;
            let (buf, err) = read_bounded_salvage(&mut decoder, max_bytes);
            if err.is_none() {
                Ok((buf, false))
            } else if !buf.is_empty() {
                Ok((buf, true))
            } else {
                Err(err.map(|e| e.to_string()).unwrap_or_default())
            }
        }
        other => Err(format!("Unsupported compression method {other}")),
    }
}

fn repair_zip_deep_scan(
    source_path: &Path,
    dest_path: &Path,
    limits: &SecurityLimits,
) -> Result<RepairArchiveResult, ArchiveError> {
    let meta = fs::metadata(source_path)?;
    if meta.len() > MAX_IN_MEMORY_SCAN_BYTES {
        return Err(ArchiveError::IntegrityFailed(
            "Corrupt ZIP exceeds 512 MiB deep-scan memory limit".into(),
        ));
    }

    let data = fs::read(source_path)?;
    let tmp_dir = TempDir::new()?;
    let tmp_out = tmp_dir.path().join("repaired.zip");
    let out_file = File::create(&tmp_out)?;
    let mut writer = ZipWriter::new(out_file);

    let mut recovered_entries = 0usize;
    let mut salvaged_partial_entries = 0usize;
    let mut skipped_entries = 0usize;
    let mut recovered_bytes = 0u64;
    let mut notes = Vec::new();
    let mut seen = HashSet::new();

    let mut cursor = 0usize;
    while let Some(pos) = find_bytes(&data, ZIP_LFH_SIG, cursor) {
        if recovered_entries + salvaged_partial_entries >= limits.max_entries {
            notes.push(format!("Reached safety entry limit ({}).", limits.max_entries));
            break;
        }
        if pos + 30 > data.len() {
            break;
        }

        let flags = u16::from_le_bytes([data[pos + 6], data[pos + 7]]);
        let method = u16::from_le_bytes([data[pos + 8], data[pos + 9]]);
        let header_crc = u32::from_le_bytes([
            data[pos + 14],
            data[pos + 15],
            data[pos + 16],
            data[pos + 17],
        ]);
        let comp_size = u32::from_le_bytes([
            data[pos + 18],
            data[pos + 19],
            data[pos + 20],
            data[pos + 21],
        ]) as usize;
        let name_len = u16::from_le_bytes([data[pos + 26], data[pos + 27]]) as usize;
        let extra_len = u16::from_le_bytes([data[pos + 28], data[pos + 29]]) as usize;

        if name_len == 0 || name_len > 4096 || pos + 30 + name_len + extra_len > data.len() {
            cursor = pos + 4;
            continue;
        }
        if !matches!(method, 0 | 8 | 12 | 93) {
            cursor = pos + 4;
            continue;
        }

        let name_bytes = &data[pos + 30..pos + 30 + name_len];
        let Ok(raw_name) = std::str::from_utf8(name_bytes) else {
            cursor = pos + 4;
            continue;
        };

        let is_dir = raw_name.ends_with('/') || raw_name.ends_with('\\');
        let clean_rel = match sanitize_entry_path(raw_name.trim_end_matches(['/', '\\'])) {
            Ok(p) => p,
            Err(_) => {
                skipped_entries += 1;
                if notes.len() < 8 {
                    notes.push(format!("Blocked unsafe path during deep scan: {raw_name}"));
                }
                cursor = pos + 30 + name_len + extra_len;
                continue;
            }
        };
        let zip_name = clean_rel.to_string_lossy().replace('\\', "/");

        let payload_start = pos + 30 + name_len + extra_len;
        if is_dir {
            let dir_key = format!("{zip_name}/");
            if seen.insert(dir_key.clone()) {
                let _ = writer.add_directory(dir_key, SimpleFileOptions::default());
            }
            cursor = payload_start;
            continue;
        }

        if (flags & 0x0001) != 0 {
            skipped_entries += 1;
            if notes.len() < 8 {
                notes.push(format!(
                    "Skipped encrypted entry '{zip_name}' (cannot raw-salvage without intact header/key)"
                ));
            }
            cursor = payload_start;
            continue;
        }

        let has_data_descriptor = (flags & 0x0008) != 0;
        let payload_end = if !has_data_descriptor && comp_size > 0 && payload_start + comp_size <= data.len() {
            payload_start + comp_size
        } else {
            let (bound, _) = find_next_zip_boundary(&data, payload_start);
            bound
        };
        let payload = &data[payload_start..payload_end];

        let remaining = limits.max_total_uncompressed_bytes.saturating_sub(recovered_bytes);
        match decompress_zip_payload(method, payload, remaining) {
            Ok((buf, is_partial)) => {
                if !seen.insert(zip_name.clone()) {
                    cursor = payload_end.max(pos + 4);
                    continue;
                }
                let actual_crc = crc32fast::hash(&buf);
                let crc_mismatch = !is_partial && header_crc != 0 && !has_data_descriptor && actual_crc != header_crc;

                let opts = SimpleFileOptions::default()
                    .compression_method(ZipCompressionMethod::Deflated);
                if writer
                    .start_file(&zip_name, opts)
                    .and_then(|_| Ok(writer.write_all(&buf)?))
                    .is_ok()
                {
                    recovered_bytes = recovered_bytes.saturating_add(buf.len() as u64);
                    if is_partial || crc_mismatch {
                        salvaged_partial_entries += 1;
                        if notes.len() < 8 {
                            if is_partial {
                                notes.push(format!(
                                    "Partially salvaged truncated entry '{zip_name}' ({} bytes).",
                                    buf.len()
                                ));
                            } else {
                                notes.push(format!(
                                    "Salvaged '{zip_name}' with CRC mismatch (data may have bit flips)."
                                ));
                            }
                        }
                    } else {
                        recovered_entries += 1;
                    }
                } else {
                    skipped_entries += 1;
                }
            }
            Err(err) => {
                skipped_entries += 1;
                if notes.len() < 8 {
                    notes.push(format!("Could not salvage '{zip_name}': {err}"));
                }
            }
        }

        cursor = payload_end.max(pos + 4);
    }

    if recovered_entries == 0 && salvaged_partial_entries == 0 {
        return Err(ArchiveError::IntegrityFailed(
            "Deep scan found no recoverable ZIP entries in this file.".into(),
        ));
    }

    writer
        .finish()
        .map_err(|e| ArchiveError::Internal(format!("Failed finalizing repaired ZIP: {e}")))?;
    persist_temp_file(&tmp_out, dest_path)?;

    notes.insert(
        0,
        "Rebuilt Central Directory and EOCD using raw PK\\x03\\x04 local header scan.".into(),
    );

    Ok(RepairArchiveResult {
        source_path: source_path.to_string_lossy().into_owned(),
        output_path: dest_path.to_string_lossy().into_owned(),
        strategy: "zip-deep-local-header-scan".into(),
        recovered_entries,
        skipped_entries,
        salvaged_partial_entries,
        recovered_bytes,
        notes,
    })
}

fn repair_tar_streaming(
    source_path: &Path,
    dest_path: &Path,
    format: ArchiveFormatKind,
    limits: &SecurityLimits,
) -> Result<RepairArchiveResult, ArchiveError> {
    let file = File::open(source_path)?;
    let reader: Box<dyn Read> = match format {
        ArchiveFormatKind::Tar => Box::new(BufReader::new(file)),
        ArchiveFormatKind::TarGz => Box::new(flate2::read::GzDecoder::new(BufReader::new(file))),
        ArchiveFormatKind::TarBz2 => Box::new(bzip2::read::BzDecoder::new(BufReader::new(file))),
        ArchiveFormatKind::TarXz => Box::new(xz2::read::XzDecoder::new(BufReader::new(file))),
        ArchiveFormatKind::TarZst => Box::new(
            zstd::stream::Decoder::new(BufReader::new(file))
                .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?,
        ),
        _ => return Err(ArchiveError::UnsupportedFormat("Not a TAR archive".into())),
    };

    let tmp_dir = TempDir::new()?;
    let tmp_out = tmp_dir.path().join("repaired.tar");
    let mut tar_out = tar::Builder::new(File::create(&tmp_out)?);

    let mut archive = tar::Archive::new(reader);
    let mut recovered_entries = 0usize;
    let mut salvaged_partial_entries = 0usize;
    let mut skipped_entries = 0usize;
    let mut recovered_bytes = 0u64;
    let mut notes = Vec::new();

    match archive.entries() {
        Ok(entries) => {
            for item in entries {
                if recovered_entries + salvaged_partial_entries >= limits.max_entries {
                    break;
                }
                let mut entry = match item {
                    Ok(e) => e,
                    Err(e) => {
                        skipped_entries += 1;
                        if notes.len() < 8 {
                            notes.push(format!("Stopped at damaged TAR header: {e}"));
                        }
                        break;
                    }
                };
                let raw_path = match entry.path() {
                    Ok(p) => p.to_string_lossy().into_owned(),
                    Err(_) => {
                        skipped_entries += 1;
                        continue;
                    }
                };
                let is_dir = entry.header().entry_type().is_dir();
                let clean_rel = match sanitize_entry_path(raw_path.trim_end_matches(['/', '\\'])) {
                    Ok(p) => p,
                    Err(_) => {
                        skipped_entries += 1;
                        continue;
                    }
                };
                if is_dir {
                    let mut header = tar::Header::new_gnu();
                    header.set_entry_type(tar::EntryType::Directory);
                    header.set_size(0);
                    header.set_mode(0o755);
                    header.set_cksum();
                    let _ = tar_out.append_data(&mut header, &clean_rel, &[] as &[u8]);
                    continue;
                }
                let remaining = limits.max_total_uncompressed_bytes.saturating_sub(recovered_bytes);
                let (buf, read_err) = read_bounded_salvage(&mut entry, remaining);
                if buf.is_empty() && read_err.is_some() {
                    skipped_entries += 1;
                    if notes.len() < 8 {
                        notes.push(format!("Skipped unreadable TAR entry '{raw_path}'."));
                    }
                    continue;
                }
                let mut header = tar::Header::new_gnu();
                header.set_size(buf.len() as u64);
                header.set_mode(0o644);
                header.set_cksum();
                if tar_out.append_data(&mut header, &clean_rel, buf.as_slice()).is_ok() {
                    recovered_bytes = recovered_bytes.saturating_add(buf.len() as u64);
                    if read_err.is_some() {
                        salvaged_partial_entries += 1;
                        notes.push(format!("Partially salvaged truncated TAR entry '{raw_path}'."));
                        break;
                    }
                    recovered_entries += 1;
                }
            }
        }
        Err(e) => {
            return Err(ArchiveError::IntegrityFailed(format!(
                "Could not read TAR stream: {e}"
            )));
        }
    }

    if recovered_entries == 0 && salvaged_partial_entries == 0 {
        return Err(ArchiveError::IntegrityFailed(
            "No recoverable entries found in TAR stream.".into(),
        ));
    }

    tar_out.finish()?;
    drop(tar_out);

    // Output as clean uncompressed .tar (guaranteed readable) or copy directly
    persist_temp_file(&tmp_out, dest_path)?;
    notes.insert(0, "Salvaged intact TAR entries into a rebuilt .tar archive.".into());

    Ok(RepairArchiveResult {
        source_path: source_path.to_string_lossy().into_owned(),
        output_path: dest_path.to_string_lossy().into_owned(),
        strategy: "tar-stream-salvage".into(),
        recovered_entries,
        skipped_entries,
        salvaged_partial_entries,
        recovered_bytes,
        notes,
    })
}

fn repair_via_extract_and_repack(
    source_path: &Path,
    dest_path: &Path,
    source_format: ArchiveFormatKind,
    target_format: ArchiveFormatKind,
    limits: &SecurityLimits,
    password: Option<&SecretString>,
) -> Result<RepairArchiveResult, ArchiveError> {
    let stage = TempDir::new()?;
    let ctx = JobContext::standalone(
        format!("repair-{}", uuid::Uuid::new_v4()),
        JobKind::Test,
        "repair",
        std::sync::Arc::new(|_| {}),
    );

    let extract_opts = ExtractArchiveOptions {
        archive_path: source_path.to_string_lossy().into_owned(),
        output_dir: stage.path().to_string_lossy().into_owned(),
        selected_entries: None,
        conflict_policy: ConflictPolicy::Rename,
        preserve_timestamps: true,
        limits: limits.clone(),
        password: password.map(|s| s.expose().to_string()),
        smart_extract: false,
        eliminate_dup_root: false,
        preserve_zone_id: false,
        progressive_delete_archive: false,
    };

    let src_engine = engine_for_format(source_format);
    let extract_res = src_engine.extract(&extract_opts, &ctx);

    let mut extracted_files = Vec::new();
    let mut recovered_bytes = 0u64;
    for entry in walkdir::WalkDir::new(stage.path()).into_iter().flatten() {
        if entry.file_type().is_file() {
            extracted_files.push(entry.path().to_string_lossy().into_owned());
            if let Ok(m) = entry.metadata() {
                recovered_bytes = recovered_bytes.saturating_add(m.len());
            }
        }
    }

    if extracted_files.is_empty() {
        return Err(extract_res
            .err()
            .unwrap_or_else(|| ArchiveError::IntegrityFailed("No files could be salvaged.".into())));
    }

    let tmp_out_dir = TempDir::new()?;
    let tmp_out = tmp_out_dir
        .path()
        .join(format!("repaired.{}", target_format.default_extension()));

    let create_opts = CreateArchiveOptions {
        sources: extracted_files.clone(),
        output_path: tmp_out.to_string_lossy().into_owned(),
        format: target_format,
        level: 5,
        method: CompressionMethod::Auto,
        threads: 0,
        include_patterns: Vec::new(),
        exclude_patterns: Vec::new(),
        ignore_hidden: false,
        delete_source_after: false,
        password: None,
        encrypt_filenames: false,
        solid_archive: false,
        dictionary_size_mb: 16,
        split_volume_bytes: 0,
    };

    let dst_engine = engine_for_format(target_format);
    dst_engine.create(&create_opts, &ctx)?;
    persist_temp_file(&tmp_out, dest_path)?;

    let mut notes = vec![format!(
        "Extracted {} recoverable files and rebuilt a clean .{} archive.",
        extracted_files.len(),
        target_format.default_extension()
    )];
    if let Err(err) = extract_res {
        notes.push(format!("Original archive reported an error (partial salvage): {err}"));
    }

    Ok(RepairArchiveResult {
        source_path: source_path.to_string_lossy().into_owned(),
        output_path: dest_path.to_string_lossy().into_owned(),
        strategy: "extract-and-repack".into(),
        recovered_entries: extracted_files.len(),
        skipped_entries: 0,
        salvaged_partial_entries: 0,
        recovered_bytes,
        notes,
    })
}

/// Attempts non-destructive repair of a damaged archive, always writing to a new `.repaired.*` file.
pub fn repair_archive(
    source_path: &Path,
    output_path: Option<&Path>,
    limits: &SecurityLimits,
    password: Option<&SecretString>,
) -> Result<RepairArchiveResult, ArchiveError> {
    if !source_path.exists() || !source_path.is_file() {
        return Err(ArchiveError::InvalidPath(format!(
            "Archive file not found: {}",
            source_path.display()
        )));
    }

    let format = match ArchiveFormatKind::from_path(source_path) {
        Ok(fmt) => fmt,
        Err(orig_err) => {
            // Check if raw PK\x03\x04 exists within the first 64 KiB
            let mut probe = vec![0u8; 64 * 1024];
            if let Ok(mut f) = File::open(source_path) {
                let n = f.read(&mut probe).unwrap_or(0);
                if find_bytes(&probe[..n], ZIP_LFH_SIG, 0).is_some() {
                    ArchiveFormatKind::Zip
                } else {
                    return Err(orig_err);
                }
            } else {
                return Err(orig_err);
            }
        }
    };

    match format {
        ArchiveFormatKind::Zip => {
            let dest = output_path
                .map(PathBuf::from)
                .unwrap_or_else(|| unique_repaired_output_path(source_path, "zip"));
            match repair_zip_standard(source_path, &dest, limits, password) {
                Ok(res) if res.skipped_entries == 0 => Ok(res),
                Ok(std_res) => {
                    // If standard pass skipped entries, try deep scan only if it recovers MORE
                    if password.is_none() {
                        let tmp = TempDir::new()?;
                        let candidate = tmp.path().join("deep.zip");
                        if let Ok(deep_res) = repair_zip_deep_scan(source_path, &candidate, limits) {
                            if deep_res.recovered_entries + deep_res.salvaged_partial_entries
                                > std_res.recovered_entries
                            {
                                persist_temp_file(&candidate, &dest)?;
                                let mut out = deep_res;
                                out.output_path = dest.to_string_lossy().into_owned();
                                return Ok(out);
                            }
                        }
                    }
                    Ok(std_res)
                }
                Err(_) => repair_zip_deep_scan(source_path, &dest, limits),
            }
        }
        ArchiveFormatKind::Tar
        | ArchiveFormatKind::TarGz
        | ArchiveFormatKind::TarBz2
        | ArchiveFormatKind::TarXz
        | ArchiveFormatKind::TarZst => {
            let dest = output_path
                .map(PathBuf::from)
                .unwrap_or_else(|| unique_repaired_output_path(source_path, "tar"));
            repair_tar_streaming(source_path, &dest, format, limits)
        }
        ArchiveFormatKind::SevenZ => {
            let dest = output_path
                .map(PathBuf::from)
                .unwrap_or_else(|| unique_repaired_output_path(source_path, "7z"));
            repair_via_extract_and_repack(
                source_path,
                &dest,
                ArchiveFormatKind::SevenZ,
                ArchiveFormatKind::SevenZ,
                limits,
                password,
            )
        }
        other => {
            let dest = output_path
                .map(PathBuf::from)
                .unwrap_or_else(|| unique_repaired_output_path(source_path, "zip"));
            repair_via_extract_and_repack(
                source_path,
                &dest,
                other,
                ArchiveFormatKind::Zip,
                limits,
                password,
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_valid_zip(path: &Path, files: &[(&str, &[u8])]) {
        let f = File::create(path).unwrap();
        let mut zw = ZipWriter::new(f);
        let opts = SimpleFileOptions::default().compression_method(ZipCompressionMethod::Deflated);
        for (name, content) in files {
            zw.start_file(*name, opts).unwrap();
            zw.write_all(content).unwrap();
        }
        zw.finish().unwrap();
    }

    #[test]
    fn repairs_zip_with_missing_central_directory_and_eocd() {
        let tmp = TempDir::new().unwrap();
        let good = tmp.path().join("sample.zip");
        make_valid_zip(
            &good,
            &[
                ("docs/readme.txt", b"Hello ZetaZip repair engine!"),
                ("data/items.json", br#"{"ok":true,"count":42}"#),
            ],
        );

        // Corrupt by chopping off the Central Directory & EOCD (last 120 bytes)
        let mut raw = fs::read(&good).unwrap();
        let cd_pos = find_bytes(&raw, ZIP_CDH_SIG, 0).expect("CD header");
        raw.truncate(cd_pos);
        let broken = tmp.path().join("broken.zip");
        fs::write(&broken, &raw).unwrap();

        // Standard ZipArchive must fail to open broken.zip
        assert!(ZipArchive::new(File::open(&broken).unwrap()).is_err());

        // Repair engine must recover BOTH files via deep scan
        let res = repair_archive(&broken, None, &SecurityLimits::default(), None)
            .expect("repair should succeed");
        assert_eq!(res.strategy, "zip-deep-local-header-scan");
        assert_eq!(res.recovered_entries, 2);
        assert_eq!(res.skipped_entries, 0);

        let mut repaired = ZipArchive::new(File::open(&res.output_path).unwrap()).unwrap();
        assert_eq!(repaired.len(), 2);
        let mut s = String::new();
        repaired.by_name("docs/readme.txt").unwrap().read_to_string(&mut s).unwrap();
        assert_eq!(s, "Hello ZetaZip repair engine!");
    }

    #[test]
    fn repairs_zip_with_prepended_garbage_and_corrupted_tail() {
        let tmp = TempDir::new().unwrap();
        let good = tmp.path().join("orig.zip");
        make_valid_zip(&good, &[("alpha.txt", b"Alpha content repeated! ".repeat(10).as_slice())]);
        let mut raw = vec![0xDE, 0xAD, 0xBE, 0xEF, 0x00, 0x11, 0x22, 0x33];
        raw.extend_from_slice(&fs::read(&good).unwrap());
        raw.extend_from_slice(b"CORRUPTED_TRAILING_GARBAGE_BYTES");

        let broken = tmp.path().join("noisy.zip");
        fs::write(&broken, &raw).unwrap();

        let res = repair_archive(&broken, None, &SecurityLimits::default(), None)
            .expect("repair noisy zip");
        assert_eq!(res.recovered_entries, 1);

        let mut repaired = ZipArchive::new(File::open(&res.output_path).unwrap()).unwrap();
        let mut out = Vec::new();
        repaired.by_name("alpha.txt").unwrap().read_to_end(&mut out).unwrap();
        assert_eq!(out, b"Alpha content repeated! ".repeat(10));
    }

    #[test]
    fn deep_scan_blocks_path_traversal_entries() {
        let tmp = TempDir::new().unwrap();
        let evil_zip = tmp.path().join("evil.zip");
        let f = File::create(&evil_zip).unwrap();
        let mut zw = ZipWriter::new(f);
        let opts = SimpleFileOptions::default().compression_method(ZipCompressionMethod::Stored);
        zw.start_file("../escape.txt", opts).unwrap();
        zw.write_all(b"evil").unwrap();
        zw.start_file("safe.txt", opts).unwrap();
        zw.write_all(b"safe").unwrap();
        zw.finish().unwrap();

        // Force deep scan by truncating Central Directory
        let mut raw = fs::read(&evil_zip).unwrap();
        let cd_pos = find_bytes(&raw, ZIP_CDH_SIG, 0).unwrap();
        raw.truncate(cd_pos);
        fs::write(&evil_zip, &raw).unwrap();

        let res = repair_archive(&evil_zip, None, &SecurityLimits::default(), None)
            .expect("repair safe entry");
        assert_eq!(res.recovered_entries, 1);
        assert!(res.skipped_entries >= 1);

        let mut repaired = ZipArchive::new(File::open(&res.output_path).unwrap()).unwrap();
        assert_eq!(repaired.len(), 1);
        assert!(repaired.by_name("safe.txt").is_ok());
    }

    #[test]
    fn repairs_truncated_tar_archive() {
        let tmp = TempDir::new().unwrap();
        let broken_tar = tmp.path().join("cut.tar");
        {
            let mut b = tar::Builder::new(File::create(&broken_tar).unwrap());
            let payload1 = b"first intact file in tar";
            let mut h1 = tar::Header::new_gnu();
            h1.set_size(payload1.len() as u64);
            h1.set_mode(0o644);
            h1.set_cksum();
            b.append_data(&mut h1, "first.txt", &payload1[..]).unwrap();
            let payload2 = b"second truncated file ".repeat(100);
            let mut h2 = tar::Header::new_gnu();
            h2.set_size(payload2.len() as u64);
            h2.set_mode(0o644);
            h2.set_cksum();
            b.append_data(&mut h2, "second.txt", payload2.as_slice()).unwrap();
            b.finish().unwrap();
        }
        // Chop off the last 1800 bytes so second file and trailer are damaged
        let mut raw = fs::read(&broken_tar).unwrap();
        raw.truncate(raw.len().saturating_sub(1800));
        fs::write(&broken_tar, &raw).unwrap();

        let res = repair_archive(&broken_tar, None, &SecurityLimits::default(), None)
            .expect("repair tar");
        assert!(res.recovered_entries >= 1);
        let mut tar_out = tar::Archive::new(File::open(&res.output_path).unwrap());
        let names: Vec<String> = tar_out
            .entries()
            .unwrap()
            .filter_map(|e| e.ok())
            .filter_map(|e| e.path().ok().map(|p| p.to_string_lossy().into_owned()))
            .collect();
        assert!(names.contains(&"first.txt".to_string()));
    }
}
