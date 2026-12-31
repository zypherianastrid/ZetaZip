use std::collections::{BTreeSet, HashSet};
use std::fs::{self, File};
use std::io::{self, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;

use sevenz_rust2::encoder_options::{AesEncoderOptions, Lzma2Options};
use sevenz_rust2::{
    prepare_block, ArchiveEntry as SevenZArchiveEntry, ArchiveReader as SevenZReader,
    ArchiveWriter as SevenZWriter, BlockDecoder, EncoderConfiguration as SevenZMethodConfiguration,
    EncoderMethod as SevenZMethod, EntryDecision, Error as SevenZError, Password, PreparedBlock,
    SourceReader,
};

use crate::engine::hatch_reclaim::{
    collect_archive_delete_targets, is_single_regular_file, try_delete_files_after_extract,
    ArchiveSpaceReclaimer, TailWatermarkTracker,
};
use crate::engine::io_helpers::{
    collect_source_files_with_progress, resolve_conflict_path, stream_copy_guarded_with_buf,
    stream_copy_no_crc_atomic, AtomicOutputFile, CopyProgress, FastExtractFile,
};
use crate::engine::perf::{self, DirCache};
use crate::engine::split_volume::{is_split_volume_path, split_file_into_volumes, MultiVolumeReader};
use crate::engine::{
    apply_zone_identifier, build_entry_preview, is_image_extension, matches_selected,
    path_to_forward_slash, read_archive_zone_id, remove_sources_if_requested,
    resolve_smart_extract_root, ArchiveEntryInfo, ArchiveFormat, ArchiveFormatKind,
    CompressionMethod, CreateArchiveOptions, CreateResult, EntryPreview, ExtractArchiveOptions,
    ExtractResult, PreviewKind, TestResult, PREVIEW_IMAGE_LIMIT, PREVIEW_TEXT_LIMIT,
};
use crate::error::ArchiveError;
use crate::jobs::JobContext;
use crate::security::{
    resolve_safe_destination_cached, sanitize_entry_path, AtomicBombGuard, BombGuard, SecretString,
    SecurityLimits,
};

pub struct SevenzEngine;

fn to_sevenz_password(secret: Option<&SecretString>) -> Password {
    match secret {
        Some(s) if !s.is_empty() => Password::from(s.expose()),
        _ => Password::empty(),
    }
}

fn map_sevenz_err(err: SevenZError) -> ArchiveError {
    match err {
        SevenZError::PasswordRequired | SevenZError::MaybeBadPassword(_) => {
            ArchiveError::WrongPassword
        }
        SevenZError::BadTerminatedStreamsInfo(_) | SevenZError::UnsupportedCompressionMethod(_) => {
            ArchiveError::IntegrityFailed(err.to_string())
        }
        SevenZError::Io(io_err, _) => ArchiveError::Io(io_err),
        other => {
            let msg = other.to_string();
            if msg.to_lowercase().contains("password") {
                ArchiveError::WrongPassword
            } else {
                ArchiveError::IntegrityFailed(msg)
            }
        }
    }
}

fn build_lzma2_options(
    level: u32,
    dictionary_size_mb: u32,
    block_bytes: u64,
    mt_threads: u32,
) -> Lzma2Options {
    let clamped_level = level.clamp(0, 9);
    // Levels 4..=5 ("Balanced") use preset 3's Fast hc4 match-finder + 1..4 MiB dict
    // so multi-threaded chunking actually activates across all cores on 4-32 MiB streams
    // instead of stalling on a single-threaded 16 MiB Normal bt4 pass.
    // Levels 6..=9 ("Max") retain full Normal bt4 presets.
    let effective_preset = if clamped_level <= 5 && dictionary_size_mb == 0 {
        clamped_level.min(3)
    } else {
        clamped_level
    };
    let max_auto_dict: u32 = match clamped_level {
        0..=2 => 1024 * 1024,
        3..=5 => 4 * 1024 * 1024,
        6 => 8 * 1024 * 1024,
        _ => 32 * 1024 * 1024,
    };
    let eff_dict: Option<u32> = if dictionary_size_mb > 0 {
        Some(
            dictionary_size_mb
                .saturating_mul(1024 * 1024)
                .clamp(64 * 1024, 128 * 1024 * 1024),
        )
    } else if block_bytes > 0 && block_bytes < max_auto_dict as u64 {
        let pow2 = (block_bytes as u32).max(16 * 1024).next_power_of_two();
        Some(pow2.clamp(16 * 1024, max_auto_dict))
    } else {
        Some(max_auto_dict)
    };

    let mut opts = if mt_threads > 1 && block_bytes >= 2 * 1024 * 1024 {
        let chunk = if effective_preset <= 3 {
            (block_bytes / (mt_threads as u64)).clamp(1024 * 1024, 2 * 1024 * 1024)
        } else {
            let dict_floor = eff_dict.unwrap_or(max_auto_dict) as u64;
            (block_bytes / (mt_threads as u64))
                .max(dict_floor)
                .max(1024 * 1024)
        };
        Lzma2Options::from_level_mt(effective_preset, mt_threads, chunk)
    } else {
        Lzma2Options::from_level(effective_preset)
    };
    if let Some(d) = eff_dict {
        opts.set_dictionary_size(d);
    }
    opts
}

fn build_content_methods(
    method: CompressionMethod,
    level: u32,
    dictionary_size_mb: u32,
    block_bytes: u64,
    mt_threads: u32,
    password: Option<&SecretString>,
) -> Vec<SevenZMethodConfiguration> {
    let mut methods: Vec<SevenZMethodConfiguration> = Vec::new();
    if let Some(pw) = password {
        if !pw.is_empty() {
            methods.push(AesEncoderOptions::new(Password::from(pw.expose())).into());
        }
    }
    if level == 0 || matches!(method, CompressionMethod::Store) {
        methods.push(SevenZMethodConfiguration::new(SevenZMethod::COPY));
    } else {
        methods.push(build_lzma2_options(level, dictionary_size_mb, block_bytes, mt_threads).into());
    }
    methods
}

fn configure_writer(
    writer: &mut SevenZWriter<std::io::BufWriter<File>>,
    level: u32,
    dictionary_size_mb: u32,
    password: Option<&SecretString>,
    encrypt_filenames: bool,
) {
    if password.is_some_and(|p| !p.is_empty()) {
        writer.set_encrypt_header(encrypt_filenames);
    }
    writer.set_content_methods(build_content_methods(
        CompressionMethod::Lzma,
        level,
        dictionary_size_mb,
        0,
        1,
        password,
    ));
}

/// Lazy sequential reader opening one file at a time only when read and closing on EOF,
/// reporting real-time byte progress and checking pause/cancellation during large files.
enum InnerLazyFile {
    Unbuffered(File),
    Buffered(BufReader<File>),
}

impl Read for InnerLazyFile {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Self::Unbuffered(f) => f.read(buf),
            Self::Buffered(b) => b.read(buf),
        }
    }
}

struct LazyProgressFileReader<'a> {
    path: PathBuf,
    entry_name: String,
    file_size: u64,
    inner: Option<InnerLazyFile>,
    finished: bool,
    ctx: &'a JobContext,
    processed_atomic: &'a AtomicU64,
    total_bytes: u64,
}

