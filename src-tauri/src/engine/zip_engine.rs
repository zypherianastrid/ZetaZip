use std::collections::{BTreeSet, HashSet};
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Cursor, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};

use zip::write::{FileOptions, SimpleFileOptions};
use zip::{CompressionMethod as ZipCompression, ZipArchive, ZipWriter};

use crate::engine::hatch_reclaim::{
    collect_archive_delete_targets, try_delete_files_after_extract, ArchiveSpaceReclaimer,
    TailWatermarkTracker,
};
use crate::engine::io_helpers::{
    collect_source_files_with_progress, resolve_conflict_path, stream_copy_guarded,
    stream_copy_no_crc_atomic, AtomicOutputFile, CopyProgress, FastExtractFile,
};
use crate::engine::perf::{self, DirCache};
use crate::engine::split_volume::{
    is_split_or_multidisk_zip, split_file_into_volumes, ZipStreamReader,
};
use crate::engine::{
    apply_zone_identifier, build_entry_preview, is_image_extension, matches_selected,
    path_to_forward_slash, read_archive_zone_id, remove_sources_if_requested,
    resolve_smart_extract_root, ArchiveEntryInfo, ArchiveFormat, ArchiveFormatKind,
    CompressionMethod, CreateArchiveOptions, CreateResult, EntryPreview,
    ExtractArchiveOptions, ExtractResult, PreviewKind, TestResult, PREVIEW_IMAGE_LIMIT,
    PREVIEW_TEXT_LIMIT,
};
use crate::error::ArchiveError;
use crate::jobs::JobContext;
use crate::security::{
    resolve_safe_destination_cached, sanitize_entry_path, AtomicBombGuard, BombGuard, SecretString,
    SecurityLimits,
};

pub struct ZipEngine;

/// Lazy-reopening reader wrapper enabling zero-reparse `ZipArchive::clone()` across worker threads.
struct SharedPathReader {
    path: PathBuf,
    reader: Option<BufReader<ZipStreamReader>>,
}

impl SharedPathReader {
    fn from_open(path: &Path, mv: ZipStreamReader) -> Self {
        Self {
            path: path.to_path_buf(),
            reader: Some(BufReader::with_capacity(256 * 1024, mv)),
        }
    }

    fn ensure_reader(&mut self) -> io::Result<&mut BufReader<ZipStreamReader>> {
        if self.reader.is_none() {
            let mv = ZipStreamReader::open(&self.path)
                .map_err(|e| io::Error::other(e.to_string()))?;
            self.reader = Some(BufReader::with_capacity(256 * 1024, mv));
        }
        Ok(self.reader.as_mut().expect("reader initialized"))
    }
}

impl Clone for SharedPathReader {
    fn clone(&self) -> Self {
        Self {
            path: self.path.clone(),
            reader: None,
        }
    }
}

impl Read for SharedPathReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.ensure_reader()?.read(buf)
    }
}

impl Seek for SharedPathReader {
    fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> {
        self.ensure_reader()?.seek(pos)
    }
}

fn map_zip_err(err: zip::result::ZipError) -> ArchiveError {
    match err {
        zip::result::ZipError::InvalidPassword => ArchiveError::WrongPassword,
        zip::result::ZipError::UnsupportedArchive(msg)
            if msg.to_lowercase().contains("password") || msg.to_lowercase().contains("decrypt") =>
        {
            ArchiveError::WrongPassword
        }
        zip::result::ZipError::Io(e) => ArchiveError::Io(e),
        other => ArchiveError::IntegrityFailed(other.to_string()),
    }
}

fn map_zip_method(method: CompressionMethod, level: u32) -> ZipCompression {
    if level == 0 {
        return ZipCompression::Stored;
    }
    match method {
        CompressionMethod::Store => ZipCompression::Stored,
        CompressionMethod::Bzip2 => ZipCompression::Bzip2,
        CompressionMethod::Zstd => ZipCompression::Zstd,
        CompressionMethod::Auto | CompressionMethod::Deflate | CompressionMethod::Lzma => {
            ZipCompression::Deflated
        }
    }
}

fn zip_datetime_to_unix(dt: Option<zip::DateTime>) -> Option<i64> {
    let dt = dt?;
    // Civil date to Unix timestamp (UTC approximation for ZIP DOS timestamps)
    let y = dt.year() as i64;
    let m = dt.month() as i64;
    let d = dt.day() as i64;
    let y_adj = y - if m <= 2 { 1 } else { 0 };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = y_adj - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(
        days * 86_400
            + (dt.hour() as i64) * 3_600
            + (dt.minute() as i64) * 60
            + (dt.second() as i64),
    )
}

impl ZipEngine {
    /// [OPTIMASI-14] Updates the central-directory comment of an existing ZIP archive atomically.
    pub fn set_zip_comment(archive_path: &Path, comment: &str) -> Result<(), ArchiveError> {
        if is_split_or_multidisk_zip(archive_path) {
            return Err(ArchiveError::UnsupportedFormat(
                "Editing split multi-volume archives is not supported".into(),
            ));
        }
        if comment.len() > 65_535 {
            return Err(ArchiveError::Internal(
                "ZIP comment cannot exceed 65,535 bytes".into(),
            ));
        }

        let src_file = File::open(archive_path)?;
        let mut archive = ZipArchive::new(BufReader::new(src_file))
            .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;

        let (atomic, out_file) = AtomicOutputFile::create(archive_path)?;
        let mut writer = ZipWriter::new(BufWriter::new(out_file));
        writer.set_comment(comment);

        for i in 0..archive.len() {
            let entry = archive
                .by_index_raw(i)
                .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;
            writer
                .raw_copy_file(entry)
                .map_err(|e| ArchiveError::Internal(e.to_string()))?;
        }

        let inner = writer
            .finish()
            .map_err(|e| ArchiveError::Internal(e.to_string()))?;
        drop(inner);
        drop(archive);
        atomic.commit()?;
        Ok(())
    }
}

#[allow(clippy::too_many_arguments)]
fn stream_file_to_zip<'a, W: Write + Seek>(
    item: &crate::engine::io_helpers::CollectedSource,
    entry_name: &str,
    zw: &mut ZipWriter<W>,
    zip_method: ZipCompression,
    base_options: FileOptions<'a, ()>,
    store_options: FileOptions<'a, ()>,
    copy_buf: &mut [u8],
    head_buf: &mut [u8; 24 * 1024],
    ctx: &JobContext,
    processed_atomic: &AtomicU64,
    total_bytes: u64,
) -> Result<(), ArchiveError> {
    let mut src = perf::open_sequential_read(&item.abs_path)?;
    let (entry_opts, pre_len) = if zip_method == ZipCompression::Stored
        || (item.size >= 4096 && perf::is_precompressed_extension(&item.abs_path))
    {
        (store_options, 0usize)
    } else if item.size < 64 * 1024 || perf::is_known_compressible_extension(&item.abs_path) {
        (base_options, 0usize)
    } else {
        let sample_cap = (item.size as usize).min(head_buf.len());
        let mut read_n = 0usize;
        while read_n < sample_cap {
            let k = src.read(&mut head_buf[read_n..sample_cap])?;
            if k == 0 {
                break;
            }
            read_n += k;
        }
        let chosen = if perf::is_incompressible_sample(&head_buf[..read_n], item.size) {
            store_options
        } else {
            base_options
        };
        (chosen, read_n)
    };

    zw.start_file(entry_name, entry_opts)
        .map_err(|e| ArchiveError::Internal(e.to_string()))?;
    if pre_len > 0 {
        zw.write_all(&head_buf[..pre_len])?;
        let done = processed_atomic
            .fetch_add(pre_len as u64, Ordering::Relaxed)
            .saturating_add(pre_len as u64);
        ctx.report_progress(done, total_bytes, Some(entry_name));
    }
    loop {
        ctx.check_point()?;
        let n = src.read(copy_buf)?;
        if n == 0 {
            break;
        }
        zw.write_all(&copy_buf[..n])?;
        let done = processed_atomic
            .fetch_add(n as u64, Ordering::Relaxed)
            .saturating_add(n as u64);
        ctx.report_progress(done, total_bytes, Some(entry_name));
    }
    Ok(())
}

impl ArchiveFormat for ZipEngine {
    fn kind(&self) -> ArchiveFormatKind {
        ArchiveFormatKind::Zip
    }

