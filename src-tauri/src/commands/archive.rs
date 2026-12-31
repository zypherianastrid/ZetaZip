use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use tauri::ipc::Channel;
use tauri::State;
use zeroize::Zeroizing;

use crate::commands::channel_sink;
use crate::engine::{
    engine_for_format, estimate_archive_size, ArchiveEntryInfo, ArchiveFormatKind,
    CreateArchiveOptions, EntryPreview, EstimateResult, ExtractArchiveOptions,
};
use crate::error::ArchiveError;
use crate::jobs::{JobKind, JobManager, JobProgressEvent, JobSnapshot};
use crate::security::{SecretString, SecurityLimits};

fn to_secret(password: Option<String>) -> Option<SecretString> {
    password
        .map(Zeroizing::new)
        .filter(|s| !s.is_empty())
        .map(|s| SecretString::new(s.to_string()))
}

#[derive(Default)]
pub struct BackendState {
    pub job_manager: JobManager,
}

#[tauri::command]
pub fn create_archive_job(
    state: State<'_, BackendState>,
    options: CreateArchiveOptions,
    on_event: Channel<JobProgressEvent>,
) -> Result<String, ArchiveError> {
    // [OPTIMASI-04] Validate non-empty sources & output_path before submitting background job
    if options.sources.is_empty() || options.output_path.trim().is_empty() {
        return Err(ArchiveError::InvalidPath(
            "Source files and output archive path are required".into(),
        ));
    }
    let title = Path::new(&options.output_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("archive")
        .to_string();

    let job_id = state.job_manager.submit(
        JobKind::Create,
        title,
        channel_sink(on_event),
        move |ctx| {
            let engine = engine_for_format(options.format);
            let res = engine.create(&options, ctx)?;
            Ok((res.input_bytes, res.input_bytes, Some(res.output_path)))
        },
    );

    Ok(job_id)
}

#[tauri::command]
pub fn extract_archive_job(
    state: State<'_, BackendState>,
    options: ExtractArchiveOptions,
    on_event: Channel<JobProgressEvent>,
) -> Result<String, ArchiveError> {
    // [OPTIMASI-11] Validate archive and destination paths up front before submitting job
    if options.archive_path.trim().is_empty() || options.output_dir.trim().is_empty() {
        return Err(ArchiveError::InvalidPath(
            "Archive path and output directory are required".into(),
        ));
    }
    let path = Path::new(&options.archive_path).to_path_buf();
    let format = ArchiveFormatKind::from_path(&path)?;
    let title = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("extract")
        .to_string();

    let job_id = state.job_manager.submit(
        JobKind::Extract,
        title,
        channel_sink(on_event),
        move |ctx| {
            let engine = engine_for_format(format);
            let res = engine.extract(&options, ctx)?;
            Ok((res.bytes_written, res.bytes_written, Some(res.output_dir)))
        },
    );

    Ok(job_id)
}

#[tauri::command]
pub fn test_archive_job(
    state: State<'_, BackendState>,
    archive_path: String,
    limits: Option<SecurityLimits>,
    password: Option<String>,
    on_event: Channel<JobProgressEvent>,
) -> Result<String, ArchiveError> {
    let path = Path::new(&archive_path).to_path_buf();
    let format = ArchiveFormatKind::from_path(&path)?;
    let title = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("test")
        .to_string();
    let effective_limits = limits.unwrap_or_default();
    let pw = to_secret(password);

    let job_id = state.job_manager.submit(
        JobKind::Test,
        title,
        channel_sink(on_event),
        move |ctx| {
            let engine = engine_for_format(format);
            let res = engine.test_integrity(&path, &effective_limits, ctx, pw.as_ref())?;
            Ok((res.total_uncompressed, res.total_uncompressed, Some(res.archive_path)))
        },
    );

    Ok(job_id)
}

#[tauri::command]
pub async fn list_archive(
    archive_path: String,
    limits: Option<SecurityLimits>,
    password: Option<String>,
) -> Result<Vec<ArchiveEntryInfo>, ArchiveError> {
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&archive_path);
        let format = ArchiveFormatKind::from_path(path)?;
        let engine = engine_for_format(format);
        let pw = to_secret(password);
        engine.list(path, &limits.unwrap_or_default(), pw.as_ref())
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn estimate_archive(
    sources: Vec<String>,
    format: ArchiveFormatKind,
    level: u32,
    include_patterns: Vec<String>,
    exclude_patterns: Vec<String>,
    ignore_hidden: bool,
) -> Result<EstimateResult, ArchiveError> {
    tokio::task::spawn_blocking(move || {
        estimate_archive_size(
            &sources,
            format,
            level,
            &include_patterns,
            &exclude_patterns,
            ignore_hidden,
        )
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

#[tauri::command]
pub fn pause_job(state: State<'_, BackendState>, job_id: String) -> Result<(), ArchiveError> {
    state.job_manager.pause_job(&job_id)
}

#[tauri::command]
pub fn resume_job(state: State<'_, BackendState>, job_id: String) -> Result<(), ArchiveError> {
    state.job_manager.resume_job(&job_id)
}

#[tauri::command]
pub fn cancel_job(state: State<'_, BackendState>, job_id: String) -> Result<(), ArchiveError> {
    state.job_manager.cancel_job(&job_id)
}

#[tauri::command]
pub fn list_jobs(state: State<'_, BackendState>) -> Vec<JobSnapshot> {
    state.job_manager.list_jobs()
}

#[tauri::command]
pub fn set_max_concurrency(state: State<'_, BackendState>, max_concurrency: usize) -> usize {
    state.job_manager.set_max_concurrency(max_concurrency);
    state.job_manager.max_concurrency()
}

#[tauri::command]
pub async fn preview_archive_entry(
    archive_path: String,
    entry_path: String,
    limits: Option<SecurityLimits>,
    password: Option<String>,
) -> Result<EntryPreview, ArchiveError> {
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&archive_path);
        let format = ArchiveFormatKind::from_path(path)?;
        let engine = engine_for_format(format);
        let pw = to_secret(password);
        engine.preview_entry(path, &entry_path, &limits.unwrap_or_default(), pw.as_ref())
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn add_archive_entries(
    archive_path: String,
    sources: Vec<String>,
    password: Option<String>,
) -> Result<(), ArchiveError> {
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&archive_path);
        let format = ArchiveFormatKind::from_path(path)?;
        let engine = engine_for_format(format);
        let pw = to_secret(password);
        engine.add_entries(path, &sources, pw.as_ref())
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn rename_archive_entry(
    archive_path: String,
    old_path: String,
    new_path: String,
    password: Option<String>,
) -> Result<(), ArchiveError> {
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&archive_path);
        let format = ArchiveFormatKind::from_path(path)?;
        let engine = engine_for_format(format);
        let pw = to_secret(password);
        engine.rename_entry(path, &old_path, &new_path, pw.as_ref())
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn delete_archive_entries(
    archive_path: String,
    entry_paths: Vec<String>,
    password: Option<String>,
) -> Result<(), ArchiveError> {
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&archive_path);
        let format = ArchiveFormatKind::from_path(path)?;
        let engine = engine_for_format(format);
        let pw = to_secret(password);
        engine.delete_entries(path, &entry_paths, pw.as_ref())
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// [OPTIMASI-NANAZIP] Reads archive comment (supported cleanly on ZIP archives) for Info/Properties modal.
#[tauri::command]
pub async fn get_archive_comment(archive_path: String) -> Result<Option<String>, ArchiveError> {
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&archive_path);
        let fmt = ArchiveFormatKind::from_path(path)?;
        if fmt != ArchiveFormatKind::Zip {
            return Ok(None);
        }
        let f = File::open(path)?;
        let arch = zip::ZipArchive::new(BufReader::new(f))
            .map_err(|e| ArchiveError::IntegrityFailed(e.to_string()))?;
        let comment = String::from_utf8_lossy(arch.comment()).trim().to_string();
        if comment.is_empty() {
            Ok(None)
        } else {
            Ok(Some(comment))
        }
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// [OPTIMASI-14] Sets or updates a ZIP archive comment atomically (Ctrl+Z parity).
#[tauri::command]
pub async fn set_archive_comment(
    archive_path: String,
    comment: String,
) -> Result<(), ArchiveError> {
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&archive_path);
        let fmt = ArchiveFormatKind::from_path(path)?;
        if fmt != ArchiveFormatKind::Zip {
            return Err(ArchiveError::UnsupportedFormat(
                "Archive comments are only supported for ZIP archives".into(),
            ));
        }
        crate::engine::zip_engine::ZipEngine::set_zip_comment(path, &comment)
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// Encrypts or updates the AES-256 password of an existing ZIP or 7z archive atomically.
#[tauri::command]
pub async fn encrypt_archive_with_password(
    archive_path: String,
    new_password: String,
    current_password: Option<String>,
) -> Result<(), ArchiveError> {
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&archive_path);
        let fmt = ArchiveFormatKind::from_path(path)?;
        let Some(new_pw) = to_secret(Some(new_password)) else {
            return Err(ArchiveError::Internal("Password cannot be empty".into()));
        };
        let cur_pw = to_secret(current_password);

        match fmt {
            ArchiveFormatKind::Zip => {
                crate::engine::zip_engine::ZipEngine::set_zip_password(path, &new_pw, cur_pw.as_ref())
            }
            ArchiveFormatKind::SevenZ => {
                // Re-pack 7z atomically with AES-256 password
                let tmp = tempfile::TempDir::new()?;
                let engine = engine_for_format(ArchiveFormatKind::SevenZ);
                let noop = crate::jobs::JobContext::standalone(
                    "encrypt-7z",
                    JobKind::Convert,
                    "encrypt",
                    std::sync::Arc::new(|_| {}),
                );
                engine.extract(
                    &ExtractArchiveOptions {
                        archive_path: archive_path.clone(),
                        output_dir: tmp.path().to_string_lossy().into_owned(),
                        selected_entries: None,
                        conflict_policy: crate::engine::ConflictPolicy::Overwrite,
                        preserve_timestamps: true,
                        limits: SecurityLimits::default(),
                        password: cur_pw.map(|s| s.expose().to_string()),
                        smart_extract: false,
                        eliminate_dup_root: false,
                        preserve_zone_id: false,
                        progressive_delete_archive: false,
                    },
                    &noop,
                )?;
                let mut sources = Vec::new();
                for entry in std::fs::read_dir(tmp.path())? {
                    sources.push(entry?.path().to_string_lossy().into_owned());
                }
                let out_tmp = tmp.path().join("repacked.7z");
                engine.create(
                    &CreateArchiveOptions {
                        sources,
                        output_path: out_tmp.to_string_lossy().into_owned(),
                        format: ArchiveFormatKind::SevenZ,
                        level: 5,
                        method: crate::engine::CompressionMethod::Auto,
                        threads: 0,
                        include_patterns: Vec::new(),
                        exclude_patterns: Vec::new(),
                        ignore_hidden: false,
                        delete_source_after: false,
                        password: Some(new_pw.expose().to_string()),
                        encrypt_filenames: true,
                        solid_archive: true,
                        dictionary_size_mb: 16,
                        split_volume_bytes: 0,
                    },
                    &noop,
                )?;
                let (atomic, mut dst) = crate::engine::io_helpers::AtomicOutputFile::create(path)?;
                let mut src = File::open(&out_tmp)?;
                std::io::copy(&mut src, &mut dst)?;
                drop(dst);
                atomic.commit()?;
                Ok(())
            }
            _ => Err(ArchiveError::UnsupportedFormat(
                "Password protection is supported for ZIP and 7z archives".into(),
            )),
        }
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// Attempts non-destructive repair of a damaged archive, writing recovered entries to `<stem>.repaired.<ext>`.
#[tauri::command]
pub async fn repair_archive(
    archive_path: String,
    output_path: Option<String>,
    limits: Option<SecurityLimits>,
    password: Option<String>,
) -> Result<crate::engine::repair::RepairArchiveResult, ArchiveError> {
    if archive_path.trim().is_empty() {
        return Err(ArchiveError::InvalidPath("Archive path is required".into()));
    }
    let pw = to_secret(password);
    tokio::task::spawn_blocking(move || {
        crate::engine::repair::repair_archive(
            Path::new(&archive_path),
            output_path.as_deref().map(Path::new),
            &limits.unwrap_or_default(),
            pw.as_ref(),
        )
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}