impl<'a> LazyProgressFileReader<'a> {
    fn new(
        path: PathBuf,
        entry_name: String,
        file_size: u64,
        ctx: &'a JobContext,
        processed_atomic: &'a AtomicU64,
        total_bytes: u64,
    ) -> Self {
        Self {
            path,
            entry_name,
            file_size,
            inner: None,
            finished: false,
            ctx,
            processed_atomic,
            total_bytes: total_bytes.max(1),
        }
    }
}

impl Read for LazyProgressFileReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.finished {
            return Ok(0);
        }
        self.ctx
            .check_point()
            .map_err(|e| io::Error::new(io::ErrorKind::Interrupted, e.to_string()))?;

        if self.inner.is_none() {
            let f = perf::open_sequential_read(&self.path)?;
            self.inner = Some(if self.file_size > 16 * 1024 {
                InnerLazyFile::Buffered(BufReader::with_capacity(
                    (self.file_size as usize).clamp(16 * 1024, 128 * 1024),
                    f,
                ))
            } else {
                InnerLazyFile::Unbuffered(f)
            });
        }

        let n = self.inner.as_mut().expect("opened").read(buf)?;
        if n == 0 {
            self.finished = true;
            self.inner = None;
        } else {
            let done = self
                .processed_atomic
                .fetch_add(n as u64, Ordering::Relaxed)
                .saturating_add(n as u64);
            self.ctx
                .report_progress(done, self.total_bytes, Some(&self.entry_name));
        }
        Ok(n)
    }
}

impl ArchiveFormat for SevenzEngine {
    fn kind(&self) -> ArchiveFormatKind {
        ArchiveFormatKind::SevenZ
    }