    fn list(
        &self,
        archive_path: &Path,
        limits: &SecurityLimits,
        _password: Option<&SecretString>,
    ) -> Result<Vec<ArchiveEntryInfo>, ArchiveError> {
        let mv = ZipStreamReader::open(archive_path)?;
        let compressed_len = mv.total_len();
        let mut archive = ZipArchive::new(BufReader::new(mv)).map_err(map_zip_err)?;

        let mut guard = BombGuard::new(limits.clone(), compressed_len);
        let mut entries = Vec::with_capacity(archive.len());

        for i in 0..archive.len() {
            guard.record_entry()?;
            let entry = archive
                .by_index_raw(i)
                .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;

            let raw_name = entry.name().to_string();
            let clean = sanitize_entry_path(&raw_name)?;
            let path_str = path_to_forward_slash(&clean);
            let name = clean
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| path_str.clone());

            let size = entry.size();
            let csize = entry.compressed_size();
            guard.record_bytes(size)?;
            let ratio_percent = if size > 0 {
                ((1.0 - (csize as f64 / size as f64)) * 100.0).clamp(0.0, 99.9)
            } else {
                0.0
            };

            entries.push(ArchiveEntryInfo {
                path: path_str,
                name,
                is_dir: entry.is_dir(),
                size,
                compressed_size: csize,
                ratio_percent: (ratio_percent * 10.0).round() / 10.0,
                modified_timestamp: zip_datetime_to_unix(entry.last_modified()),
                crc32: Some(entry.crc32()),
                encrypted: entry.encrypted(),
                method: format!("{:?}", entry.compression()),
            });
        }