    fn list(
        &self,
        archive_path: &Path,
        limits: &SecurityLimits,
        password: Option<&SecretString>,
    ) -> Result<Vec<ArchiveEntryInfo>, ArchiveError> {
        let reader_stream = MultiVolumeReader::open(archive_path)?;
        let total_len = reader_stream.total_len();
        let pw = to_sevenz_password(password);
        let reader = SevenZReader::new(reader_stream, pw).map_err(map_sevenz_err)?;

        let mut guard = BombGuard::new(limits.clone(), total_len);
        let arch = reader.archive();
        let has_aes = password.is_some()
            || arch.blocks.iter().any(|block| {
                block
                    .coders
                    .iter()
                    .any(|c| c.encoder_method_id() == SevenZMethod::ID_AES256_SHA256)
            });

        let mut entries = Vec::with_capacity(arch.files.len());
        for entry in &arch.files {
            if entry.is_anti_item {
                continue;
            }
            guard.record_entry()?;
            let clean = sanitize_entry_path(&entry.name)?;
            let path_str = path_to_forward_slash(&clean);
            let name = clean
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| path_str.clone());

            let size = entry.size;
            let csize = entry.compressed_size;
            guard.record_bytes(size)?;
            let ratio_percent = if size > 0 && csize > 0 {
                ((1.0 - (csize as f64 / size as f64)) * 100.0).clamp(0.0, 99.9)
            } else {
                0.0
            };

            let mtime = if entry.has_last_modified_date {
                let raw: u64 = entry.last_modified_date.into();
                let secs = (raw / 10_000_000) as i64 - 11_644_473_600;
                Some(secs)
            } else {
                None
            };

            entries.push(ArchiveEntryInfo {
                path: path_str,
                name,
                is_dir: entry.is_directory,
                size,
                compressed_size: csize,
                ratio_percent: (ratio_percent * 10.0).round() / 10.0,
                modified_timestamp: mtime,
                crc32: if entry.has_crc {
                    Some(entry.crc as u32)
                } else {
                    None
                },
                encrypted: has_aes,
                method: "LZMA2".to_string(),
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
        let mut writer = SevenZWriter::new(std::io::BufWriter::with_capacity(2 * 1024 * 1024, file))
            .map_err(|e| ArchiveError::Internal(e.to_string()))?;

        let pw_secret = opts
            .password
            .as_ref()
            .filter(|s| !s.is_empty())
            .map(|s| SecretString::new(s.clone()));
        let workers = perf::resolve_worker_threads(opts.threads);
        configure_writer(
            &mut writer,
            opts.level,
            opts.dictionary_size_mb,
            pw_secret.as_ref(),
            opts.encrypt_filenames,
        );

        let mut entries_written = 0usize;
        let processed_atomic = AtomicU64::new(0);

        // 1. Write directory entries & zero-byte empty files first (no compressor buffers needed)
        let mut non_empty_indices = Vec::with_capacity(items.len());
        for (idx, item) in items.iter().enumerate() {
            if (idx & 0xFF) == 0 {
                ctx.check_point()?;
            }
            if item.is_dir {
                let entry_name = path_to_forward_slash(&item.rel_path);
                let mut sz_entry = SevenZArchiveEntry::from_path(&item.abs_path, entry_name);
                sz_entry.is_directory = true;
                sz_entry.has_stream = false;
                writer
                    .push_archive_entry::<File>(sz_entry, None)
                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                entries_written += 1;
            } else if item.size == 0 {
                let entry_name = path_to_forward_slash(&item.rel_path);
                let mut sz_entry = SevenZArchiveEntry::from_path(&item.abs_path, entry_name);
                sz_entry.has_stream = false;
                sz_entry.size = 0;
                writer
                    .push_archive_entry::<File>(sz_entry, None)
                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                entries_written += 1;
            } else {
                non_empty_indices.push(idx);
            }
        }

        // 2. Partition non-empty files:
        //    - Precompressed assets >= 4 KiB store directly (COPY) without burning LZMA2 CPU
        //    - Files > 4 MiB stream directly on main writer via MT LZMA2 (zero huge Vec<u8> allocation)
        //    - Files <= 4 MiB pack into bounded parallel blocks (up to 4 MiB / 512 files when solid)
        const STREAM_DIRECT_THRESHOLD: u64 = 4 * 1024 * 1024;
        const SOLID_BLOCK_MAX_BYTES: u64 = 4 * 1024 * 1024;
        const SOLID_BLOCK_MAX_FILES: usize = 512;

        let mut store_indices = Vec::new();
        let mut huge_indices = Vec::new();
        let mut small_medium_indices = Vec::new();
        for idx in non_empty_indices {
            let item = &items[idx];
            if opts.level == 0
                || matches!(opts.method, CompressionMethod::Store)
                || (item.size >= 4096 && perf::is_precompressed_extension(&item.abs_path))
            {
                store_indices.push(idx);
            } else if item.size > STREAM_DIRECT_THRESHOLD {
                huge_indices.push(idx);
            } else {
                small_medium_indices.push(idx);
            }
        }

        let mut blocks: Vec<(Vec<usize>, u64)> = Vec::new();
        if opts.solid_archive {
            let mut large_blocks = Vec::new();
            let mut small_pool = Vec::new();
            for idx in small_medium_indices {
                if items[idx].size > SOLID_BLOCK_MAX_BYTES {
                    large_blocks.push((vec![idx], items[idx].size));
                } else {
                    small_pool.push(idx);
                }
            }
            large_blocks.sort_unstable_by_key(|a| std::cmp::Reverse(a.1));
            blocks.extend(large_blocks);

            let mut cur_batch = Vec::with_capacity(SOLID_BLOCK_MAX_FILES);
            let mut cur_bytes = 0u64;
            for idx in small_pool {
                let sz = items[idx].size;
                if !cur_batch.is_empty()
                    && (cur_batch.len() >= SOLID_BLOCK_MAX_FILES
                        || cur_bytes.saturating_add(sz) > SOLID_BLOCK_MAX_BYTES)
                {
                    blocks.push((
                        std::mem::take(&mut cur_batch),
                        std::mem::replace(&mut cur_bytes, 0),
                    ));
                }
                cur_batch.push(idx);
                cur_bytes = cur_bytes.saturating_add(sz);
            }
            if !cur_batch.is_empty() {
                blocks.push((cur_batch, cur_bytes));
            }
        } else {
            small_medium_indices.sort_unstable_by(|&a, &b| items[b].size.cmp(&items[a].size));
            blocks.reserve(small_medium_indices.len());
            for idx in small_medium_indices {
                blocks.push((vec![idx], items[idx].size));
            }
        }

        if !blocks.is_empty() {
            if workers > 1 && blocks.len() >= 2 {
                let next_block = AtomicUsize::new(0);
                let abort_flag = AtomicBool::new(false);
                let (res_tx, res_rx) =
                    crossbeam_channel::bounded::<Result<PreparedBlock, ArchiveError>>(workers * 2);

                let merge_res: Result<(), ArchiveError> = std::thread::scope(|scope| {
                    for _ in 0..workers {
                        let tx = res_tx.clone();
                        let items_ref = &items;
                        let blocks_ref = &blocks;
                        let next_ref = &next_block;
                        let abort_ref = &abort_flag;
                        let proc_ref = &processed_atomic;
                        let pw_ref = pw_secret.as_ref();
                        scope.spawn(move || {
                            perf::set_background_worker_priority();
                            loop {
                                if abort_ref.load(Ordering::Acquire) || ctx.is_cancelled() {
                                    break;
                                }
                                let pos = next_ref.fetch_add(1, Ordering::AcqRel);
                                let Some((batch, batch_bytes)) = blocks_ref.get(pos) else {
                                    break;
                                };

                                let work_res = (|| -> Result<PreparedBlock, ArchiveError> {
                                    ctx.check_point()?;
                                    let mut sz_entries = Vec::with_capacity(batch.len());
                                    let mut readers = Vec::with_capacity(batch.len());
                                    for &item_idx in batch {
                                        let item = &items_ref[item_idx];
                                        let entry_name = path_to_forward_slash(&item.rel_path);
                                        let sz_entry = SevenZArchiveEntry::from_path(
                                            &item.abs_path,
                                            entry_name.clone(),
                                        );
                                        let reader = LazyProgressFileReader::new(
                                            item.abs_path.clone(),
                                            entry_name,
                                            item.size,
                                            ctx,
                                            proc_ref,
                                            total_bytes,
                                        );
                                        sz_entries.push(sz_entry);
                                        readers.push(SourceReader::new(reader));
                                    }

                                    let methods = Arc::new(build_content_methods(
                                        opts.method,
                                        opts.level,
                                        opts.dictionary_size_mb,
                                        *batch_bytes,
                                        1,
                                        pw_ref,
                                    ));
                                    prepare_block(methods, sz_entries, readers)
                                        .map_err(|e| ArchiveError::Internal(e.to_string()))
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

                    while let Ok(res) = res_rx.recv() {
                        ctx.check_point()?;
                        let block = match res {
                            Ok(b) => b,
                            Err(e) => {
                                abort_flag.store(true, Ordering::Release);
                                return Err(e);
                            }
                        };
                        let count = block.len();
                        writer
                            .push_prepared_block(block)
                            .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                        entries_written += count;
                    }
                    Ok(())
                });
                merge_res?;
            } else {
                for (batch, batch_bytes) in &blocks {
                    ctx.check_point()?;
                    let mut sz_entries = Vec::with_capacity(batch.len());
                    let mut readers = Vec::with_capacity(batch.len());
                    for &item_idx in batch {
                        let item = &items[item_idx];
                        let entry_name = path_to_forward_slash(&item.rel_path);
                        let sz_entry =
                            SevenZArchiveEntry::from_path(&item.abs_path, entry_name.clone());
                        let reader = LazyProgressFileReader::new(
                            item.abs_path.clone(),
                            entry_name,
                            item.size,
                            ctx,
                            &processed_atomic,
                            total_bytes,
                        );
                        sz_entries.push(sz_entry);
                        readers.push(SourceReader::new(reader));
                    }
                    writer.set_content_methods(build_content_methods(
                        opts.method,
                        opts.level,
                        opts.dictionary_size_mb,
                        *batch_bytes,
                        workers as u32,
                        pw_secret.as_ref(),
                    ));
                    writer
                        .push_archive_entries(sz_entries, readers)
                        .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                    entries_written += batch.len();
                }
            }
        }

        // 3. Stream huge files (> 4 MiB) directly to disk using MT LZMA2 (or COPY if incompressible)
        for idx in huge_indices {
            ctx.check_point()?;
            let item = &items[idx];
            let entry_name = path_to_forward_slash(&item.rel_path);
            let sz_entry = SevenZArchiveEntry::from_path(&item.abs_path, entry_name.clone());
            let effective_method = if perf::should_store_incompressible(&item.abs_path, item.size) {
                CompressionMethod::Store
            } else {
                opts.method
            };
            writer.set_content_methods(build_content_methods(
                effective_method,
                opts.level,
                opts.dictionary_size_mb,
                item.size,
                workers as u32,
                pw_secret.as_ref(),
            ));
            let reader = LazyProgressFileReader::new(
                item.abs_path.clone(),
                entry_name,
                item.size,
                ctx,
                &processed_atomic,
                total_bytes,
            );
            writer
                .push_archive_entry(sz_entry, Some(reader))
                .map_err(|e| ArchiveError::Internal(e.to_string()))?;
            entries_written += 1;
        }

        // 4. Stream precompressed / Store assets directly without LZMA2 CPU overhead
        if !store_indices.is_empty() {
            writer.set_content_methods(build_content_methods(
                CompressionMethod::Store,
                0,
                0,
                0,
                1,
                pw_secret.as_ref(),
            ));
            for idx in store_indices {
                ctx.check_point()?;
                let item = &items[idx];
                let entry_name = path_to_forward_slash(&item.rel_path);
                let sz_entry = SevenZArchiveEntry::from_path(&item.abs_path, entry_name.clone());
                let reader = LazyProgressFileReader::new(
                    item.abs_path.clone(),
                    entry_name,
                    item.size,
                    ctx,
                    &processed_atomic,
                    total_bytes,
                );
                writer
                    .push_archive_entry(sz_entry, Some(reader))
                    .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                entries_written += 1;
            }
        }

        // Restore writer content_methods for header encryption check before finish()
        configure_writer(
            &mut writer,
            opts.level,
            opts.dictionary_size_mb,
            pw_secret.as_ref(),
            opts.encrypt_filenames,
        );

        writer
            .finish()
            .map_err(|e| ArchiveError::Internal(e.to_string()))?;

        let committed = atomic.commit()?;
        let final_path = if opts.split_volume_bytes > 0 {
            let parts = split_file_into_volumes(&committed, opts.split_volume_bytes)?;
            parts.into_iter().next().unwrap_or(committed)
        } else {
            committed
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

        let zone_id = if opts.preserve_zone_id {
            read_archive_zone_id(archive_path)
        } else {
            None
        };
        let delete_targets = if opts.progressive_delete_archive && opts.selected_entries.is_none() {
            Some(collect_archive_delete_targets(archive_path))
        } else {
            None
        };
        let is_single_7z = is_single_regular_file(archive_path);
        let reader_stream = MultiVolumeReader::open(archive_path)?;
        let total_len = reader_stream.total_len();
        let pw_secret = opts
            .password
            .as_ref()
            .filter(|s| !s.is_empty())
            .map(|s| SecretString::new(s.clone()));
        let pw = to_sevenz_password(pw_secret.as_ref());

        let mut reader = SevenZReader::new(reader_stream, pw.clone()).map_err(map_sevenz_err)?;
        let raw_paths: Vec<String> = reader
            .archive()
            .files
            .iter()
            .filter(|f| !f.is_anti_item)
            .map(|f| f.name.clone())
            .collect();
        // [OPTIMASI-NANAZIP] Smart Extraction (-sps) & Eliminate Duplicate Root Folder
        let (dest_root_owned, strip_root) = resolve_smart_extract_root(
            archive_path,
            base_dest,
            &raw_paths,
            opts.smart_extract,
            opts.eliminate_dup_root,
        );
        let mut dest_is_fresh_empty = fs::symlink_metadata(&dest_root_owned).is_err()
            || fs::read_dir(&dest_root_owned)
                .ok()
                .is_some_and(|mut it| it.next().is_none());
        fs::create_dir_all(&dest_root_owned)?;
        let dest_root = dest_root_owned.as_path();

        let total_declared: u64 = reader
            .archive()
            .files
            .iter()
            .map(|f| f.size)
            .fold(0u64, u64::saturating_add);

        let logical_cpus = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .max(1);
        let file_count = reader.archive().files.len().max(1);
        let avg_entry_bytes = total_declared / (file_count as u64);
        let small_file_tree_io_bound = file_count >= 128 && avg_entry_bytes < 64 * 1024;
        let worker_budget = if small_file_tree_io_bound {
            perf::resolve_small_file_extract_workers(logical_cpus)
        } else {
            perf::resolve_worker_threads(0)
        };

        let selected = opts.selected_entries.clone();
        let conflict_policy = opts.conflict_policy;
        let preserve_ts = opts.preserve_timestamps;

        // Pre-validate all entry paths and pre-create all destination directories once with cache
        let mut verified_dirs = HashSet::<PathBuf>::with_capacity((file_count / 8).max(64));
        let mut dirs_to_create = BTreeSet::<PathBuf>::new();
        let mut seen_targets = HashSet::<PathBuf>::with_capacity(file_count);
        let mut has_duplicate_paths = false;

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

        for entry in &reader.archive().files {
            if entry.is_anti_item {
                continue;
            }
            let clean_rel = sanitize_entry_path(&entry.name)?;
            let rel_str = path_to_forward_slash(&clean_rel);
            if !matches_selected(&selected, &rel_str) {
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
                resolve_safe_destination_cached(dest_root, &adjusted_rel, &mut verified_dirs)?;
            if entry.is_directory {
                dirs_to_create.insert(safe_target);
            } else {
                if let Some(parent) = safe_target.parent() {
                    if !parent.as_os_str().is_empty() {
                        dirs_to_create.insert(parent.to_path_buf());
                    }
                }
                if !seen_targets.insert(safe_target) {
                    has_duplicate_paths = true;
                }
            }
        }

        let mut dir_cache = DirCache::default();
        let _ = dir_cache.ensure_dir(dest_root);
        for dir in &dirs_to_create {
            dir_cache.ensure_dir(dir)?;
        }

        let resolve_entry_target = |entry_name: &str,
                                    v_dirs: &mut HashSet<PathBuf>|
         -> Result<Option<(PathBuf, String)>, ArchiveError> {
            let clean_rel = sanitize_entry_path(entry_name)?;
            let rel_str = path_to_forward_slash(&clean_rel);
            if !matches_selected(&selected, &rel_str) {
                return Ok(None);
            }
            let adjusted_rel = if let Some(ref prefix) = strip_root {
                if let Some(stripped) = rel_str.strip_prefix(prefix) {
                    if stripped.is_empty() {
                        return Ok(None);
                    }
                    sanitize_entry_path(stripped)?
                } else {
                    clean_rel
                }
            } else {
                clean_rel
            };
            let safe_target = resolve_safe_destination_cached(dest_root, &adjusted_rel, v_dirs)?;
            Ok(Some((safe_target, rel_str)))
        };

        // Fast Parallel Path for multi-block 7z archives (including bounded solid blocks)
        if reader.archive().blocks.len() > 1
            && worker_budget > 1
            && !has_duplicate_paths
        {
            let archive_ref = reader.archive();
            let guard = AtomicBombGuard::new(opts.limits.clone(), total_len);
            let processed_atomic = AtomicU64::new(0);
            let extracted_atomic = AtomicUsize::new(0);

            // Handle directory & zero-byte entries outside compression blocks first
            for (idx, entry) in archive_ref.files.iter().enumerate() {
                if entry.is_anti_item || archive_ref.stream_map.file_block_index[idx].is_some() {
                    continue;
                }
                ctx.check_point()?;
                guard.record_entry()?;
                let Some((safe_target, _rel_str)) =
                    resolve_entry_target(&entry.name, &mut verified_dirs)?
                else {
                    continue;
                };
                if entry.is_directory {
                    dir_cache.ensure_dir(&safe_target)?;
                    extracted_atomic.fetch_add(1, Ordering::Relaxed);
                } else {
                    let final_target = if dest_is_fresh_empty {
                        safe_target
                    } else {
                        let Some(resolved) =
                            resolve_conflict_path(&safe_target, conflict_policy)?
                        else {
                            continue;
                        };
                        resolved
                    };
                    let mtime = if preserve_ts && entry.has_last_modified_date {
                        let raw: u64 = entry.last_modified_date.into();
                        Some((raw / 10_000_000) as i64 - 11_644_473_600)
                    } else {
                        None
                    };
                    let (fast_out, out_file) =
                        FastExtractFile::create_in_verified_dir(&final_target, 0)?;
                    let committed = fast_out.commit_with_mtime(out_file, 0, mtime)?;
                    apply_zone_identifier(&committed, zone_id.as_deref());
                    extracted_atomic.fetch_add(1, Ordering::Relaxed);
                }
            }

            let num_blocks = archive_ref.blocks.len();
            // [HATCHZIP] Plan reverse tail block truncation for non-split multi-block 7z archives.
            const SEVENZ_SIG_HEADER_SIZE: u64 = 32;
            let mut block_order: Vec<usize> = (0..num_blocks).collect();
            let block_reclaim: Option<parking_lot::Mutex<(TailWatermarkTracker, ArchiveSpaceReclaimer)>> =
                if delete_targets.is_some() && is_single_7z {
                    let start_pos = SEVENZ_SIG_HEADER_SIZE.saturating_add(archive_ref.pack_pos());
                    let pack_sizes = archive_ref.pack_sizes();
                    let mut spans = Vec::with_capacity(num_blocks);
                    let mut valid = true;
                    let first_indices = archive_ref.stream_map.block_first_pack_stream_index();
                    let pack_offsets = archive_ref.stream_map.pack_stream_offsets();
                    for b_idx in 0..num_blocks {
                        let first = first_indices[b_idx];
                        let end_idx = first_indices
                            .get(b_idx + 1)
                            .copied()
                            .unwrap_or(pack_sizes.len());
                        if end_idx <= first
                            || end_idx > pack_sizes.len()
                            || end_idx > pack_offsets.len()
                        {
                            valid = false;
                            break;
                        }
                        let mut min_start = u64::MAX;
                        let mut max_end = 0u64;
                        for i in first..end_idx {
                            let off = pack_offsets[i];
                            let p_start = start_pos.saturating_add(off);
                            let p_end = p_start.saturating_add(pack_sizes[i]);
                            min_start = min_start.min(p_start);
                            max_end = max_end.max(p_end);
                        }
                        spans.push((b_idx, min_start, max_end));
                    }
                    if valid && !spans.is_empty() {
                        spans.sort_by_key(|&(_, s, _)| s);
                        let non_overlapping = spans.windows(2).all(|w| w[0].2 <= w[1].1);
                        if non_overlapping {
                            if let Some(reclaimer) = ArchiveSpaceReclaimer::try_open(archive_path) {
                                block_order = spans.iter().rev().map(|&(b, _, _)| b).collect();
                                let offsets: Vec<u64> = spans.iter().map(|&(_, s, _)| s).collect();
                                Some(parking_lot::Mutex::new((
                                    TailWatermarkTracker::new(offsets),
                                    reclaimer,
                                )))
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
            let mut slot_by_block = vec![0usize; num_blocks];
            for (pos, &b_idx) in block_order.iter().rev().enumerate() {
                slot_by_block[b_idx] = pos;
            }
            let block_order_ref = &block_order;
            let slot_by_block_ref = &slot_by_block;
            let block_reclaim_ref = &block_reclaim;

            let workers = worker_budget.min(num_blocks).max(1);
            let next_block = AtomicUsize::new(0);
            let abort_flag = AtomicBool::new(false);
            let first_err: parking_lot::Mutex<Option<ArchiveError>> = parking_lot::Mutex::new(None);
            let zone_ref = zone_id.as_deref();

            std::thread::scope(|scope| {
                for _ in 0..workers {
                    let next_ref = &next_block;
                    let abort_ref = &abort_flag;
                    let err_ref = &first_err;
                    let guard_ref = &guard;
                    let proc_ref = &processed_atomic;
                    let ext_ref = &extracted_atomic;
                    let pw_ref = &pw;
                    let fn_resolve = &resolve_entry_target;
                    scope.spawn(move || {
                        perf::set_background_worker_priority();
                        let mut local_mv = match MultiVolumeReader::open(archive_path) {
                            Ok(s) => s,
                            Err(e) => {
                                abort_ref.store(true, Ordering::Release);
                                let mut slot = err_ref.lock();
                                if slot.is_none() {
                                    *slot = Some(e);
                                }
                                return;
                            }
                        };
                        let mut local_v_dirs = HashSet::<PathBuf>::with_capacity(64);
                        let mut copy_buf = vec![0u8; 256 * 1024];

                        loop {
                            if abort_ref.load(Ordering::Acquire) || ctx.is_cancelled() {
                                break;
                            }
                            let order_idx = next_ref.fetch_add(1, Ordering::AcqRel);
                            let Some(&b_idx) = block_order_ref.get(order_idx) else {
                                break;
                            };

                            let mut inner_err: Option<ArchiveError> = None;
                            let decoder =
                                BlockDecoder::new(1, b_idx, archive_ref, pw_ref, &mut local_mv);
                            let dec_res = decoder.for_each_entries(&mut |entry, stream| {
                                if let Err(e) = ctx.check_point() {
                                    inner_err = Some(e);
                                    return Ok(false);
                                }
                                if let Err(e) = guard_ref.record_entry() {
                                    inner_err = Some(e);
                                    return Ok(false);
                                }
                                if entry.is_anti_item {
                                    return Ok(true);
                                }
                                let (safe_target, rel_str) =
                                    match fn_resolve(&entry.name, &mut local_v_dirs) {
                                        Ok(Some(pair)) => pair,
                                        Ok(None) => return Ok(true),
                                        Err(e) => {
                                            inner_err = Some(e);
                                            return Ok(false);
                                        }
                                    };
                                if entry.is_directory {
                                    if let Err(e) = fs::create_dir_all(&safe_target) {
                                        inner_err = Some(ArchiveError::Io(e));
                                        return Ok(false);
                                    }
                                    ext_ref.fetch_add(1, Ordering::Relaxed);
                                    return Ok(true);
                                }
                                let final_target = if dest_is_fresh_empty {
                                    safe_target
                                } else {
                                    match resolve_conflict_path(&safe_target, conflict_policy) {
                                        Ok(Some(p)) => p,
                                        Ok(None) => return Ok(true),
                                        Err(e) => {
                                            inner_err = Some(e);
                                            return Ok(false);
                                        }
                                    }
                                };
                                let mtime = if preserve_ts && entry.has_last_modified_date {
                                    let raw: u64 = entry.last_modified_date.into();
                                    Some((raw / 10_000_000) as i64 - 11_644_473_600)
                                } else {
                                    None
                                };
                                let (fast_out, mut out_file) =
                                    match FastExtractFile::create_in_verified_dir(
                                        &final_target,
                                        entry.size,
                                    ) {
                                        Ok(pair) => pair,
                                        Err(e) => {
                                            inner_err = Some(e);
                                            return Ok(false);
                                        }
                                    };
                                let mut r = stream;
                                let written = match stream_copy_no_crc_atomic(
                                    &mut r,
                                    &mut out_file,
                                    guard_ref,
                                    CopyProgress {
                                        ctx,
                                        total_bytes: total_declared,
                                        current_label: &rel_str,
                                    },
                                    proc_ref,
                                    &mut copy_buf,
                                ) {
                                    Ok(w) => w,
                                    Err(e) => {
                                        inner_err = Some(e);
                                        return Ok(false);
                                    }
                                };
                                match fast_out.commit_with_mtime(out_file, written, mtime) {
                                    Ok(committed) => {
                                        apply_zone_identifier(&committed, zone_ref);
                                        ext_ref.fetch_add(1, Ordering::Relaxed);
                                        Ok(true)
                                    }
                                    Err(e) => {
                                        inner_err = Some(e);
                                        Ok(false)
                                    }
                                }
                            });

                            if let Some(e) = inner_err.or_else(|| dec_res.err().map(map_sevenz_err))
                            {
                                abort_ref.store(true, Ordering::Release);
                                let mut slot = err_ref.lock();
                                if slot.is_none() {
                                    *slot = Some(e);
                                }
                                break;
                            }
                            if let Some(ref state_mtx) = block_reclaim_ref {
                                let mut guard_state = state_mtx.lock();
                                if let Some(new_len) =
                                    guard_state.0.mark_done(slot_by_block_ref[b_idx])
                                {
                                    guard_state.1.truncate_to(new_len);
                                }
                            }
                        }
                    });
                }
            });

            if let Some(err) = first_err.into_inner() {
                return Err(err);
            }
            drop(reader);
            if let Some(state_mtx) = block_reclaim {
                let (_, reclaimer) = state_mtx.into_inner();
                reclaimer.finish_delete();
            } else if let Some(targets) = delete_targets {
                try_delete_files_after_extract(&targets);
            }
            return Ok(ExtractResult {
                output_dir: dest_root_owned.to_string_lossy().into_owned(),
                entries_extracted: extracted_atomic.load(Ordering::Relaxed),
                bytes_written: processed_atomic.load(Ordering::Relaxed),
            });
        }

        // Sequential / Solid 7z extraction path using pre-created dir cache, MT decoder, and single-open mtime
        reader.set_thread_count(worker_budget as u32);
        let mut guard = BombGuard::new(opts.limits.clone(), total_len);
        let mut processed = 0u64;
        let mut extracted = 0usize;
        let mut inner_err: Option<ArchiveError> = None;
        let mut copy_buf = vec![0u8; 256 * 1024];

        let res = reader.for_each_entries_with_decision(|entry, stream| {
            if let Err(e) = ctx.check_point() {
                inner_err = Some(e);
                return Ok(EntryDecision::Stop);
            }
            if let Err(e) = guard.record_entry() {
                inner_err = Some(e);
                return Ok(EntryDecision::Stop);
            }
            if entry.is_anti_item {
                return Ok(EntryDecision::Continue);
            }

            let (safe_target, rel_str) = match resolve_entry_target(&entry.name, &mut verified_dirs)
            {
                Ok(Some(pair)) => pair,
                Ok(None) => return Ok(EntryDecision::Continue),
                Err(e) => {
                    inner_err = Some(e);
                    return Ok(EntryDecision::Stop);
                }
            };

            if entry.is_directory {
                if let Err(e) = dir_cache.ensure_dir(&safe_target) {
                    inner_err = Some(e);
                    return Ok(EntryDecision::Stop);
                }
                extracted += 1;
                return Ok(EntryDecision::Continue);
            }

            let final_target = if dest_is_fresh_empty && !has_duplicate_paths {
                safe_target
            } else {
                match resolve_conflict_path(&safe_target, conflict_policy) {
                    Ok(Some(p)) => p,
                    Ok(None) => return Ok(EntryDecision::Continue),
                    Err(e) => {
                        inner_err = Some(e);
                        return Ok(EntryDecision::Stop);
                    }
                }
            };

            let (fast_out, mut out_file) =
                match FastExtractFile::create_in_verified_dir(&final_target, entry.size) {
                    Ok(pair) => pair,
                    Err(e) => {
                        inner_err = Some(e);
                        return Ok(EntryDecision::Stop);
                    }
                };

            let mut reader_wrap = stream;
            let written = match stream_copy_guarded_with_buf(
                &mut reader_wrap,
                Some(&mut out_file),
                Some(&mut guard),
                CopyProgress {
                    ctx,
                    total_bytes: total_declared,
                    current_label: &rel_str,
                },
                &mut processed,
                &mut copy_buf,
            ) {
                Ok((w, _)) => w,
                Err(e) => {
                    inner_err = Some(e);
                    return Ok(EntryDecision::Stop);
                }
            };
            let mtime = if preserve_ts && entry.has_last_modified_date {
                let raw: u64 = entry.last_modified_date.into();
                Some((raw / 10_000_000) as i64 - 11_644_473_600)
            } else {
                None
            };

            match fast_out.commit_with_mtime(out_file, written, mtime) {
                Ok(committed) => {
                    apply_zone_identifier(&committed, zone_id.as_deref());
                    extracted += 1;
                    Ok(EntryDecision::Continue)
                }
                Err(e) => {
                    inner_err = Some(e);
                    Ok(EntryDecision::Stop)
                }
            }
        });

        if let Some(err) = inner_err {
            return Err(err);
        }
        res.map_err(map_sevenz_err)?;
        drop(reader);
        if let Some(targets) = delete_targets {
            try_delete_files_after_extract(&targets);
        }

        Ok(ExtractResult {
            output_dir: dest_root_owned.to_string_lossy().into_owned(),
            entries_extracted: extracted,
            bytes_written: processed,
        })
    }

    fn test_integrity(
        &self,
        archive_path: &Path,
        limits: &SecurityLimits,
        ctx: &JobContext,
        password: Option<&SecretString>,
    ) -> Result<TestResult, ArchiveError> {
        let reader_stream = MultiVolumeReader::open(archive_path)?;
        let total_len = reader_stream.total_len();
        let pw = to_sevenz_password(password);
        let mut reader = SevenZReader::new(reader_stream, pw).map_err(map_sevenz_err)?;

        let total_declared: u64 = reader
            .archive()
            .files
            .iter()
            .map(|f| f.size)
            .fold(0u64, u64::saturating_add);

        let mut guard = BombGuard::new(limits.clone(), total_len);
        let mut processed = 0u64;
        let mut tested = 0usize;
        let mut inner_err: Option<ArchiveError> = None;
        let mut copy_buf = vec![0u8; 256 * 1024];

        let res = reader.for_each_entries_with_decision(|entry, stream| {
            if let Err(e) = ctx.check_point() {
                inner_err = Some(e);
                return Ok(EntryDecision::Stop);
            }
            if let Err(e) = guard.record_entry() {
                inner_err = Some(e);
                return Ok(EntryDecision::Stop);
            }
            if let Err(e) = sanitize_entry_path(&entry.name) {
                inner_err = Some(e);
                return Ok(EntryDecision::Stop);
            }
            if !entry.is_directory {
                let mut r = stream;
                if let Err(e) = stream_copy_guarded_with_buf(
                    &mut r,
                    Option::<&mut std::io::Sink>::None,
                    Some(&mut guard),
                    CopyProgress {
                        ctx,
                        total_bytes: total_declared,
                        current_label: &entry.name,
                    },
                    &mut processed,
                    &mut copy_buf,
                ) {
                    inner_err = Some(e);
                    return Ok(EntryDecision::Stop);
                }
            }
            tested += 1;
            Ok(EntryDecision::Continue)
        });

        if let Some(err) = inner_err {
            return Err(err);
        }
        res.map_err(map_sevenz_err)?;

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
        let reader_stream = MultiVolumeReader::open(archive_path)?;
        let total_len = reader_stream.total_len();
        let pw = to_sevenz_password(password);
        let mut reader = SevenZReader::new(reader_stream, pw).map_err(map_sevenz_err)?;

        let lower = target_clean.to_lowercase();
        let is_img = is_image_extension(&lower);
        let cap = if is_img { PREVIEW_IMAGE_LIMIT } else { PREVIEW_TEXT_LIMIT };

        let mut guard = BombGuard::new(limits.clone(), total_len);
        let mut result: Option<EntryPreview> = None;
        let mut inner_err: Option<ArchiveError> = None;

        let res = reader.for_each_entries_with_decision(|entry, stream| {
            if let Err(e) = guard.record_entry() {
                inner_err = Some(e);
                return Ok(EntryDecision::Stop);
            }
            let rel = match sanitize_entry_path(&entry.name) {
                Ok(p) => path_to_forward_slash(&p),
                Err(e) => {
                    inner_err = Some(e);
                    return Ok(EntryDecision::Stop);
                }
            };
            if rel != target_clean || entry.is_directory {
                return Ok(EntryDecision::Continue);
            }
            if is_img && entry.size > PREVIEW_IMAGE_LIMIT as u64 {
                result = Some(EntryPreview {
                    path: rel,
                    kind: PreviewKind::BinaryTooLarge,
                    mime_type: "application/octet-stream".into(),
                    text_content: None,
                    base64_data: None,
                    truncated: false,
                });
                return Ok(EntryDecision::Stop);
            }

            let mut buf = Vec::with_capacity((entry.size as usize).min(cap));
            let mut limited = stream.take((cap + 1) as u64);
            if let Err(e) = limited.read_to_end(&mut buf) {
                inner_err = Some(ArchiveError::Io(e));
                return Ok(EntryDecision::Stop);
            }
            let truncated = buf.len() > cap;
            if truncated {
                buf.truncate(cap);
            }
            if let Err(e) = guard.record_bytes(buf.len() as u64) {
                inner_err = Some(e);
                return Ok(EntryDecision::Stop);
            }
            result = Some(build_entry_preview(&rel, &buf, truncated));
            Ok(EntryDecision::Stop)
        });

        if let Some(err) = inner_err {
            return Err(err);
        }
        res.map_err(map_sevenz_err)?;

        result.ok_or_else(|| ArchiveError::InvalidPath(format!("Entry not found: {entry_path}")))
    }

    fn add_entries(
        &self,
        archive_path: &Path,
        sources: &[String],
        password: Option<&SecretString>,
    ) -> Result<(), ArchiveError> {
        if is_split_volume_path(archive_path) {
            return Err(ArchiveError::UnsupportedFormat(
                "Editing split multi-volume archives is not supported".into(),
            ));
        }
        rewrite_sevenz_archive(archive_path, password, |writer, reader| {
            let (items, _) = collect_source_files_with_progress(sources, &[], &[], false, None)?;
            let incoming_names: std::collections::HashSet<String> = items
                .iter()
                .map(|i| path_to_forward_slash(&i.rel_path))
                .collect();

            reader
                .for_each_entries(|entry, stream| {
                    let clean = path_to_forward_slash(
                        &sanitize_entry_path(&entry.name)
                            .map_err(|e| SevenZError::Other(e.to_string().into()))?,
                    );
                    if incoming_names.contains(&clean) {
                        return Ok(true);
                    }
                    let mut cloned = entry.clone();
                    cloned.name = clean;
                    if cloned.is_directory {
                        writer.push_archive_entry::<File>(cloned, None)?;
                    } else {
                        writer.push_archive_entry(cloned, Some(stream))?;
                    }
                    Ok(true)
                })
                .map_err(map_sevenz_err)?;

            for item in &items {
                let entry_name = path_to_forward_slash(&item.rel_path);
                let mut sz_entry = SevenZArchiveEntry::from_path(&item.abs_path, entry_name);
                if item.is_dir {
                    sz_entry.is_directory = true;
                    sz_entry.has_stream = false;
                    writer
                        .push_archive_entry::<File>(sz_entry, None)
                        .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                } else {
                    let f = BufReader::new(File::open(&item.abs_path)?);
                    writer
                        .push_archive_entry(sz_entry, Some(f))
                        .map_err(|e| ArchiveError::Internal(e.to_string()))?;
                }
            }
            Ok(())
        })
    }

    fn rename_entry(
        &self,
        archive_path: &Path,
        old_path: &str,
        new_path: &str,
        password: Option<&SecretString>,
    ) -> Result<(), ArchiveError> {
        if is_split_volume_path(archive_path) {
            return Err(ArchiveError::UnsupportedFormat(
                "Editing split multi-volume archives is not supported".into(),
            ));
        }
        let old_clean = path_to_forward_slash(&sanitize_entry_path(old_path)?);
        let new_clean = path_to_forward_slash(&sanitize_entry_path(new_path)?);
        let mut found = false;

        rewrite_sevenz_archive(archive_path, password, |writer, reader| {
            reader
                .for_each_entries(|entry, stream| {
                    let cur = path_to_forward_slash(
                        &sanitize_entry_path(&entry.name)
                            .map_err(|e| SevenZError::Other(e.to_string().into()))?,
                    );
                    let mut updated = entry.clone();
                    if cur == old_clean {
                        found = true;
                        updated.name = new_clean.clone();
                    } else if cur.starts_with(&format!("{old_clean}/")) {
                        found = true;
                        updated.name = format!("{new_clean}{}", &cur[old_clean.len()..]);
                    } else {
                        updated.name = cur;
                    }
                    if updated.is_directory {
                        writer.push_archive_entry::<File>(updated, None)?;
                    } else {
                        writer.push_archive_entry(updated, Some(stream))?;
                    }
                    Ok(true)
                })
                .map_err(map_sevenz_err)?;
            if !found {
                return Err(ArchiveError::InvalidPath(format!(
                    "Entry not found: {old_clean}"
                )));
            }
            Ok(())
        })
    }

    fn delete_entries(
        &self,
        archive_path: &Path,
        entry_paths: &[String],
        password: Option<&SecretString>,
    ) -> Result<(), ArchiveError> {
        if is_split_volume_path(archive_path) {
            return Err(ArchiveError::UnsupportedFormat(
                "Editing split multi-volume archives is not supported".into(),
            ));
        }
        let mut targets = Vec::with_capacity(entry_paths.len());
        for p in entry_paths {
            targets.push(path_to_forward_slash(&sanitize_entry_path(p)?));
        }

        rewrite_sevenz_archive(archive_path, password, |writer, reader| {
            reader
                .for_each_entries(|entry, stream| {
                    let cur = path_to_forward_slash(
                        &sanitize_entry_path(&entry.name)
                            .map_err(|e| SevenZError::Other(e.to_string().into()))?,
                    );
                    let drop_it = targets
                        .iter()
                        .any(|t| cur == *t || cur.starts_with(&format!("{t}/")));
                    if drop_it {
                        return Ok(true);
                    }
                    let mut kept = entry.clone();
                    kept.name = cur;
                    if kept.is_directory {
                        writer.push_archive_entry::<File>(kept, None)?;
                    } else {
                        writer.push_archive_entry(kept, Some(stream))?;
                    }
                    Ok(true)
                })
                .map_err(map_sevenz_err)?;
            Ok(())
        })
    }
}

fn rewrite_sevenz_archive<F>(
    archive_path: &Path,
    password: Option<&SecretString>,
    op: F,
) -> Result<(), ArchiveError>
where
    F: FnOnce(
        &mut SevenZWriter<std::io::BufWriter<File>>,
        &mut SevenZReader<MultiVolumeReader>,
    ) -> Result<(), ArchiveError>,
{
    let reader_stream = MultiVolumeReader::open(archive_path)?;
    let pw = to_sevenz_password(password);
    let mut reader = SevenZReader::new(reader_stream, pw).map_err(map_sevenz_err)?;

    let (atomic, out_file) = AtomicOutputFile::create(archive_path)?;
    let mut writer = SevenZWriter::new(std::io::BufWriter::new(out_file))
        .map_err(|e| ArchiveError::Internal(e.to_string()))?;
    configure_writer(&mut writer, 5, 0, password, password.is_some());

    op(&mut writer, &mut reader)?;
    writer
        .finish()
        .map_err(|e| ArchiveError::Internal(e.to_string()))?;
    drop(reader);
    atomic.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{CompressionMethod, ConflictPolicy};
    use crate::jobs::JobKind;
    use std::sync::Arc;
    use tempfile::TempDir;

    fn noop_ctx(kind: JobKind) -> JobContext {
        JobContext::standalone("t", kind, "test", Arc::new(|_| {}))
    }

    #[test]
    fn sevenz_encrypted_filename_split_roundtrip_and_edit() {
        let tmp = TempDir::new().unwrap();
        let src = tmp.path().join("project");
        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("secret.json"), br#"{"key":"value"}"#).unwrap();
        fs::write(src.join("readme.txt"), vec![b'A'; 4096]).unwrap();

        let archive = tmp.path().join("vault.7z");
        let pw = SecretString::new("TopSecret#99".into());

        SevenzEngine
            .create(
                &CreateArchiveOptions {
                    sources: vec![src.to_string_lossy().into_owned()],
                    output_path: archive.to_string_lossy().into_owned(),
                    format: ArchiveFormatKind::SevenZ,
                    level: 5,
                    method: CompressionMethod::Lzma,
                    threads: 0,
                    include_patterns: vec![],
                    exclude_patterns: vec![],
                    ignore_hidden: false,
                    delete_source_after: false,
                    password: Some(pw.expose().to_string()),
                    encrypt_filenames: true,
                    solid_archive: true,
                    dictionary_size_mb: 4,
                    split_volume_bytes: 0,
                },
                &noop_ctx(JobKind::Create),
            )
            .expect("create encrypted 7z");

        // Wrong password fails
        let wrong_pw = SecretString::new("Wrong".into());
        assert!(matches!(
            SevenzEngine.list(&archive, &SecurityLimits::default(), Some(&wrong_pw)),
            Err(ArchiveError::WrongPassword)
        ));

        // Correct password lists & previews
        let entries = SevenzEngine
            .list(&archive, &SecurityLimits::default(), Some(&pw))
            .expect("list 7z");
        assert!(entries.iter().any(|e| e.path == "project/secret.json"));
        let prev = SevenzEngine
            .preview_entry(&archive, "project/secret.json", &SecurityLimits::default(), Some(&pw))
            .expect("preview 7z");
        assert_eq!(prev.kind, PreviewKind::Json);

        // Atomic rename & delete inside 7z
        SevenzEngine
            .rename_entry(&archive, "project/readme.txt", "project/renamed.txt", Some(&pw))
            .expect("rename 7z");
        SevenzEngine
            .delete_entries(&archive, &["project/secret.json".into()], Some(&pw))
            .expect("delete 7z");

        let out = tmp.path().join("ext");
        SevenzEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive.to_string_lossy().into_owned(),
                    output_dir: out.to_string_lossy().into_owned(),
                    selected_entries: None,
                    conflict_policy: ConflictPolicy::Overwrite,
                    preserve_timestamps: true,
                    limits: SecurityLimits::default(),
                    password: Some(pw.expose().to_string()),
                    ..ExtractArchiveOptions::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("extract 7z");
        assert!(out.join("project/renamed.txt").exists());
        assert!(!out.join("project/secret.json").exists());
    }

    #[test]
    fn sevenz_split_volume_create_and_extract() {
        let tmp = TempDir::new().unwrap();
        let src = tmp.path().join("data.txt");
        let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
        let payload: Vec<u8> = (0..24000)
            .map(|_| {
                state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                (state >> 32) as u8
            })
            .collect();
        fs::write(&src, &payload).unwrap();

        let archive = tmp.path().join("multi.7z");
        let res = SevenzEngine
            .create(
                &CreateArchiveOptions {
                    sources: vec![src.to_string_lossy().into_owned()],
                    output_path: archive.to_string_lossy().into_owned(),
                    format: ArchiveFormatKind::SevenZ,
                    level: 0,
                    method: CompressionMethod::Store,
                    threads: 0,
                    include_patterns: vec![],
                    exclude_patterns: vec![],
                    ignore_hidden: false,
                    delete_source_after: false,
                    password: None,
                    encrypt_filenames: false,
                    solid_archive: true,
                    dictionary_size_mb: 0,
                    split_volume_bytes: 4096,
                },
                &noop_ctx(JobKind::Create),
            )
            .expect("create split 7z");

        assert!(res.output_path.ends_with(".001"));
        assert!(tmp.path().join("multi.7z.002").exists());

        let first_part = Path::new(&res.output_path);
        let listed = SevenzEngine
            .list(first_part, &SecurityLimits::default(), None)
            .expect("list split 7z");
        assert_eq!(listed.len(), 1);

        let out = tmp.path().join("ext_split");
        SevenzEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: res.output_path,
                    output_dir: out.to_string_lossy().into_owned(),
                    selected_entries: None,
                    conflict_policy: ConflictPolicy::Overwrite,
                    preserve_timestamps: true,
                    limits: SecurityLimits::default(),
                    password: None,
                    ..ExtractArchiveOptions::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("extract split 7z");
        assert_eq!(fs::read(out.join("data.txt")).unwrap(), payload);
    }

    #[test]
    fn extracts_real_wsa_arm64_7z_when_present() {
        let wsa_path = Path::new(
            r"C:\Users\Administrator\Downloads\Compressed\WSA_2407.40000.4.0_x64_Release-Nightly-with-magisk-30.6.30600.-stable-GApps-13.0.7z",
        );
        if !wsa_path.exists() {
            return;
        }
        let entries = SevenzEngine
            .list(wsa_path, &SecurityLimits::default(), None)
            .expect("list WSA 7z");
        assert!(entries.len() >= 300, "Expected >=300 entries, got {}", entries.len());

        // Verify all solid blocks (including Block 1 ARM64 0x0A) decode cleanly
        let mv = MultiVolumeReader::open(wsa_path).expect("open WSA 7z");
        let r = SevenZReader::new(mv, Password::empty()).expect("reader");
        let folder_count = r.archive().blocks.len();
        assert!(folder_count >= 2);
        let mut mv1 = MultiVolumeReader::open(wsa_path).expect("reopen WSA 7z");
        let empty_pw = Password::empty();
        let blk1 = sevenz_rust2::BlockDecoder::new(1, 1, r.archive(), &empty_pw, &mut mv1);
        blk1.for_each_entries(&mut |_entry, stream| {
            std::io::copy(stream, &mut std::io::sink())?;
            Ok(true)
        })
        .expect("decode ARM64 block 1");

        let tmp = TempDir::new().unwrap();
        let res = SevenzEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: wsa_path.to_string_lossy().into_owned(),
                    output_dir: tmp.path().to_string_lossy().into_owned(),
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
            .expect("extract WSA 7z");
        assert!(res.entries_extracted >= 300);
        assert!(tmp.path().join("WSA_2407.40000.4.0_x64/AppxManifest.xml").exists());
    }

    #[test]
    fn sevenz_progressive_delete_extracts_and_removes_archive() {
        let tmp = TempDir::new().unwrap();
        let src_dir = tmp.path().join("pack");
        fs::create_dir_all(&src_dir).unwrap();
        let payload = vec![0x42u8; 256 * 1024];
        fs::write(src_dir.join("a.bin"), &payload).unwrap();
        fs::write(src_dir.join("b.bin"), b"second file").unwrap();

        let archive = tmp.path().join("test_hatch.7z");
        SevenzEngine
            .create(
                &CreateArchiveOptions {
                    sources: vec![src_dir.to_string_lossy().into_owned()],
                    output_path: archive.to_string_lossy().into_owned(),
                    format: ArchiveFormatKind::SevenZ,
                    level: 1,
                    method: CompressionMethod::Lzma,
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
            .expect("create 7z");
        assert!(archive.exists());

        let out = tmp.path().join("out");
        SevenzEngine
            .extract(
                &ExtractArchiveOptions {
                    archive_path: archive.to_string_lossy().into_owned(),
                    output_dir: out.to_string_lossy().into_owned(),
                    conflict_policy: ConflictPolicy::Overwrite,
                    progressive_delete_archive: true,
                    ..ExtractArchiveOptions::default()
                },
                &noop_ctx(JobKind::Extract),
            )
            .expect("extract 7z with progressive delete");

        assert!(!archive.exists(), "7z must be removed after full extract");
        assert_eq!(fs::read(out.join("pack/a.bin")).unwrap(), payload);
        assert_eq!(fs::read(out.join("pack/b.bin")).unwrap(), b"second file");
    }
}