        Ok(entries)
    }

    fn create(
        &self,
        opts: &CreateArchiveOptions,
        ctx: &JobContext,
    ) -> Result<CreateResult, ArchiveError> {
        let (items, total_bytes) = collect_source_files_with_progress(
            &opts.sources,
            &opts.include_patterns,
            &opts.exclude_patterns,
            opts.ignore_hidden,
            Some(ctx),
        )?;

        let out_path = Path::new(&opts.output_path);
        let (atomic, file) = AtomicOutputFile::create(out_path)?;
        let mut zip = ZipWriter::new(BufWriter::with_capacity(4 * 1024 * 1024, file));

        let zip_method = map_zip_method(opts.method, opts.level);
        let mut base_options = SimpleFileOptions::default().compression_method(zip_method);
        if zip_method != ZipCompression::Stored {
            base_options = base_options.compression_level(Some(opts.level.clamp(1, 9) as i64));
        }
        let pw_secret = opts
            .password
            .as_ref()
            .filter(|s| !s.is_empty())
            .map(|s| SecretString::new(s.clone()));
        if let Some(pw) = &pw_secret {
            base_options = base_options.with_aes_encryption(zip::AesMode::Aes256, pw.expose());
        }
        let store_options = SimpleFileOptions::default().compression_method(ZipCompression::Stored);
        let store_options = if let Some(pw) = &pw_secret {
            store_options.with_aes_encryption(zip::AesMode::Aes256, pw.expose())
        } else {
            store_options
        };

        let workers = perf::resolve_worker_threads(opts.threads);
        let mut entries_written = 0usize;

        // Classify items cleanly without opening files on the main thread
        let mut dir_indices = Vec::new();
        let mut direct_store_indices = Vec::new();
        let mut small_indices = Vec::new();
        let mut large_indices = Vec::new();
        let mut parallel_bytes = 0u64;

        for (idx, item) in items.iter().enumerate() {
            if item.is_dir {
                dir_indices.push(idx);
                continue;
            }
            if zip_method == ZipCompression::Stored
                || (item.size > 256 * 1024 && perf::is_precompressed_extension(&item.abs_path))
            {
                direct_store_indices.push(idx);
            } else if item.size > 256 * 1024 {
                large_indices.push(idx);
                parallel_bytes = parallel_bytes.saturating_add(item.size);
            } else {
                small_indices.push(idx);
                parallel_bytes = parallel_bytes.saturating_add(item.size);
            }
        }

        // Write directory metadata entries first cleanly
        for (dir_i, &idx) in dir_indices.iter().enumerate() {
            if (dir_i & 0xFF) == 0 {
                ctx.check_point()?;
            }
            let entry_name = path_to_forward_slash(&items[idx].rel_path);
            zip.add_directory(format!("{entry_name}/"), base_options)
                .map_err(|e| ArchiveError::Internal(e.to_string()))?;
            entries_written += 1;
        }

        let processed_atomic = AtomicU64::new(0);
        let worker_eligible_count = large_indices.len() + small_indices.len();

        if workers > 1 && worker_eligible_count >= 2 && parallel_bytes >= 256 * 1024 {
            // Schedule largest individual files first to avoid tail latency, then batch small files
            // (<= 64 files / <= 1 MiB per shard) to cut ZipArchive parsing overhead by ~60x.
            large_indices.sort_unstable_by(|&a, &b| items[b].size.cmp(&items[a].size));
            let mut tasks: Vec<(Vec<usize>, u64)> =
                Vec::with_capacity(large_indices.len() + (small_indices.len() / 32) + 1);
            for idx in large_indices {
                tasks.push((vec![idx], items[idx].size));
            }
            const SMALL_BATCH_MAX_FILES: usize = 64;
            const SMALL_BATCH_MAX_BYTES: u64 = 1024 * 1024;
            let mut cur_batch = Vec::with_capacity(SMALL_BATCH_MAX_FILES);
            let mut cur_bytes = 0u64;
            for idx in small_indices {
                let sz = items[idx].size;
                if !cur_batch.is_empty()
                    && (cur_batch.len() >= SMALL_BATCH_MAX_FILES
                        || cur_bytes.saturating_add(sz) > SMALL_BATCH_MAX_BYTES)
                {
                    tasks.push((
                        std::mem::take(&mut cur_batch),
                        std::mem::replace(&mut cur_bytes, 0),
                    ));
                }
                cur_batch.push(idx);
                cur_bytes = cur_bytes.saturating_add(sz);
            }
            if !cur_batch.is_empty() {
                tasks.push((cur_batch, cur_bytes));
            }

            enum ParallelZipShard {
                Memory(Vec<u8>),
                Temp(File),
            }

            let next_task = AtomicUsize::new(0);
            let abort_flag = AtomicBool::new(false);
            let (res_tx, res_rx) =
                crossbeam_channel::bounded::<Result<ParallelZipShard, ArchiveError>>(workers * 2);

            let merge_res: Result<(), ArchiveError> = std::thread::scope(|scope| {
                for _ in 0..workers {
                    let tx = res_tx.clone();
                    let items_ref = &items;
                    let tasks_ref = &tasks;
                    let next_ref = &next_task;
                    let abort_ref = &abort_flag;
                    let proc_ref = &processed_atomic;
                    scope.spawn(move || {
                        perf::set_background_worker_priority();
                        let mut copy_buf = vec![0u8; 256 * 1024];
                        let mut head_buf = [0u8; 24 * 1024];
                        loop {
                            if abort_ref.load(Ordering::Acquire) || ctx.is_cancelled() {
                                break;
                            }
                            let pos = next_ref.fetch_add(1, Ordering::AcqRel);
                            let Some((batch, batch_bytes)) = tasks_ref.get(pos) else {
                                break;
                            };

                            let work_res = (|| -> Result<ParallelZipShard, ArchiveError> {
                                ctx.check_point()?;
                                if *batch_bytes <= 4 * 1024 * 1024 {
                                    let cap = (*batch_bytes as usize)
                                        .saturating_add(batch.len() * 128)
                                        .saturating_add(512);
                                    let mut zw = ZipWriter::new(Cursor::new(Vec::with_capacity(cap)));
                                    for &item_idx in batch {
                                        let item = &items_ref[item_idx];
                                        let entry_name = path_to_forward_slash(&item.rel_path);
                                        stream_file_to_zip(
                                            item,
                                            &entry_name,
                                            &mut zw,
                                            zip_method,
                                            base_options,
                                            store_options,
                                            &mut copy_buf,
                                            &mut head_buf,
                                            ctx,
                                            proc_ref,
                                            total_bytes,
                                        )?;
                                    }
                                    let cursor = zw
                                        .finish()
                                        .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                                    Ok(ParallelZipShard::Memory(cursor.into_inner()))
                                } else {
                                    let tmp = tempfile::tempfile()?;
                                    let mut zw =
                                        ZipWriter::new(BufWriter::with_capacity(512 * 1024, tmp));
                                    for &item_idx in batch {
                                        let item = &items_ref[item_idx];
                                        let entry_name = path_to_forward_slash(&item.rel_path);
                                        stream_file_to_zip(
                                            item,
                                            &entry_name,
                                            &mut zw,
                                            zip_method,
                                            base_options,
                                            store_options,
                                            &mut copy_buf,
                                            &mut head_buf,
                                            ctx,
                                            proc_ref,
                                            total_bytes,
                                        )?;
                                    }
                                    let bw = zw
                                        .finish()
                                        .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                                    let mut f = bw.into_inner().map_err(|e| {
                                        ArchiveError::Io(io::Error::other(e.to_string()))
                                    })?;
                                    f.seek(SeekFrom::Start(0))?;
                                    Ok(ParallelZipShard::Temp(f))
                                }
                            })();

                            if work_res.is_err() {
                                abort_ref.store(true, Ordering::Release);
                            }
                            if tx.send(work_res).is_err() {
                                break;
                            }
                        }
                    });
                }
                drop(res_tx);

                // Stream direct Stored entries on the writer thread while workers compress shards in parallel
                if !direct_store_indices.is_empty() {
                    let mut local_buf = vec![0u8; 512 * 1024];
                    let mut local_head = [0u8; 24 * 1024];
                    for idx in &direct_store_indices {
                        ctx.check_point()?;
                        let item = &items[*idx];
                        let entry_name = path_to_forward_slash(&item.rel_path);
                        if let Err(e) = stream_file_to_zip(
                            item,
                            &entry_name,
                            &mut zip,
                            zip_method,
                            base_options,
                            store_options,
                            &mut local_buf,
                            &mut local_head,
                            ctx,
                            &processed_atomic,
                            total_bytes,
                        ) {
                            abort_flag.store(true, Ordering::Release);
                            return Err(e);
                        }
                        entries_written += 1;
                    }
                }

                // Merge completed shards immediately in completion order (zero pending BTreeMap RAM bloat / zero head-of-line blocking)
                while let Ok(res) = res_rx.recv() {
                    ctx.check_point()?;
                    let shard = match res {
                        Ok(s) => s,
                        Err(e) => {
                            abort_flag.store(true, Ordering::Release);
                            return Err(e);
                        }
                    };
                    match shard {
                        ParallelZipShard::Memory(bytes) => {
                            let mut sub = ZipArchive::new(Cursor::new(bytes)).map_err(map_zip_err)?;
                            for i in 0..sub.len() {
                                let raw_entry = sub.by_index_raw(i).map_err(map_zip_err)?;
                                zip.raw_copy_file(raw_entry)
                                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                                entries_written += 1;
                            }
                        }
                        ParallelZipShard::Temp(tmp_file) => {
                            let mut sub =
                                ZipArchive::new(BufReader::with_capacity(512 * 1024, tmp_file))
                                    .map_err(map_zip_err)?;
                            for i in 0..sub.len() {
                                let raw_entry = sub.by_index_raw(i).map_err(map_zip_err)?;
                                zip.raw_copy_file(raw_entry)
                                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                                entries_written += 1;
                            }
                        }
                    }
                }
                Ok(())
            });
            merge_res?;
        } else {
            let mut copy_buf = vec![0u8; 256 * 1024];
            let mut head_buf = [0u8; 24 * 1024];
            for idx in direct_store_indices
                .into_iter()
                .chain(large_indices)
                .chain(small_indices)
            {
                ctx.check_point()?;
                let item = &items[idx];
                let entry_name = path_to_forward_slash(&item.rel_path);
                stream_file_to_zip(
                    item,
                    &entry_name,
                    &mut zip,
                    zip_method,
                    base_options,
                    store_options,
                    &mut copy_buf,
                    &mut head_buf,
                    ctx,
                    &processed_atomic,
                    total_bytes,
                )?;
                entries_written += 1;
            }
        }

        let buf_writer = zip
            .finish()
            .map_err(|e| ArchiveError::Internal(e.to_string()))?;
        drop(buf_writer);

        let committed_path = atomic.commit()?;
        let final_path = if opts.split_volume_bytes > 0 {
            let parts = split_file_into_volumes(&committed_path, opts.split_volume_bytes)?;
            parts.into_iter().next().unwrap_or(committed_path)
        } else {
            committed_path
        };
        let output_bytes = fs::metadata(&final_path)?.len();
        remove_sources_if_requested(&opts.sources, opts.delete_source_after);

        Ok(CreateResult {
            output_path: final_path.to_string_lossy().into_owned(),
            entries_written,
            input_bytes: total_bytes,
            output_bytes,
        })
    }

    fn extract(
        &self,
        opts: &ExtractArchiveOptions,
        ctx: &JobContext,
    ) -> Result<ExtractResult, ArchiveError> {
        let archive_path = Path::new(&opts.archive_path);
        let base_dest = Path::new(&opts.output_dir);
        fs::create_dir_all(base_dest)?;

        let primary_mv = ZipStreamReader::open(archive_path)?;
        let archive_bytes = primary_mv.total_len();
        let is_split_zip = is_split_or_multidisk_zip(archive_path);
        let delete_targets = if opts.progressive_delete_archive && opts.selected_entries.is_none() {
            Some(collect_archive_delete_targets(archive_path))
        } else {
            None
        };
        let mut base_archive = ZipArchive::new(SharedPathReader::from_open(archive_path, primary_mv))
            .map_err(map_zip_err)?;
        let zone_id = if opts.preserve_zone_id {
            read_archive_zone_id(archive_path)
        } else {
            None
        };

        let pw_secret = opts
            .password
            .as_ref()
            .filter(|s| !s.is_empty())
            .map(|s| SecretString::new(s.clone()));

        // Zero-seek central directory scan via `file_names()` + `decompressed_size()`
        let total_declared = base_archive
            .decompressed_size()
            .and_then(|v| u64::try_from(v).ok())
            .unwrap_or_else(|| archive_bytes.saturating_mul(2));
        let raw_paths: Vec<String> = base_archive.file_names().map(|s| s.to_string()).collect();

        // [OPTIMASI-NANAZIP] Smart Extraction (-sps) & Eliminate Duplicate Root Folder
        let (dest_root, strip_root) = resolve_smart_extract_root(
            archive_path,
            base_dest,
            &raw_paths,
            opts.smart_extract,
            opts.eliminate_dup_root,
        );
        let mut dest_is_fresh_empty = fs::symlink_metadata(&dest_root).is_err()
            || fs::read_dir(&dest_root)
                .ok()
                .is_some_and(|mut it| it.next().is_none());
        if !dest_is_fresh_empty && strip_root.is_none() && !raw_paths.is_empty() {
            let mut single_root: Option<&str> = None;
            let mut has_single_folder_root = true;
            for raw in &raw_paths {
                let trimmed = raw.trim_start_matches(['/', '\\']).trim_end_matches(['/', '\\']);
                if trimmed.is_empty() {
                    continue;
                }
                let Some((first, _rest)) = trimmed.split_once(['/', '\\']) else {
                    if !raw.ends_with('/') && !raw.ends_with('\\') {
                        has_single_folder_root = false;
                        break;
                    }
                    if let Some(prev) = single_root {
                        if !prev.eq_ignore_ascii_case(trimmed) {
                            has_single_folder_root = false;
                            break;
                        }
                    } else {
                        single_root = Some(trimmed);
                    }
                    continue;
                };
                if let Some(prev) = single_root {
                    if !prev.eq_ignore_ascii_case(first) {
                        has_single_folder_root = false;
                        break;
                    }
                } else {
                    single_root = Some(first);
                }
            }
            if has_single_folder_root {
                if let Some(root_name) = single_root {
                    if fs::symlink_metadata(dest_root.join(root_name)).is_err() {
                        dest_is_fresh_empty = true;
                    }
                }
            }
        }
        fs::create_dir_all(&dest_root)?;

        struct PlannedZipFile {
            index: usize,
            safe_target: PathBuf,
            rel_str: String,
            header_start: u64,
            tail_slot: Option<usize>,
        }

        let guard = AtomicBombGuard::new(opts.limits.clone(), archive_bytes);
        let mut dir_cache = DirCache::default();
        let _ = dir_cache.ensure_dir(&dest_root);

        let mut verified_dirs = HashSet::<PathBuf>::with_capacity((raw_paths.len() / 8).max(64));
        let mut dirs_to_create = BTreeSet::<PathBuf>::new();
        let mut file_tasks = Vec::<PlannedZipFile>::with_capacity(raw_paths.len());
        let mut seen_targets = HashSet::<PathBuf>::with_capacity(raw_paths.len());
        let mut has_duplicate_paths = false;
        let mut dir_entries_count = 0usize;

        for (index, raw_name) in raw_paths.iter().enumerate() {
            ctx.check_point()?;
            if (index & 0x7FF) == 0 {
                ctx.report_progress(0, total_declared, Some(raw_name));
            }
            let clean_rel = sanitize_entry_path(raw_name)?;
            let rel_str = path_to_forward_slash(&clean_rel);

            if !matches_selected(&opts.selected_entries, &rel_str) {
                continue;
            }

            let adjusted_rel = if let Some(ref prefix) = strip_root {
                if let Some(stripped) = rel_str.strip_prefix(prefix) {
                    if stripped.is_empty() {
                        continue;
                    }
                    sanitize_entry_path(stripped)?
                } else {
                    clean_rel
                }
            } else {
                clean_rel
            };

            let safe_target =
                resolve_safe_destination_cached(&dest_root, &adjusted_rel, &mut verified_dirs)?;
            if raw_name.ends_with('/') || raw_name.ends_with('\\') {
                guard.record_entry()?;
                dirs_to_create.insert(safe_target);
                dir_entries_count += 1;
                continue;
            }

            if let Some(parent) = safe_target.parent() {
                if !parent.as_os_str().is_empty() {
                    dirs_to_create.insert(parent.to_path_buf());
                }
            }
            if !seen_targets.insert(safe_target.clone()) {
                has_duplicate_paths = true;
            }
            file_tasks.push(PlannedZipFile {
                index,
                safe_target,
                rel_str,
                header_start: 0,
                tail_slot: None,
            });
        }

        // [HATCHZIP] Plan reverse tail truncation when extracting the full single-file archive.
        let progressive_reclaim: Option<parking_lot::Mutex<(TailWatermarkTracker, ArchiveSpaceReclaimer)>> =
            if delete_targets.is_some() && !is_split_zip && !has_duplicate_paths && !raw_paths.is_empty()
            {
                let mut spans = Vec::with_capacity(base_archive.len());
                let mut scan_ok = true;
                for i in 0..base_archive.len() {
                    let Ok(raw) = base_archive.by_index_raw(i) else {
                        scan_ok = false;
                        break;
                    };
                    let start = raw.header_start();
                    let data_end = raw.data_start().saturating_add(raw.compressed_size());
                    spans.push((i, start, data_end));
                }
                if scan_ok {
                    spans.sort_by_key(|&(_, start, _)| start);
                    let non_overlapping = spans.windows(2).all(|w| w[0].2 <= w[1].1);
                    if non_overlapping {
                        if let Some(reclaimer) = ArchiveSpaceReclaimer::try_open(archive_path) {
                            let mut slot_by_index = vec![0usize; base_archive.len()];
                            let mut start_by_index = vec![0u64; base_archive.len()];
                            let offsets: Vec<u64> = spans.iter().map(|&(_, start, _)| start).collect();
                            for (slot, &(entry_idx, start, _)) in spans.iter().enumerate() {
                                slot_by_index[entry_idx] = slot;
                                start_by_index[entry_idx] = start;
                            }
                            let mut active_slots = vec![false; spans.len()];
                            for task in &mut file_tasks {
                                let slot = slot_by_index[task.index];
                                task.header_start = start_by_index[task.index];
                                task.tail_slot = Some(slot);
                                active_slots[slot] = true;
                            }
                            // Reverse order: extract highest byte offset (tail) down to offset 0 (head).
                            file_tasks.sort_by(|a, b| b.header_start.cmp(&a.header_start));
                            let mut tracker = TailWatermarkTracker::new(offsets);
                            let mut latest_safe_len: Option<u64> = None;
                            for (slot, &active) in active_slots.iter().enumerate() {
                                if !active {
                                    if let Some(new_len) = tracker.mark_done(slot) {
                                        latest_safe_len = Some(new_len);
                                    }
                                }
                            }
                            let mut reclaimer = reclaimer;
                            if let Some(new_len) = latest_safe_len {
                                reclaimer.truncate_to(new_len);
                            }
                            Some(parking_lot::Mutex::new((tracker, reclaimer)))
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            };

        // Pre-create all required directories once on main thread so workers have zero dir contention.
        for dir in &dirs_to_create {
            dir_cache.ensure_dir(dir)?;
        }

        let logical_cpus = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .max(1);
        let avg_entry_bytes = if raw_paths.is_empty() {
            archive_bytes
        } else {
            archive_bytes / (raw_paths.len() as u64)
        };
        let small_file_tree_io_bound = raw_paths.len() >= 128 && avg_entry_bytes < 64 * 1024;
        let worker_budget = if small_file_tree_io_bound {
            perf::resolve_small_file_extract_workers(logical_cpus)
        } else {
            perf::resolve_worker_threads(0)
        };

        let processed_atomic = AtomicU64::new(0);
        let extracted_atomic = AtomicUsize::new(dir_entries_count);
        let can_parallel =
            file_tasks.len() >= 16 && worker_budget > 1 && !has_duplicate_paths;

        let extract_one = |archive: &mut ZipArchive<SharedPathReader>,
                           task: &PlannedZipFile,
                           buf: &mut [u8]|
         -> Result<(), ArchiveError> {
            ctx.check_point()?;
            guard.record_entry()?;

            let mut entry = if let Some(pw) = &pw_secret {
                archive
                    .by_index_decrypt(task.index, pw.expose().as_bytes())
                    .map_err(map_zip_err)?
            } else {
                archive.by_index(task.index).map_err(map_zip_err)?
            };

            if entry.is_symlink() {
                return Err(ArchiveError::SymlinkBlocked(entry.name().to_string()));
            }
            if entry.is_dir() {
                fs::create_dir_all(&task.safe_target)?;
                extracted_atomic.fetch_add(1, Ordering::Relaxed);
                return Ok(());
            }

            let mark_slot_done = || {
                if let (Some(slot), Some(ref state_mtx)) = (task.tail_slot, &progressive_reclaim) {
                    let mut guard_state = state_mtx.lock();
                    if let Some(new_len) = guard_state.0.mark_done(slot) {
                        guard_state.1.truncate_to(new_len);
                    }
                }
            };

            let final_target = if dest_is_fresh_empty && !has_duplicate_paths {
                task.safe_target.clone()
            } else {
                let Some(resolved) = resolve_conflict_path(&task.safe_target, opts.conflict_policy)?
                else {
                    drop(entry);
                    mark_slot_done();
                    return Ok(());
                };
                resolved
            };

            let mtime = if opts.preserve_timestamps {
                zip_datetime_to_unix(entry.last_modified())
            } else {
                None
            };
            let expected_size = entry.size();
            let (fast_out, mut out_file) =
                FastExtractFile::create_in_verified_dir(&final_target, expected_size)?;
            let written = stream_copy_no_crc_atomic(
                &mut entry,
                &mut out_file,
                &guard,
                CopyProgress {
                    ctx,
                    total_bytes: total_declared,
                    current_label: &task.rel_str,
                },
                &processed_atomic,
                buf,
            )?;
            let committed = fast_out.commit_with_mtime(out_file, written, mtime)?;
            apply_zone_identifier(&committed, zone_id.as_deref());
            drop(entry);
            mark_slot_done();
            extracted_atomic.fetch_add(1, Ordering::Relaxed);
            Ok(())
        };

        if can_parallel {
            let workers = worker_budget.min(file_tasks.len()).max(1);
            let next_task = AtomicUsize::new(0);
            let abort_flag = AtomicBool::new(false);
            let first_err: parking_lot::Mutex<Option<ArchiveError>> = parking_lot::Mutex::new(None);

            std::thread::scope(|scope| {
                for _ in 0..workers {
                    let mut local_archive = base_archive.clone();
                    let next_ref = &next_task;
                    let tasks_ref = &file_tasks;
                    let abort_ref = &abort_flag;
                    let err_ref = &first_err;
                    scope.spawn(move || {
                        perf::set_background_worker_priority();
                        let mut buf = vec![0u8; 256 * 1024];
                        loop {
                            if abort_ref.load(Ordering::Acquire) {
                                break;
                            }
                            let idx = next_ref.fetch_add(1, Ordering::Relaxed);
                            let Some(task) = tasks_ref.get(idx) else {
                                break;
                            };
                            if let Err(err) = extract_one(&mut local_archive, task, &mut buf) {
                                abort_ref.store(true, Ordering::Release);
                                let mut slot = err_ref.lock();
                                if slot.is_none() {
                                    *slot = Some(err);
                                }
                                break;
                            }
                        }
                    });
                }
            });

            if let Some(err) = first_err.into_inner() {
                return Err(err);
            }
            drop(base_archive);
        } else {
            let mut local_archive = base_archive;
            let mut buf = vec![0u8; 256 * 1024];
            for task in &file_tasks {
                extract_one(&mut local_archive, task, &mut buf)?;
            }
            drop(local_archive);
        }

        // [HATCHZIP] All reader handles are now dropped; finalize deletion of the source archive.
        if let Some(state_mtx) = progressive_reclaim {
            let (_, reclaimer) = state_mtx.into_inner();
            reclaimer.finish_delete();
        } else if let Some(targets) = delete_targets {
            try_delete_files_after_extract(&targets);
        }

        Ok(ExtractResult {
            output_dir: dest_root.to_string_lossy().into_owned(),
            entries_extracted: extracted_atomic.load(Ordering::Relaxed),
            bytes_written: processed_atomic.load(Ordering::Relaxed),
        })
    }

    fn test_integrity(
        &self,
        archive_path: &Path,
        limits: &SecurityLimits,
        ctx: &JobContext,
        password: Option<&SecretString>,
    ) -> Result<TestResult, ArchiveError> {
        let mv = ZipStreamReader::open(archive_path)?;
        let archive_bytes = mv.total_len();
        let mut archive = ZipArchive::new(BufReader::new(mv)).map_err(map_zip_err)?;

        let mut guard = BombGuard::new(limits.clone(), archive_bytes);
        let mut total_declared: u64 = 0;
        for i in 0..archive.len() {
            if let Ok(entry) = archive.by_index_raw(i) {
                total_declared = total_declared.saturating_add(entry.size());
            }
        }

        let mut processed = 0u64;
        let mut tested = 0usize;

        for i in 0..archive.len() {
            ctx.check_point()?;
            guard.record_entry()?;
            let is_encrypted = archive
                .by_index_raw(i)
                .map(|e| e.encrypted())
                .unwrap_or(false);
            let mut entry = if is_encrypted {
                let Some(pw) = password.filter(|p| !p.is_empty()) else {
                    return Err(ArchiveError::WrongPassword);
                };
                archive
                    .by_index_decrypt(i, pw.expose().as_bytes())
                    .map_err(map_zip_err)?
            } else {
                archive.by_index(i).map_err(map_zip_err)?
            };

            let name = entry.name().to_string();
            sanitize_entry_path(&name)?;

            if !entry.is_dir() {
                let expected_crc = entry.crc32();
                let (_, actual_crc) = stream_copy_guarded(
                    &mut entry,
                    Option::<&mut std::io::Sink>::None,
                    Some(&mut guard),
                    ctx,
                    &mut processed,
                    total_declared,
                    &name,
                )?;
                if actual_crc != expected_crc {
                    return Err(ArchiveError::IntegrityFailed(format!(
                        "CRC mismatch for {name}: expected {expected_crc:#x}, got {actual_crc:#x}"
                    )));
                }
            }
            tested += 1;
        }

        Ok(TestResult {
            archive_path: archive_path.to_string_lossy().into_owned(),
            entries_tested: tested,
            ok: true,
            total_uncompressed: processed,
        })
    }

    fn preview_entry(
        &self,
        archive_path: &Path,
        entry_path: &str,
        limits: &SecurityLimits,
        password: Option<&SecretString>,
    ) -> Result<EntryPreview, ArchiveError> {
        let target_clean = path_to_forward_slash(&sanitize_entry_path(entry_path)?);
        let mv = ZipStreamReader::open(archive_path)?;
        let archive_bytes = mv.total_len();
        let mut archive = ZipArchive::new(BufReader::new(mv)).map_err(map_zip_err)?;

        let mut guard = BombGuard::new(limits.clone(), archive_bytes);
        let lower = target_clean.to_lowercase();
        let is_img = is_image_extension(&lower);
        let cap = if is_img { PREVIEW_IMAGE_LIMIT } else { PREVIEW_TEXT_LIMIT };

        // [OPTIMASI-07] Scan metadata first using by_index_raw so we only decrypt/open the exact matching entry
        let mut match_info: Option<(usize, bool, u64)> = None;
        for i in 0..archive.len() {
            guard.record_entry()?;
            let raw = archive
                .by_index_raw(i)
                .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;
            let clean = sanitize_entry_path(raw.name())?;
            let rel = path_to_forward_slash(&clean);
            if rel == target_clean && !raw.is_dir() {
                match_info = Some((i, raw.encrypted(), raw.size()));
                break;
            }
        }

        if let Some((i, is_encrypted, declared_size)) = match_info {
            if is_img && declared_size > PREVIEW_IMAGE_LIMIT as u64 {
                return Ok(EntryPreview {
                    path: target_clean,
                    kind: PreviewKind::BinaryTooLarge,
                    mime_type: "application/octet-stream".into(),
                    text_content: None,
                    base64_data: None,
                    truncated: false,
                });
            }
            let mut entry = if is_encrypted {
                let Some(pw) = password.filter(|p| !p.is_empty()) else {
                    return Err(ArchiveError::WrongPassword);
                };
                archive
                    .by_index_decrypt(i, pw.expose().as_bytes())
                    .map_err(map_zip_err)?
            } else {
                archive.by_index(i).map_err(map_zip_err)?
            };

            let mut buf = Vec::with_capacity((declared_size as usize).min(cap));
            let mut limited = (&mut entry).take((cap + 1) as u64);
            limited.read_to_end(&mut buf)?;
            let truncated = buf.len() > cap;
            if truncated {
                buf.truncate(cap);
            }
            guard.record_bytes(buf.len() as u64)?;
            return Ok(build_entry_preview(&target_clean, &buf, truncated));
        }

        Err(ArchiveError::InvalidPath(format!(
            "Entry not found in archive: {entry_path}"
        )))
    }

    fn add_entries(
        &self,
        archive_path: &Path,
        sources: &[String],
        _password: Option<&SecretString>,
    ) -> Result<(), ArchiveError> {
        if is_split_or_multidisk_zip(archive_path) {
            return Err(ArchiveError::UnsupportedFormat(
                "Editing split multi-volume archives is not supported".into(),
            ));
        }
        let (items, _) = collect_source_files_with_progress(sources, &[], &[], false, None)?;
        let src_file = File::open(archive_path)?;
        let mut archive = ZipArchive::new(BufReader::new(src_file))
            .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;

        let (atomic, out_file) = AtomicOutputFile::create(archive_path)?;
        let mut writer = ZipWriter::new(BufWriter::new(out_file));

        let incoming_names: std::collections::HashSet<String> = items
            .iter()
            .map(|i| path_to_forward_slash(&i.rel_path))
            .collect();

        for i in 0..archive.len() {
            let entry = archive
                .by_index_raw(i)
                .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;
            let clean = path_to_forward_slash(&sanitize_entry_path(entry.name())?);
            if incoming_names.contains(&clean) {
                continue;
            }
            writer
                .raw_copy_file(entry)
                .map_err(|e| ArchiveError::Internal(e.to_string()))?;
        }

        let options = SimpleFileOptions::default()
            .compression_method(ZipCompression::Deflated)
            .compression_level(Some(6));

        for item in &items {
            let entry_name = path_to_forward_slash(&item.rel_path);
            if item.is_dir {
                writer
                    .add_directory(format!("{entry_name}/"), options)
                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
            } else {
                writer
                    .start_file(&entry_name, options)
                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                let mut f = BufReader::new(File::open(&item.abs_path)?);
                std::io::copy(&mut f, &mut writer)?;
            }
        }

        let inner = writer
            .finish()
            .map_err(|e| ArchiveError::Internal(e.to_string()))?;
        drop(inner);
        drop(archive);
        atomic.commit()?;
        Ok(())
    }

    fn rename_entry(
        &self,
        archive_path: &Path,
        old_path: &str,
        new_path: &str,
        _password: Option<&SecretString>,
    ) -> Result<(), ArchiveError> {
        if is_split_or_multidisk_zip(archive_path) {
            return Err(ArchiveError::UnsupportedFormat(
                "Editing split multi-volume archives is not supported".into(),
            ));
        }
        let old_clean = path_to_forward_slash(&sanitize_entry_path(old_path)?);
        let new_clean = path_to_forward_slash(&sanitize_entry_path(new_path)?);

        let src_file = File::open(archive_path)?;
        let mut archive = ZipArchive::new(BufReader::new(src_file))
            .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;

        let (atomic, out_file) = AtomicOutputFile::create(archive_path)?;
        let mut writer = ZipWriter::new(BufWriter::new(out_file));
        let mut found = false;

        for i in 0..archive.len() {
            let entry = archive
                .by_index_raw(i)
                .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;
            let current_clean = path_to_forward_slash(&sanitize_entry_path(entry.name())?);

            if current_clean == old_clean {
                found = true;
                let final_name = if entry.is_dir() {
                    format!("{new_clean}/")
                } else {
                    new_clean.clone()
                };
                writer
                    .raw_copy_file_rename(entry, final_name)
                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
            } else if current_clean.starts_with(&format!("{old_clean}/")) {
                found = true;
                let suffix = &current_clean[old_clean.len()..];
                let final_name = if entry.is_dir() {
                    format!("{new_clean}{suffix}/")
                } else {
                    format!("{new_clean}{suffix}")
                };
                writer
                    .raw_copy_file_rename(entry, final_name)
                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
            } else {
                writer
                    .raw_copy_file(entry)
                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
            }
        }

        if !found {
            return Err(ArchiveError::InvalidPath(format!(
                "Entry not found: {old_clean}"
            )));
        }

        let inner = writer
            .finish()
            .map_err(|e| ArchiveError::Internal(e.to_string()))?;
        drop(inner);
        drop(archive);
        atomic.commit()?;
        Ok(())
    }

    fn delete_entries(
        &self,
        archive_path: &Path,
        entry_paths: &[String],
        _password: Option<&SecretString>,
    ) -> Result<(), ArchiveError> {
        if is_split_or_multidisk_zip(archive_path) {
            return Err(ArchiveError::UnsupportedFormat(
                "Editing split multi-volume archives is not supported".into(),
            ));
        }
        let mut targets = Vec::with_capacity(entry_paths.len());
        for p in entry_paths {
            targets.push(path_to_forward_slash(&sanitize_entry_path(p)?));
        }

        let src_file = File::open(archive_path)?;
        let mut archive = ZipArchive::new(BufReader::new(src_file))
            .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;

        let (atomic, out_file) = AtomicOutputFile::create(archive_path)?;
        let mut writer = ZipWriter::new(BufWriter::new(out_file));

        for i in 0..archive.len() {
            let entry = archive
                .by_index_raw(i)
                .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;
            let current_clean = path_to_forward_slash(&sanitize_entry_path(entry.name())?);
            let should_delete = targets.iter().any(|t| {
                current_clean == *t || current_clean.starts_with(&format!("{t}/"))
            });
            if should_delete {
                continue;
            }
            writer
                .raw_copy_file(entry)
                .map_err(|e| ArchiveError::Internal(e.to_string()))?;
        }

        let inner = writer
            .finish()
            .map_err(|e| ArchiveError::Internal(e.to_string()))?;
        drop(inner);
        drop(archive);
        atomic.commit()?;
        Ok(())
    }
}

impl ZipEngine {
    /// Re-encrypts (or updates password on) an existing ZIP archive atomically using AES-256.
    pub fn set_zip_password(
        archive_path: &Path,
        new_password: &SecretString,
        current_password: Option<&SecretString>,
    ) -> Result<(), ArchiveError> {
        if is_split_or_multidisk_zip(archive_path) {
            return Err(ArchiveError::UnsupportedFormat(
                "Editing split multi-volume archives is not supported".into(),
            ));
        }
        if new_password.is_empty() {
            return Err(ArchiveError::Internal("Password cannot be empty".into()));
        }

        let src_file = File::open(archive_path)?;
        let mut archive = ZipArchive::new(BufReader::new(src_file)).map_err(map_zip_err)?;
        let comment = String::from_utf8_lossy(archive.comment()).to_string();

        let (atomic, out_file) = AtomicOutputFile::create(archive_path)?;
        let mut writer = ZipWriter::new(BufWriter::new(out_file));
        if !comment.is_empty() {
            writer.set_comment(comment);
        }

        for i in 0..archive.len() {
            let is_dir;
            let raw_name: String;
            let method;
            let is_encrypted;
            {
                let raw = archive.by_index_raw(i).map_err(map_zip_err)?;
                is_dir = raw.is_dir();
                raw_name = raw.name().to_string();
                method = raw.compression();
                is_encrypted = raw.encrypted();
            }

            let clean = sanitize_entry_path(&raw_name)?;
            let name_slash = path_to_forward_slash(&clean);

            if is_dir {
                let dir_opts = SimpleFileOptions::default();
                writer
                    .add_directory(name_slash, dir_opts)
                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                continue;
            }

            let mut entry = if is_encrypted {
                let Some(pw) = current_password.filter(|p| !p.is_empty()) else {
                    return Err(ArchiveError::WrongPassword);
                };
                archive
                    .by_index_decrypt(i, pw.expose().as_bytes())
                    .map_err(map_zip_err)?
            } else {
                archive.by_index(i).map_err(map_zip_err)?
            };

            let write_method = match method {
                ZipCompression::Stored => ZipCompression::Stored,
                ZipCompression::Bzip2 => ZipCompression::Bzip2,
                ZipCompression::Zstd => ZipCompression::Zstd,
                _ => ZipCompression::Deflated,
            };
            let opts = SimpleFileOptions::default()
                .compression_method(write_method)
                .with_aes_encryption(zip::AesMode::Aes256, new_password.expose());

            writer
                .start_file(name_slash, opts)
                .map_err(|e| ArchiveError::Internal(e.to_string()))?;
            io::copy(&mut entry, &mut writer).map_err(ArchiveError::Io)?;
        }

        let inner = writer
            .finish()
            .map_err(|e| ArchiveError::Internal(e.to_string()))?;
        drop(inner);
        drop(archive);
        atomic.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use crate::engine::ConflictPolicy;
    use crate::jobs::JobKind;
    use std::sync::Arc;
    use tempfile::TempDir;

    fn noop_ctx(kind: JobKind) -> JobContext {
        JobContext::standalone("t", kind, "test", Arc::new(|_| {}))
    }

    #[test]
    fn zip_create_list_test_extract_roundtrip() {
        let tmp = TempDir::new().expect("tempdir");
        let src_dir = tmp.path().join("src");
        fs::create_dir_all(src_dir.join("sub")).unwrap();
        fs::write(src_dir.join("hello.txt"), b"Hello ArcPress ZIP!").unwrap();
        fs::write(src_dir.join("sub/data.json"), br#"{"ok":true}"#).unwrap();
        fs::write(src_dir.join("ignore.log"), b"ignored").unwrap();

        let archive_path = tmp.path().join("out.zip");
        let engine = ZipEngine;

        let create_res = engine
            .create(
                &CreateArchiveOptions {
                    sources: vec![src_dir.to_string_lossy().into_owned()],
                    output_path: archive_path.to_string_lossy().into_owned(),
                    format: ArchiveFormatKind::Zip,
                    level: 6,
                    method: CompressionMethod::Deflate,
                    threads: 0,
                    include_patterns: vec![],
                    exclude_patterns: vec!["*.log".into()],
                    ignore_hidden: true,
                    delete_source_after: false,
                    password: None,
                    encrypt_filenames: false,
                    solid_archive: false,
                    dictionary_size_mb: 0,
                    split_volume_bytes: 0,
                },
                &noop_ctx(JobKind::Create),
            )
            .expect("create zip");
        assert!(create_res.entries_written >= 2);
        assert!(archive_path.exists());

        let listed = engine
            .list(&archive_path, &SecurityLimits::default(), None)
            .expect("list zip");
        assert!(listed.iter().any(|e| e.path.ends_with("hello.txt")));
        assert!(!listed.iter().any(|e| e.path.ends_with("ignore.log")));

        let test_res = engine
            .test_integrity(&archive_path, &SecurityLimits::default(), &noop_ctx(JobKind::Test), None)
            .expect("test zip");
        assert!(test_res.ok);

        let extract_dir = tmp.path().join("extracted");
        let ext_res = engine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive_path.to_string_lossy().into_owned(),
                    output_dir: extract_dir.to_string_lossy().into_owned(),
                    selected_entries: None,
                    conflict_policy: ConflictPolicy::Overwrite,
                    preserve_timestamps: true,
                    limits: SecurityLimits::default(),
                    password: None,
                    ..ExtractArchiveOptions::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("extract zip");
        assert!(ext_res.entries_extracted >= 2);
        assert_eq!(
            fs::read(extract_dir.join("src/hello.txt")).unwrap(),
            b"Hello ArcPress ZIP!"
        );
    }

    #[test]
    fn zip_blocks_zip_slip_malicious_entry() {
        let tmp = TempDir::new().expect("tempdir");
        let bad_zip = tmp.path().join("evil.zip");
        {
            let f = File::create(&bad_zip).unwrap();
            let mut zw = ZipWriter::new(f);
            zw.start_file("../evil.txt", SimpleFileOptions::default())
                .unwrap();
            zw.write_all(b"pwned").unwrap();
            zw.finish().unwrap();
        }

        let engine = ZipEngine;
        let out_dir = tmp.path().join("out");
        let res = engine.extract(
            &ExtractArchiveOptions {
                archive_path: bad_zip.to_string_lossy().into_owned(),
                output_dir: out_dir.to_string_lossy().into_owned(),
                selected_entries: None,
                conflict_policy: ConflictPolicy::Overwrite,
                preserve_timestamps: false,
                limits: SecurityLimits::default(),
                password: None,
                ..ExtractArchiveOptions::default()
            },
            &noop_ctx(JobKind::Extract),
        );
        assert!(matches!(res, Err(ArchiveError::PathTraversal(_))));
        assert!(!tmp.path().join("evil.txt").exists());
    }

    #[test]
    fn zip_cancellation_cleans_temp_file() {
        let tmp = TempDir::new().expect("tempdir");
        let src = tmp.path().join("big.bin");
        fs::write(&src, vec![42u8; 256 * 1024]).unwrap();

        let out = tmp.path().join("cancelled.zip");
        let ctx = noop_ctx(JobKind::Create);
        ctx.request_cancel();

        let res = ZipEngine.create(
            &CreateArchiveOptions {
                sources: vec![src.to_string_lossy().into_owned()],
                output_path: out.to_string_lossy().into_owned(),
                format: ArchiveFormatKind::Zip,
                level: 5,
                method: CompressionMethod::Deflate,
                threads: 0,
                include_patterns: vec![],
                exclude_patterns: vec![],
                ignore_hidden: false,
                delete_source_after: false,
                password: None,
                encrypt_filenames: false,
                solid_archive: false,
                dictionary_size_mb: 0,
                split_volume_bytes: 0,
            },
            &ctx,
        );
        assert!(matches!(res, Err(ArchiveError::Cancelled)));
        assert!(!out.exists());
        // No leftover .ap-tmp files
        let leftovers: Vec<_> = fs::read_dir(tmp.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("ap-tmp"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn zip_extract_selected_and_conflict_policies() {
        let tmp = TempDir::new().unwrap();
        let src = tmp.path().join("docs");
        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("a.txt"), b"original-a").unwrap();
        fs::write(src.join("b.txt"), b"original-b").unwrap();

        let archive = tmp.path().join("sel.zip");
        ZipEngine
            .create(
                &CreateArchiveOptions {
                    sources: vec![src.to_string_lossy().into_owned()],
                    output_path: archive.to_string_lossy().into_owned(),
                    format: ArchiveFormatKind::Zip,
                    level: 5,
                    method: CompressionMethod::Deflate,
                    threads: 0,
                    include_patterns: vec![],
                    exclude_patterns: vec![],
                    ignore_hidden: false,
                    delete_source_after: false,
                    password: None,
                    encrypt_filenames: false,
                    solid_archive: false,
                    dictionary_size_mb: 0,
                    split_volume_bytes: 0,
                },
                &noop_ctx(JobKind::Create),
            )
            .unwrap();

        let out = tmp.path().join("out");
        fs::create_dir_all(out.join("docs")).unwrap();
        fs::write(out.join("docs/a.txt"), b"existing").unwrap();

        // Extract only docs/a.txt with Rename policy
        ZipEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive.to_string_lossy().into_owned(),
                    output_dir: out.to_string_lossy().into_owned(),
                    selected_entries: Some(vec!["docs/a.txt".into()]),
                    conflict_policy: ConflictPolicy::Rename,
                    preserve_timestamps: true,
                    limits: SecurityLimits::default(),
                    password: None,
                    ..ExtractArchiveOptions::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .unwrap();

        assert_eq!(fs::read(out.join("docs/a.txt")).unwrap(), b"existing");
        assert_eq!(fs::read(out.join("docs/a (1).txt")).unwrap(), b"original-a");
        assert!(!out.join("docs/b.txt").exists());
    }

    #[test]
    fn zip_preview_and_atomic_edit_add_rename_delete() {
        let tmp = TempDir::new().unwrap();
        let src = tmp.path().join("bundle");
        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("config.json"), br#"{"name":"ArcPress","v":1}"#).unwrap();
        fs::write(src.join("notes.txt"), b"Initial note").unwrap();

        let archive = tmp.path().join("edit.zip");
        ZipEngine
            .create(
                &CreateArchiveOptions {
                    sources: vec![src.to_string_lossy().into_owned()],
                    output_path: archive.to_string_lossy().into_owned(),
                    format: ArchiveFormatKind::Zip,
                    level: 5,
                    method: CompressionMethod::Deflate,
                    threads: 0,
                    include_patterns: vec![],
                    exclude_patterns: vec![],
                    ignore_hidden: false,
                    delete_source_after: false,
                    password: None,
                    encrypt_filenames: false,
                    solid_archive: false,
                    dictionary_size_mb: 0,
                    split_volume_bytes: 0,
                },
                &noop_ctx(JobKind::Create),
            )
            .unwrap();

        // Preview JSON
        let preview = ZipEngine
            .preview_entry(&archive, "bundle/config.json", &SecurityLimits::default(), None)
            .expect("preview json");
        assert_eq!(preview.kind, PreviewKind::Json);
        assert!(preview.text_content.unwrap().contains("\"ArcPress\""));

        // Add new file
        let extra = tmp.path().join("extra.md");
        fs::write(&extra, b"# Added").unwrap();
        ZipEngine
            .add_entries(&archive, &[extra.to_string_lossy().into_owned()], None)
            .expect("add entry");

        // Rename file & block traversal on rename
        assert!(matches!(
            ZipEngine.rename_entry(&archive, "extra.md", "../escape.md", None),
            Err(ArchiveError::PathTraversal(_))
        ));
        ZipEngine
            .rename_entry(&archive, "extra.md", "docs/added.md", None)
            .expect("rename entry");

        // Delete original notes.txt
        ZipEngine
            .delete_entries(&archive, &["bundle/notes.txt".into()], None)
            .expect("delete entry");

        let listed = ZipEngine
            .list(&archive, &SecurityLimits::default(), None)
            .expect("list after edits");
        let paths: Vec<_> = listed.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"bundle/config.json"));
        assert!(paths.contains(&"docs/added.md"));
        assert!(!paths.contains(&"extra.md"));
        assert!(!paths.contains(&"bundle/notes.txt"));
    }

    #[test]
    fn zip_aes256_password_roundtrip() {
        let tmp = TempDir::new().unwrap();
        let src = tmp.path().join("secret.txt");
        fs::write(&src, b"Encrypted ZIP AES-256 payload").unwrap();

        let archive = tmp.path().join("aes.zip");
        ZipEngine
            .create(
                &CreateArchiveOptions {
                    sources: vec![src.to_string_lossy().into_owned()],
                    output_path: archive.to_string_lossy().into_owned(),
                    format: ArchiveFormatKind::Zip,
                    level: 6,
                    method: CompressionMethod::Deflate,
                    threads: 0,
                    include_patterns: vec![],
                    exclude_patterns: vec![],
                    ignore_hidden: false,
                    delete_source_after: false,
                    password: Some("ZipPass#123".into()),
                    encrypt_filenames: false,
                    solid_archive: false,
                    dictionary_size_mb: 0,
                    split_volume_bytes: 0,
                },
                &noop_ctx(JobKind::Create),
            )
            .expect("create aes zip");

        let out = tmp.path().join("ext");
        // Missing password fails
        assert!(matches!(
            ZipEngine.extract(
                &ExtractArchiveOptions {
                    archive_path: archive.to_string_lossy().into_owned(),
                    output_dir: out.to_string_lossy().into_owned(),
                    selected_entries: None,
                    conflict_policy: ConflictPolicy::Overwrite,
                    preserve_timestamps: true,
                    limits: SecurityLimits::default(),
                    password: None,
                    ..ExtractArchiveOptions::default()
                },
                &noop_ctx(JobKind::Extract),
            ),
            Err(ArchiveError::WrongPassword)
        ));

        // Correct password succeeds
        ZipEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive.to_string_lossy().into_owned(),
                    output_dir: out.to_string_lossy().into_owned(),
                    selected_entries: None,
                    conflict_policy: ConflictPolicy::Overwrite,
                    preserve_timestamps: true,
                    limits: SecurityLimits::default(),
                    password: Some("ZipPass#123".into()),
                    ..ExtractArchiveOptions::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("extract aes zip");
        assert_eq!(
            fs::read(out.join("secret.txt")).unwrap(),
            b"Encrypted ZIP AES-256 payload"
        );
    }

    #[test]
    fn zip_sets_and_reads_comment() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("note.txt");
        fs::write(&src, b"sprint 2 comment payload").unwrap();
        let archive = tmp.path().join("commented.zip");

        ZipEngine
            .create(
                &CreateArchiveOptions {
                    sources: vec![src.to_string_lossy().into_owned()],
                    output_path: archive.to_string_lossy().into_owned(),
                    format: ArchiveFormatKind::Zip,
                    level: 5,
                    method: CompressionMethod::Deflate,
                    threads: 0,
                    include_patterns: vec![],
                    exclude_patterns: vec![],
                    ignore_hidden: false,
                    delete_source_after: false,
                    password: None,
                    encrypt_filenames: false,
                    solid_archive: false,
                    dictionary_size_mb: 0,
                    split_volume_bytes: 0,
                },
                &noop_ctx(JobKind::Create),
            )
            .expect("create zip");

        ZipEngine::set_zip_comment(&archive, "ArcPress Sprint 2 Comment").expect("set comment");
        let file = File::open(&archive).unwrap();
        let zr = ZipArchive::new(BufReader::new(file)).unwrap();
        assert_eq!(
            String::from_utf8_lossy(zr.comment()).as_ref(),
            "ArcPress Sprint 2 Comment"
        );
    }

    #[test]
    fn zip_parallel_extract_preserves_timestamps_conflicts_and_limits() {
        let tmp = TempDir::new().unwrap();
        let archive_path = tmp.path().join("many_files.zip");

        {
            let f = File::create(&archive_path).unwrap();
            let mut zw = ZipWriter::new(f);
            let dt = zip::DateTime::from_date_and_time(2024, 6, 15, 10, 30, 0).unwrap();
            let opts = SimpleFileOptions::default()
                .compression_method(ZipCompression::Deflated)
                .last_modified_time(dt);
            for d in 0..10 {
                zw.add_directory(format!("rootpkg/dir_{d:02}/"), opts).unwrap();
                for i in 0..30 {
                    let idx = d * 30 + i;
                    zw.start_file(format!("rootpkg/dir_{d:02}/item_{idx:03}.txt"), opts)
                        .unwrap();
                    zw.write_all(format!("payload-{idx}-ok").as_bytes()).unwrap();
                }
            }
            zw.finish().unwrap();
        }

        // Parallel extract into fresh directory matching root folder (`rootpkg`) with eliminate_dup_root
        let dest = tmp.path().join("rootpkg");
        let res = ZipEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive_path.to_string_lossy().into_owned(),
                    output_dir: dest.to_string_lossy().into_owned(),
                    selected_entries: None,
                    conflict_policy: ConflictPolicy::Overwrite,
                    preserve_timestamps: true,
                    limits: SecurityLimits::default(),
                    password: None,
                    smart_extract: false,
                    eliminate_dup_root: true,
                    preserve_zone_id: false,
                    progressive_delete_archive: false,
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("parallel extract");
        assert_eq!(res.entries_extracted, 310);

        let sample = dest.join("dir_05/item_162.txt");
        assert_eq!(fs::read_to_string(&sample).unwrap(), "payload-162-ok");
        let modified = fs::metadata(&sample).unwrap().modified().unwrap();
        let secs = modified
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        assert!(secs > 1_700_000_000, "Expected preserved 2024 mtime, got {secs}");

        // Existing destination + ConflictPolicy::Rename keeps originals and creates renamed files
        let res_rename = ZipEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive_path.to_string_lossy().into_owned(),
                    output_dir: dest.to_string_lossy().into_owned(),
                    selected_entries: Some(vec!["rootpkg/dir_05/item_162.txt".into()]),
                    conflict_policy: ConflictPolicy::Rename,
                    preserve_timestamps: true,
                    limits: SecurityLimits::default(),
                    password: None,
                    smart_extract: false,
                    eliminate_dup_root: true,
                    preserve_zone_id: false,
                    progressive_delete_archive: false,
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("rename conflict extract");
        assert_eq!(res_rename.entries_extracted, 1);
        assert!(dest.join("dir_05/item_162 (1).txt").exists());

        // AtomicBombGuard max_entries enforcement blocks oversized archive
        let res_bomb = ZipEngine.extract(
            &ExtractArchiveOptions {
                archive_path: archive_path.to_string_lossy().into_owned(),
                output_dir: tmp.path().join("blocked").to_string_lossy().into_owned(),
                selected_entries: None,
                conflict_policy: ConflictPolicy::Overwrite,
                preserve_timestamps: false,
                limits: SecurityLimits {
                    max_entries: 50,
                    ..Default::default()
                },
                password: None,
                smart_extract: false,
                eliminate_dup_root: false,
                preserve_zone_id: false,
                progressive_delete_archive: false,
            },
            &noop_ctx(JobKind::Extract),
        );
        assert!(matches!(res_bomb, Err(ArchiveError::ZipBombDetected(_))));
    }

    #[test]
    fn lists_and_extracts_pkzip_z01_split_archive() {
        let tmp = TempDir::new().unwrap();
        let flat_zip = tmp.path().join("flat.zip");
        {
            let f = File::create(&flat_zip).unwrap();
            let mut zw = ZipWriter::new(f);
            let opts = SimpleFileOptions::default().compression_method(ZipCompression::Stored);
            zw.start_file("alpha.txt", opts).unwrap();
            zw.write_all(b"Alpha content across disk 0!").unwrap();
            zw.start_file("beta.txt", opts).unwrap();
            zw.write_all(b"Beta content across disk 1!").unwrap();
            zw.finish().unwrap();
        }
        let raw = fs::read(&flat_zip).unwrap();
        // Locate Central Directory via EOCD in flat.zip
        let eocd_pos = raw.windows(4).rposition(|w| w == b"PK\x05\x06").unwrap();
        let cd_offset = u32::from_le_bytes(raw[eocd_pos + 16..eocd_pos + 20].try_into().unwrap()) as usize;
        // Split local data across disk 0 (.z01) and disk 1 (.zip), adjusting CEN offsets & EOCD
        // Include PK\x07\x08 spanning signature at start of disk 0 (4 bytes).
        let split_point = cd_offset / 2;
        let mut z01 = Vec::from(&b"PK\x07\x08"[..]);
        z01.extend_from_slice(&raw[..split_point]);
        let mut zip_part = raw[split_point..].to_vec();

        let disk0_len = z01.len();
        let mut cd_cursor = cd_offset - split_point;
        let new_eocd_pos = eocd_pos - split_point;
        // Rewrite CEN entries to use disk-relative offsets & disk_start
        while cd_cursor < new_eocd_pos {
            assert_eq!(&zip_part[cd_cursor..cd_cursor + 4], b"PK\x01\x02");
            let name_len = u16::from_le_bytes(zip_part[cd_cursor + 28..cd_cursor + 30].try_into().unwrap()) as usize;
            let extra_len = u16::from_le_bytes(zip_part[cd_cursor + 30..cd_cursor + 32].try_into().unwrap()) as usize;
            let cmt_len = u16::from_le_bytes(zip_part[cd_cursor + 32..cd_cursor + 34].try_into().unwrap()) as usize;
            let orig_off = u32::from_le_bytes(zip_part[cd_cursor + 42..cd_cursor + 46].try_into().unwrap()) as usize;
            let global_off = orig_off + 4; // shifted by 4-byte PK\x07\x08
            let (disk, rel_off): (u16, u32) = if global_off < disk0_len {
                (0, global_off as u32)
            } else {
                (1, (global_off - disk0_len) as u32)
            };
            zip_part[cd_cursor + 34..cd_cursor + 36].copy_from_slice(&disk.to_le_bytes());
            zip_part[cd_cursor + 42..cd_cursor + 46].copy_from_slice(&rel_off.to_le_bytes());
            cd_cursor += 46 + name_len + extra_len + cmt_len;
        }
        // Rewrite EOCD disk numbers + CD offset relative to disk 1
        zip_part[new_eocd_pos + 4..new_eocd_pos + 6].copy_from_slice(&1u16.to_le_bytes());
        zip_part[new_eocd_pos + 6..new_eocd_pos + 8].copy_from_slice(&1u16.to_le_bytes());
        let cd_on_disk1 = (cd_offset - split_point) as u32;
        zip_part[new_eocd_pos + 16..new_eocd_pos + 20].copy_from_slice(&cd_on_disk1.to_le_bytes());

        let z01_path = tmp.path().join("splitpkg.z01");
        let zip_path = tmp.path().join("splitpkg.zip");
        fs::write(&z01_path, &z01).unwrap();
        fs::write(&zip_path, &zip_part).unwrap();

        let entries = ZipEngine
            .list(&z01_path, &SecurityLimits::default(), None)
            .expect("list from .z01");
        assert_eq!(entries.len(), 2);

        let out_dir = tmp.path().join("extracted");
        ZipEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: zip_path.to_string_lossy().into_owned(),
                    output_dir: out_dir.to_string_lossy().into_owned(),
                    conflict_policy: ConflictPolicy::Overwrite,
                    ..Default::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("extract from .zip of split archive");
        assert_eq!(
            fs::read_to_string(out_dir.join("alpha.txt")).unwrap(),
            "Alpha content across disk 0!"
        );
        assert_eq!(
            fs::read_to_string(out_dir.join("beta.txt")).unwrap(),
            "Beta content across disk 1!"
        );
    }

    #[test]
    fn zip_progressive_delete_extracts_and_removes_only_on_full_extract() {
        let tmp = TempDir::new().unwrap();
        let src_dir = tmp.path().join("src");
        fs::create_dir_all(&src_dir).unwrap();
        let mut blobs = Vec::new();
        for idx in 0..20 {
            let name = format!("chunk_{idx:02}.bin");
            let mut state: u32 = 0x1357_9BDFu32.wrapping_add((idx as u32).wrapping_mul(0x9E37_79B9));
            let data: Vec<u8> = (0..64 * 1024)
                .map(|_| {
                    state ^= state << 13;
                    state ^= state >> 17;
                    state ^= state << 5;
                    (state & 0xFF) as u8
                })
                .collect();
            fs::write(src_dir.join(&name), &data).unwrap();
            blobs.push((name, data));
        }

        let archive_path = tmp.path().join("hatch_test.zip");
        ZipEngine
            .create(
                &CreateArchiveOptions {
                    sources: vec![src_dir.to_string_lossy().into_owned()],
                    output_path: archive_path.to_string_lossy().into_owned(),
                    format: ArchiveFormatKind::Zip,
                    level: 1,
                    method: CompressionMethod::Deflate,
                    threads: 0,
                    include_patterns: vec![],
                    exclude_patterns: vec![],
                    ignore_hidden: false,
                    delete_source_after: false,
                    password: None,
                    encrypt_filenames: false,
                    solid_archive: false,
                    dictionary_size_mb: 0,
                    split_volume_bytes: 0,
                },
                &noop_ctx(JobKind::Create),
            )
            .expect("create zip");
        assert!(archive_path.exists());

        // 1) Partial selection MUST keep archive intact even when progressive_delete_archive = true
        let partial_out = tmp.path().join("partial");
        ZipEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive_path.to_string_lossy().into_owned(),
                    output_dir: partial_out.to_string_lossy().into_owned(),
                    selected_entries: Some(vec!["src/chunk_00.bin".to_string()]),
                    conflict_policy: ConflictPolicy::Overwrite,
                    progressive_delete_archive: true,
                    ..Default::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("partial extract");
        assert!(archive_path.exists(), "partial extract must keep archive");

        // 2) Full extract with progressive_delete_archive = false MUST keep archive intact
        let keep_out = tmp.path().join("keep");
        ZipEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive_path.to_string_lossy().into_owned(),
                    output_dir: keep_out.to_string_lossy().into_owned(),
                    conflict_policy: ConflictPolicy::Overwrite,
                    progressive_delete_archive: false,
                    ..Default::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("keep extract");
        assert!(archive_path.exists(), "disabled progressive delete must keep archive");

        // 3) Full extract with progressive_delete_archive = true MUST extract all files & delete archive
        let del_out = tmp.path().join("del");
        ZipEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive_path.to_string_lossy().into_owned(),
                    output_dir: del_out.to_string_lossy().into_owned(),
                    conflict_policy: ConflictPolicy::Overwrite,
                    progressive_delete_archive: true,
                    ..Default::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("progressive delete extract");
        assert!(!archive_path.exists(), "full extract must remove archive");
        for (name, data) in &blobs {
            assert_eq!(fs::read(del_out.join("src").join(name)).unwrap(), *data);
        }
    }
}
