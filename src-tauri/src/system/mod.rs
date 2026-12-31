use std::fs;
use std::path::Path;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use ts_rs::TS;
use walkdir::WalkDir;

use crate::error::ArchiveError;

pub const ARCHIVE_EXTENSIONS: &[&str] = &[
    "zip", "z01", "z02", "z03", "7z", "7zip", "rar", "r00", "r01", "r02", "tar", "tgz", "tbz2",
    "txz", "tzst", "gz", "bz2", "xz", "zst", "lz4", "asar", "iso", "001", "002", "003",
];

/// Action derived from OS CLI arguments or Windows Explorer context menu launch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub enum StartupMode {
    OpenBrowse,
    ExtractHere,
    ExtractSmart,
    ExtractTo,
    CreateArchive,
    QuickCompressZip,
    QuickCompress7z,
    QuickCompressRar,
    QuickCompressTarZst,
    HashFile,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub struct StartupAction {
    pub mode: StartupMode,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub struct OsIntegrationStatus {
    pub supported: bool,
    pub explorer_context_menu: bool,
    pub file_associations: bool,
    #[serde(default)]
    pub win11_shell_available: bool,
    pub platform: String,
    pub message: String,
}

/// Real filesystem metadata returned to CreateView so file/folder sizes reflect actual disk usage.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub struct PathMetaInfo {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    #[ts(type = "number")]
    pub size_bytes: u64,
    pub kind_label: String,
}

/// [OPTIMASI-19] Local filesystem entry for Dual-Pane OS <-> Archive File Manager.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub struct LocalDirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[ts(type = "number")]
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub struct QuickAccessDirs {
    pub desktop: Option<String>,
    pub downloads: Option<String>,
    pub documents: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub struct LocalDirListing {
    pub current_dir: String,
    pub parent_dir: Option<String>,
    pub entries: Vec<LocalDirEntry>,
}

/// Mounted system drive returned for ZetaZip's Quick Access & in-app File Explorer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub struct SystemDiskInfo {
    pub letter: String,
    pub label: String,
    pub root_path: String,
    #[ts(type = "number")]
    pub total_bytes: u64,
    #[ts(type = "number")]
    pub free_bytes: u64,
    pub drive_type: String,
}

/// Result returned by live GitHub Releases auto-update check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/bindings/")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub published_at: Option<String>,
    pub installer_name: Option<String>,
    pub installer_url: Option<String>,
    #[ts(type = "number | null")]
    pub installer_size_bytes: Option<u64>,
    pub message: String,
}

#[derive(Default)]
struct StartupActionBuffer {
    pending: Option<StartupAction>,
    last_mode: Option<StartupMode>,
    last_at: Option<std::time::Instant>,
}

/// Holds pending startup / single-instance CLI actions and coalesces rapid multi-select bursts.
#[derive(Default)]
pub struct StartupActionState(Mutex<StartupActionBuffer>);

impl StartupActionState {
    pub fn push_or_merge(&self, action: StartupAction, now: std::time::Instant) -> StartupAction {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let within_burst = guard
            .last_at
            .is_some_and(|prev| now.duration_since(prev) <= std::time::Duration::from_millis(800));
        if within_burst && guard.last_mode == Some(action.mode) {
            if let Some(existing) = guard.pending.as_mut() {
                for p in &action.paths {
                    if !existing.paths.contains(p) {
                        existing.paths.push(p.clone());
                    }
                }
                let cloned = existing.clone();
                guard.last_at = Some(now);
                return cloned;
            }
        }
        guard.last_mode = Some(action.mode);
        guard.last_at = Some(now);
        guard.pending = Some(action.clone());
        action
    }

    pub fn take(&self) -> Option<StartupAction> {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.pending.take()
    }
}

pub fn is_archive_extension(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".tar.gz")
        || lower.ends_with(".tar.bz2")
        || lower.ends_with(".tar.xz")
        || lower.ends_with(".tar.zst")
    {
        return true;
    }
    Path::new(&lower)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| {
            let eb = ext.as_bytes();
            let is_rar_vol = eb.len() == 3
                && eb[0] == b'r'
                && eb[1].is_ascii_digit()
                && eb[2].is_ascii_digit();
            let is_zip_vol = (3..=4).contains(&eb.len())
                && eb[0] == b'z'
                && eb[1..].iter().all(|c| c.is_ascii_digit());
            let is_num_vol =
                (3..=4).contains(&eb.len()) && eb.iter().all(|c| c.is_ascii_digit());
            ARCHIVE_EXTENSIONS.contains(&ext) || is_rar_vol || is_zip_vol || is_num_vol
        })
}

/// Parses CLI arguments (excluding arg[0] binary path when called from single-instance or skip(1))
/// into a structured `StartupAction`.
pub fn parse_startup_args(raw_args: &[String]) -> Option<StartupAction> {
    let mut mode_override: Option<StartupMode> = None;
    let mut paths = Vec::new();

    for (idx, arg) in raw_args.iter().enumerate() {
        let trimmed = arg.trim();
        if trimmed.is_empty() {
            continue;
        }
        if idx == 0 {
            let lower = trimmed.to_ascii_lowercase();
            if lower.ends_with("zetazip.exe")
                || lower.ends_with("/zetazip")
                || lower.ends_with("\\zetazip")
                || lower.ends_with("arcpress.exe")
                || lower.ends_with("/arcpress")
                || lower.ends_with("\\arcpress")
            {
                continue;
            }
        }
        match trimmed {
            "--extract-here" => {
                mode_override = Some(StartupMode::ExtractHere);
                continue;
            }
            "--extract-smart" => {
                mode_override = Some(StartupMode::ExtractSmart);
                continue;
            }
            "--extract" | "--extract-to" => {
                mode_override = Some(StartupMode::ExtractTo);
                continue;
            }
            "--create" | "--compress" => {
                mode_override = Some(StartupMode::CreateArchive);
                continue;
            }
            "--compress-zip" => {
                mode_override = Some(StartupMode::QuickCompressZip);
                continue;
            }
            "--compress-7z" => {
                mode_override = Some(StartupMode::QuickCompress7z);
                continue;
            }
            "--compress-rar" => {
                mode_override = Some(StartupMode::QuickCompressRar);
                continue;
            }
            "--compress-tar-zst" => {
                mode_override = Some(StartupMode::QuickCompressTarZst);
                continue;
            }
            "--hash" | "--checksum" => {
                mode_override = Some(StartupMode::HashFile);
                continue;
            }
            other if other.starts_with('-') => {
                continue;
            }
            path_arg => paths.push(path_arg.to_string()),
        }
    }

    if paths.is_empty() {
        return None;
    }

    let mode = if let Some(explicit) = mode_override {
        explicit
    } else if paths.len() == 1 && is_archive_extension(&paths[0]) {
        StartupMode::OpenBrowse
    } else {
        StartupMode::CreateArchive
    };

    Some(StartupAction { mode, paths })
}

pub fn is_compact_action(action: &StartupAction) -> bool {
    matches!(
        action.mode,
        StartupMode::OpenBrowse
            | StartupMode::ExtractHere
            | StartupMode::ExtractSmart
            | StartupMode::QuickCompressZip
            | StartupMode::QuickCompress7z
            | StartupMode::QuickCompressRar
            | StartupMode::QuickCompressTarZst
    )
}

pub fn is_compact_cli_launch() -> bool {
    let cli_args: Vec<String> = std::env::args().skip(1).collect();
    parse_startup_args(&cli_args).is_some_and(|action| is_compact_action(&action))
}

fn apply_window_mode_for_action(app: &AppHandle, action: &StartupAction) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    match action.mode {
        StartupMode::OpenBrowse => {
            let _ = window.set_min_size(Some(tauri::LogicalSize::new(620.0, 440.0)));
            let _ = window.set_size(tauri::LogicalSize::new(780.0, 560.0));
            let _ = window.center();
        }
        StartupMode::QuickCompressZip
        | StartupMode::QuickCompress7z
        | StartupMode::QuickCompressRar
        | StartupMode::QuickCompressTarZst => {
            if action.paths.len() > 1 {
                let _ = window.set_min_size(Some(tauri::LogicalSize::new(540.0, 380.0)));
                let _ = window.set_size(tauri::LogicalSize::new(660.0, 520.0));
            } else {
                let _ = window.set_min_size(Some(tauri::LogicalSize::new(520.0, 320.0)));
                let _ = window.set_size(tauri::LogicalSize::new(640.0, 380.0));
            }
            let _ = window.center();
        }
        StartupMode::ExtractHere | StartupMode::ExtractSmart => {
            if action.paths.len() > 1 {
                let _ = window.set_min_size(Some(tauri::LogicalSize::new(540.0, 340.0)));
                let _ = window.set_size(tauri::LogicalSize::new(660.0, 460.0));
            } else {
                let _ = window.set_min_size(Some(tauri::LogicalSize::new(500.0, 290.0)));
                let _ = window.set_size(tauri::LogicalSize::new(620.0, 340.0));
            }
            let _ = window.center();
        }
        _ => {}
    }
}

/// Focuses the existing main window when a second instance is launched and forwards any file arguments.
pub fn handle_second_instance(app: &AppHandle, args: Vec<String>, _cwd: String) {
    if let Some(action) = parse_startup_args(&args) {
        let emitted = if let Some(state) = app.try_state::<StartupActionState>() {
            state.push_or_merge(action, std::time::Instant::now())
        } else {
            action
        };
        apply_window_mode_for_action(app, &emitted);
        let _ = app.emit("zetazip://startup-action", emitted);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Ensures frameless main window retains snap/maximize capabilities on desktop platforms,
/// captures initial CLI launch arguments before showing, and arms a safety fallback show timer.
pub fn configure_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_resizable(true);
        let _ = window.set_maximizable(true);
        let _ = window.set_minimizable(true);
    }

    let cli_args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(action) = parse_startup_args(&cli_args) {
        let stored = if let Some(state) = app.try_state::<StartupActionState>() {
            state.push_or_merge(action, std::time::Instant::now())
        } else {
            action
        };
        apply_window_mode_for_action(app, &stored);
    }

    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1200));
        if let Some(window) = app_clone.get_webview_window("main") {
            if !window.is_visible().unwrap_or(true) {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    });
}

pub fn parse_dwm_abgr_to_hex(abgr: u32) -> String {
    let r = (abgr & 0xFF) as u8;
    let g = ((abgr >> 8) & 0xFF) as u8;
    let b = ((abgr >> 16) & 0xFF) as u8;
    format!("#{r:02X}{g:02X}{b:02X}")
}

pub fn parse_dwm_argb_to_hex(argb: u32) -> String {
    let r = ((argb >> 16) & 0xFF) as u8;
    let g = ((argb >> 8) & 0xFF) as u8;
    let b = (argb & 0xFF) as u8;
    format!("#{r:02X}{g:02X}{b:02X}")
}

pub fn parse_reg_dword_hex(output: &str, value_name: &str) -> Option<u32> {
    for line in output.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 3 && parts[0].eq_ignore_ascii_case(value_name) {
            if let Some(raw) = parts.last() {
                let hex = raw.trim_start_matches("0x").trim_start_matches("0X");
                if let Ok(val) = u32::from_str_radix(hex, 16) {
                    return Some(val);
                }
            }
        }
    }
    None
}

/// Reads the user's current Windows DWM accent color as a `#RRGGBB` string.
pub fn get_windows_accent_color() -> String {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Ok(output) = std::process::Command::new("reg.exe")
            .args(["query", r"HKCU\Software\Microsoft\Windows\DWM"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                if let Some(abgr) = parse_reg_dword_hex(&text, "AccentColor") {
                    return parse_dwm_abgr_to_hex(abgr);
                }
                if let Some(argb) = parse_reg_dword_hex(&text, "ColorizationColor") {
                    return parse_dwm_argb_to_hex(argb);
                }
            }
        }
    }
    "#0067C0".to_string()
}

/// Computes real filesystem sizes & folder/file labels for CreateView without blocking UI.
pub fn inspect_paths_metadata(paths: &[String]) -> Vec<PathMetaInfo> {
    paths
        .iter()
        .map(|raw| {
            let p = Path::new(raw);
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(raw)
                .to_string();

            let Ok(meta) = fs::symlink_metadata(p) else {
                return PathMetaInfo {
                    path: raw.clone(),
                    name,
                    is_dir: false,
                    size_bytes: 0,
                    kind_label: "File".to_string(),
                };
            };

            if meta.is_dir() {
                // Capped directory walk (max 8k entries) so UI remains responsive on huge trees
                let size_bytes: u64 = WalkDir::new(p)
                    .follow_links(false)
                    .max_depth(8)
                    .into_iter()
                    .take(8000)
                    .filter_map(Result::ok)
                    .filter(|e| e.file_type().is_file())
                    .filter_map(|e| e.metadata().ok().map(|m| m.len()))
                    .fold(0u64, u64::saturating_add);
                PathMetaInfo {
                    path: raw.clone(),
                    name,
                    is_dir: true,
                    size_bytes,
                    kind_label: "Folder".to_string(),
                }
            } else {
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_ascii_uppercase())
                    .unwrap_or_else(|| "FILE".to_string());
                PathMetaInfo {
                    path: raw.clone(),
                    name,
                    is_dir: false,
                    size_bytes: meta.len(),
                    kind_label: ext,
                }
            }
        })
        .collect()
}

pub fn get_quick_access_dirs() -> QuickAccessDirs {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(std::path::PathBuf::from);
    let resolve = |sub: &str| -> Option<String> {
        let base = home.as_ref()?;
        let p = base.join(sub);
        if p.is_dir() {
            Some(p.to_string_lossy().into_owned())
        } else {
            None
        }
    };
    QuickAccessDirs {
        desktop: resolve("Desktop"),
        downloads: resolve("Downloads"),
        documents: resolve("Documents"),
    }
}

/// Lists all mounted OS drives (e.g. `C:\`, `D:\`) with label and free/total byte capacity.
pub fn list_system_disks() -> Vec<SystemDiskInfo> {
    #[cfg(target_os = "windows")]
    {
        extern "system" {
            fn GetLogicalDrives() -> u32;
            fn GetDriveTypeW(lp_root_path_name: *const u16) -> u32;
            fn GetDiskFreeSpaceExW(
                lp_directory_name: *const u16,
                lp_free_bytes_available_to_caller: *mut u64,
                lp_total_number_of_bytes: *mut u64,
                lp_total_number_of_free_bytes: *mut u64,
            ) -> i32;
            fn GetVolumeInformationW(
                lp_root_path_name: *const u16,
                lp_volume_name_buffer: *mut u16,
                n_volume_name_size: u32,
                lp_volume_serial_number: *mut u32,
                lp_maximum_component_length: *mut u32,
                lp_file_system_flags: *mut u32,
                lp_file_system_name_buffer: *mut u16,
                n_file_system_name_size: u32,
            ) -> i32;
        }

        const DRIVE_REMOVABLE: u32 = 2;
        const DRIVE_FIXED: u32 = 3;
        const DRIVE_REMOTE: u32 = 4;
        const DRIVE_CDROM: u32 = 5;
        const DRIVE_RAMDISK: u32 = 6;

        let mask = unsafe { GetLogicalDrives() };
        let mut disks = Vec::new();
        for idx in 0..26u8 {
            if (mask & (1u32 << idx)) == 0 {
                continue;
            }
            let ch = (b'A' + idx) as char;
            let root = format!("{ch}:\\");
            let root_w: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
            let dtype = unsafe { GetDriveTypeW(root_w.as_ptr()) };
            if dtype <= 1 {
                continue;
            }
            let drive_type = match dtype {
                DRIVE_REMOVABLE => "removable",
                DRIVE_FIXED => "fixed",
                DRIVE_REMOTE => "network",
                DRIVE_CDROM => "optical",
                DRIVE_RAMDISK => "ramdisk",
                _ => "other",
            }
            .to_string();

            let mut label_buf = [0u16; 261];
            let vol_ok = unsafe {
                GetVolumeInformationW(
                    root_w.as_ptr(),
                    label_buf.as_mut_ptr(),
                    label_buf.len() as u32,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    0,
                )
            };
            let raw_label = if vol_ok != 0 {
                let end = label_buf.iter().position(|&c| c == 0).unwrap_or(label_buf.len());
                String::from_utf16_lossy(&label_buf[..end]).trim().to_string()
            } else {
                String::new()
            };
            let label = if raw_label.is_empty() {
                match dtype {
                    DRIVE_REMOVABLE => "Removable Disk".to_string(),
                    DRIVE_REMOTE => "Network Drive".to_string(),
                    DRIVE_CDROM => "CD/DVD Drive".to_string(),
                    _ => "Local Disk".to_string(),
                }
            } else {
                raw_label
            };

            let mut free_avail: u64 = 0;
            let mut total_bytes: u64 = 0;
            let mut total_free: u64 = 0;
            let space_ok = unsafe {
                GetDiskFreeSpaceExW(
                    root_w.as_ptr(),
                    &mut free_avail,
                    &mut total_bytes,
                    &mut total_free,
                )
            };
            if space_ok == 0 && dtype == DRIVE_CDROM {
                total_bytes = 0;
                total_free = 0;
            }
            disks.push(SystemDiskInfo {
                letter: format!("{ch}:"),
                label,
                root_path: root,
                total_bytes,
                free_bytes: total_free,
                drive_type,
            });
        }
        disks
    }

    #[cfg(not(target_os = "windows"))]
    {
        vec![SystemDiskInfo {
            letter: "/".to_string(),
            label: "Root".to_string(),
            root_path: "/".to_string(),
            total_bytes: 0,
            free_bytes: 0,
            drive_type: "fixed".to_string(),
        }]
    }
}

pub fn parse_semver_tuple(raw: &str) -> (u64, u64, u64) {
    let clean = raw.trim().trim_start_matches(['v', 'V']);
    let base = clean.split(['-', '+']).next().unwrap_or(clean);
    let mut parts = base.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch)
}

pub fn is_newer_semver(current: &str, latest: &str) -> bool {
    parse_semver_tuple(latest) > parse_semver_tuple(current)
}

pub fn parse_github_release_json(
    current_version: &str,
    json_body: &str,
) -> Result<UpdateCheckResult, ArchiveError> {
    let val: serde_json::Value = serde_json::from_str(json_body)
        .map_err(|e| ArchiveError::Internal(format!("Invalid release JSON: {e}")))?;
    let tag_name = val
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if tag_name.is_empty() {
        return Err(ArchiveError::Internal(
            "Release metadata missing tag_name".to_string(),
        ));
    }
    let latest_version = tag_name.trim_start_matches(['v', 'V']).to_string();
    let current_clean = current_version.trim().trim_start_matches(['v', 'V']).to_string();
    let update_available = is_newer_semver(&current_clean, &latest_version);
    let release_name = val
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or(tag_name)
        .to_string();
    let release_notes = val
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(1500)
        .collect::<String>();
    let release_url = val
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/zypherianastrid/ZetaZip/releases/latest")
        .to_string();
    let published_at = val
        .get("published_at")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let mut installer_name = None;
    let mut installer_url = None;
    let mut installer_size_bytes = None;
    if let Some(assets) = val.get("assets").and_then(|v| v.as_array()) {
        for asset in assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let lower = name.to_ascii_lowercase();
            if lower.ends_with(".exe") && (lower.contains("setup") || lower.contains("x64") || installer_url.is_none()) {
                installer_name = Some(name.to_string());
                installer_url = asset
                    .get("browser_download_url")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                installer_size_bytes = asset.get("size").and_then(|v| v.as_u64());
                if lower.contains("setup") && lower.contains("x64") {
                    break;
                }
            }
        }
    }

    let message = if update_available {
        format!("Update v{latest_version} is available (installed v{current_clean}).")
    } else {
        format!("ZetaZip v{current_clean} is up to date.")
    };

    Ok(UpdateCheckResult {
        current_version: current_clean,
        latest_version,
        update_available,
        release_name,
        release_notes,
        release_url,
        published_at,
        installer_name,
        installer_url,
        installer_size_bytes,
        message,
    })
}

/// Checks GitHub Releases for a newer ZetaZip installer using system HTTPS curl (zero extra crate bloat).
pub fn check_github_update(
    current_version: &str,
    repo_override: Option<&str>,
) -> Result<UpdateCheckResult, ArchiveError> {
    let repo = repo_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("zypherianastrid/ZetaZip");
    let api_url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let user_agent = format!("ZetaZip/{}", current_version.trim().trim_start_matches('v'));

    let mut cmd = std::process::Command::new("curl.exe");
    cmd.args([
        "-fsSL",
        "--max-time",
        "12",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        &format!("User-Agent: {user_agent}"),
        &api_url,
    ]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }

    let output = cmd.output().map_err(ArchiveError::Io)?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(ArchiveError::Internal(if stderr.is_empty() {
            "Failed to contact GitHub Releases API".to_string()
        } else {
            format!("Update check failed: {stderr}")
        }));
    }
    let body = String::from_utf8_lossy(&output.stdout);
    parse_github_release_json(current_version, &body)
}

/// Downloads a verified HTTPS GitHub release installer into `%TEMP%` and launches it.
pub fn download_and_launch_update(
    download_url: &str,
    file_name: &str,
) -> Result<String, ArchiveError> {
    let trimmed = download_url.trim();
    if !(trimmed.starts_with("https://github.com/")
        || trimmed.starts_with("https://objects.githubusercontent.com/"))
    {
        return Err(ArchiveError::InvalidPath(
            "Only HTTPS GitHub release URLs are permitted for auto-update.".to_string(),
        ));
    }
    let safe_name: String = file_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    if safe_name.is_empty() || !safe_name.to_ascii_lowercase().ends_with(".exe") {
        return Err(ArchiveError::InvalidPath(
            "Invalid installer filename.".to_string(),
        ));
    }
    let dest = std::env::temp_dir().join(format!("zetazip-update-{safe_name}"));
    let mut cmd = std::process::Command::new("curl.exe");
    cmd.args([
        "-fsSL",
        "--max-time",
        "120",
        "-o",
        &dest.to_string_lossy(),
        trimmed,
    ]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let output = cmd.output().map_err(ArchiveError::Io)?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(ArchiveError::Internal(if stderr.is_empty() {
            "Failed to download update installer.".to_string()
        } else {
            format!("Installer download failed: {stderr}")
        }));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new(&dest)
            .creation_flags(0x0800_0000)
            .spawn()
            .map_err(ArchiveError::Io)?;
    }

    Ok(dest.to_string_lossy().into_owned())
}

/// [OPTIMASI-19] Lists a local filesystem directory safely for Dual-Pane OS <-> Archive browsing.
pub fn list_local_directory(dir_path: Option<&str>) -> Result<LocalDirListing, ArchiveError> {
    let resolved = match dir_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => std::path::PathBuf::from(raw),
        None => std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from(".")),
    };
    let meta = fs::symlink_metadata(&resolved).map_err(|_| {
        ArchiveError::InvalidPath(format!("Directory does not exist: {}", resolved.display()))
    })?;
    if !meta.is_dir() {
        return Err(ArchiveError::InvalidPath(format!(
            "Not a directory: {}",
            resolved.display()
        )));
    }

    let mut entries = Vec::new();
    for item in fs::read_dir(&resolved)? {
        let Ok(entry) = item else { continue };
        let path = entry.path();
        let Ok(em) = fs::symlink_metadata(&path) else {
            continue;
        };
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::fs::MetadataExt;
            const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
            const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
            const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
            let attrs = em.file_attributes();
            if (attrs & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM | FILE_ATTRIBUTE_REPARSE_POINT)) != 0 {
                continue;
            }
        }
        let is_dir = em.is_dir();
        let name = entry.file_name().to_string_lossy().into_owned();
        entries.push(LocalDirEntry {
            name,
            path: path.to_string_lossy().into_owned(),
            is_dir,
            size_bytes: if is_dir { 0 } else { em.len() },
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let parent_dir = resolved
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty());

    Ok(LocalDirListing {
        current_dir: resolved.to_string_lossy().into_owned(),
        parent_dir,
        entries,
    })
}

/// Reveals a file or opens a folder in the OS file manager (NanaZip -sre parity).
pub fn reveal_in_explorer(target_path: &str) -> Result<(), ArchiveError> {
    let p = Path::new(target_path);
    let meta = fs::symlink_metadata(p).map_err(|_| {
        ArchiveError::InvalidPath(format!("Path does not exist: {target_path}"))
    })?;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if meta.is_dir() {
            Command::new("explorer.exe")
                .arg(p)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(ArchiveError::Io)?;
        } else {
            Command::new("explorer.exe")
                .arg(format!("/select,{}", p.to_string_lossy()))
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(ArchiveError::Io)?;
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let _ = meta;
        std::process::Command::new("open")
            .args(["-R", target_path])
            .spawn()
            .map_err(ArchiveError::Io)?;
        Ok(())
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let open_target = if meta.is_dir() {
            p.to_path_buf()
        } else {
            p.parent().unwrap_or(p).to_path_buf()
        };
        std::process::Command::new("xdg-open")
            .arg(open_target)
            .spawn()
            .map_err(ArchiveError::Io)?;
        Ok(())
    }
}

#[cfg(target_os = "windows")]
mod win_reg {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const FILE_MENU_KEY: &str = r"HKCU\Software\Classes\*\shell\ZetaZip";
    const FILE_OPEN_LEGACY_KEY: &str = r"HKCU\Software\Classes\*\shell\ArcPress";
    const DIR_MENU_KEY: &str = r"HKCU\Software\Classes\Directory\shell\ZetaZip";
    const DIR_COMPRESS_LEGACY_KEY: &str = r"HKCU\Software\Classes\Directory\shell\ArcPress";
    const PROGID_KEY: &str = r"HKCU\Software\Classes\ZetaZip.Archive";
    const LEGACY_PROGID_KEY: &str = r"HKCU\Software\Classes\ArcPress.Archive";
    const COM_CLSID_KEY: &str = r"HKCU\Software\Classes\CLSID\{8B4F2C10-9D42-4E61-A315-B4D9F2E80101}";
    const LEGACY_COM_CLSID_KEY: &str = r"HKCU\Software\Classes\CLSID\{7A9A14D9-7E31-4B52-9C01-A2C8E4B70101}";

    fn find_shell_ext_dll() -> Option<std::path::PathBuf> {
        let exe = std::env::current_exe().ok()?;
        let sibling = exe.parent()?.join("zetazip_shell.dll");
        if sibling.is_file() {
            return Some(sibling);
        }
        None
    }

    fn run_reg_status(args: &[&str]) -> bool {
        Command::new("reg.exe")
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    // [OPTIMASI-06] Fail explicitly when reg.exe returns non-zero instead of discarding exit status
    fn run_reg_checked(args: &[&str]) -> Result<(), ArchiveError> {
        let output = Command::new("reg.exe")
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(ArchiveError::Io)?;
        if !output.status.success() {
            let msg = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(ArchiveError::Internal(if msg.is_empty() {
                "Registry operation failed".into()
            } else {
                msg
            }));
        }
        Ok(())
    }

    fn current_exe_quoted() -> Result<String, ArchiveError> {
        let exe = std::env::current_exe().map_err(ArchiveError::Io)?;
        Ok(format!("\"{}\"", exe.to_string_lossy()))
    }

    fn add_submenu_verb(
        parent_key: &str,
        verb_id: &str,
        label: &str,
        icon: &str,
        cmd: &str,
    ) -> Result<(), ArchiveError> {
        let key = format!("{parent_key}\\shell\\{verb_id}");
        run_reg_checked(&["add", &key, "/ve", "/d", label, "/f"])?;
        run_reg_checked(&["add", &key, "/v", "Icon", "/d", icon, "/f"])?;
        run_reg_checked(&["add", &key, "/v", "MultiSelectModel", "/d", "Player", "/f"])?;
        run_reg_checked(&["add", &format!("{key}\\command"), "/ve", "/d", cmd, "/f"])?;
        Ok(())
    }

    pub fn query_status() -> OsIntegrationStatus {
        let explorer_ok = run_reg_status(&["query", FILE_MENU_KEY]);
        let assoc_ok = run_reg_status(&["query", PROGID_KEY]);
        let com_dll = find_shell_ext_dll().is_some();
        OsIntegrationStatus {
            supported: true,
            explorer_context_menu: explorer_ok,
            file_associations: assoc_ok,
            win11_shell_available: com_dll,
            platform: "windows".to_string(),
            message: if com_dll {
                "HKCU Windows Registry + IExplorerCommand COM DLL ready.".to_string()
            } else {
                "HKCU Windows Registry ready (cascaded menu without Admin/UAC).".to_string()
            },
        }
    }

    pub fn set_explorer_context_menu(enabled: bool) -> Result<OsIntegrationStatus, ArchiveError> {
        // Clean legacy ArcPress keys when toggling
        let _ = run_reg_status(&["delete", FILE_OPEN_LEGACY_KEY, "/f"]);
        let _ = run_reg_status(&["delete", DIR_COMPRESS_LEGACY_KEY, "/f"]);
        let _ = run_reg_status(&["delete", LEGACY_COM_CLSID_KEY, "/f"]);

        if enabled {
            let exe = current_exe_quoted()?;
            let icon_val = format!("{exe},0");

            if let Some(dll_path) = find_shell_ext_dll() {
                // Register in-process IExplorerCommand COM handler for Windows 11/Explorer
                let inproc = format!(r"{COM_CLSID_KEY}\InprocServer32");
                run_reg_checked(&["add", COM_CLSID_KEY, "/ve", "/d", "ZetaZip Shell Command", "/f"])?;
                run_reg_checked(&["add", &inproc, "/ve", "/d", &dll_path.to_string_lossy(), "/f"])?;
                run_reg_checked(&["add", &inproc, "/v", "ThreadingModel", "/d", "Apartment", "/f"])?;
            }
            // Classic HKCU SubCommands collide with ExplorerCommandHandler on the same key in Explorer;
            // keep SubCommands clean while retaining COM_CLSID_KEY registration above.
            let _ = run_reg_status(&["delete", FILE_MENU_KEY, "/v", "ExplorerCommandHandler", "/f"]);
            let _ = run_reg_status(&["delete", DIR_MENU_KEY, "/v", "ExplorerCommandHandler", "/f"]);

            // Cascaded "ZetaZip" submenu on files & folders with MultiSelectModel=Player
            run_reg_checked(&["add", FILE_MENU_KEY, "/v", "MUIVerb", "/d", "ZetaZip", "/f"])?;
            run_reg_checked(&["add", FILE_MENU_KEY, "/v", "Icon", "/d", &icon_val, "/f"])?;
            run_reg_checked(&["add", FILE_MENU_KEY, "/v", "SubCommands", "/d", "", "/f"])?;
            run_reg_checked(&["add", FILE_MENU_KEY, "/v", "MultiSelectModel", "/d", "Player", "/f"])?;
            add_submenu_verb(FILE_MENU_KEY, "01Open", "Open archive", &icon_val, &format!("{exe} \"%1\""))?;
            add_submenu_verb(FILE_MENU_KEY, "02ExtractHere", "Extract Here", &icon_val, &format!("{exe} --extract-here \"%1\""))?;
            add_submenu_verb(FILE_MENU_KEY, "02ExtractSmart", "Extract Here (Smart / Separate)", &icon_val, &format!("{exe} --extract-smart \"%1\""))?;
            add_submenu_verb(FILE_MENU_KEY, "03ExtractTo", "Extract files...", &icon_val, &format!("{exe} --extract \"%1\""))?;
            add_submenu_verb(FILE_MENU_KEY, "04Compress", "Add to archive...", &icon_val, &format!("{exe} --create \"%1\""))?;
            add_submenu_verb(FILE_MENU_KEY, "05CompressZip", "Compress to .zip", &icon_val, &format!("{exe} --compress-zip \"%1\""))?;
            add_submenu_verb(FILE_MENU_KEY, "06Compress7z", "Compress to .7z", &icon_val, &format!("{exe} --compress-7z \"%1\""))?;
            add_submenu_verb(FILE_MENU_KEY, "07CompressRar", "Compress to .rar", &icon_val, &format!("{exe} --compress-rar \"%1\""))?;
            add_submenu_verb(FILE_MENU_KEY, "08CompressTarZst", "Compress to .tar.zst", &icon_val, &format!("{exe} --compress-tar-zst \"%1\""))?;
            add_submenu_verb(FILE_MENU_KEY, "09Hash", "CRC SHA / Hash", &icon_val, &format!("{exe} --hash \"%1\""))?;

            run_reg_checked(&["add", DIR_MENU_KEY, "/v", "MUIVerb", "/d", "ZetaZip", "/f"])?;
            run_reg_checked(&["add", DIR_MENU_KEY, "/v", "Icon", "/d", &icon_val, "/f"])?;
            run_reg_checked(&["add", DIR_MENU_KEY, "/v", "SubCommands", "/d", "", "/f"])?;
            run_reg_checked(&["add", DIR_MENU_KEY, "/v", "MultiSelectModel", "/d", "Player", "/f"])?;
            add_submenu_verb(DIR_MENU_KEY, "01Compress", "Add to archive...", &icon_val, &format!("{exe} --create \"%1\""))?;
            add_submenu_verb(DIR_MENU_KEY, "02CompressZip", "Compress to .zip", &icon_val, &format!("{exe} --compress-zip \"%1\""))?;
            add_submenu_verb(DIR_MENU_KEY, "03Compress7z", "Compress to .7z", &icon_val, &format!("{exe} --compress-7z \"%1\""))?;
            add_submenu_verb(DIR_MENU_KEY, "04CompressRar", "Compress to .rar", &icon_val, &format!("{exe} --compress-rar \"%1\""))?;
            add_submenu_verb(DIR_MENU_KEY, "05CompressTarZst", "Compress to .tar.zst", &icon_val, &format!("{exe} --compress-tar-zst \"%1\""))?;
            add_submenu_verb(DIR_MENU_KEY, "06Hash", "CRC SHA / Hash folder", &icon_val, &format!("{exe} --hash \"%1\""))?;
        } else {
            let _ = run_reg_status(&["delete", FILE_MENU_KEY, "/f"]);
            let _ = run_reg_status(&["delete", DIR_MENU_KEY, "/f"]);
            let _ = run_reg_status(&["delete", COM_CLSID_KEY, "/f"]);
        }
        Ok(query_status())
    }

    pub fn set_file_associations(enabled: bool) -> Result<OsIntegrationStatus, ArchiveError> {
        let _ = run_reg_status(&["delete", LEGACY_PROGID_KEY, "/f"]);
        if enabled {
            let exe = current_exe_quoted()?;
            let open_cmd = format!("{exe} \"%1\"");
            let icon_val = format!("{exe},0");

            run_reg_checked(&["add", PROGID_KEY, "/ve", "/d", "ZetaZip Archive", "/f"])?;
            run_reg_checked(&["add", &format!("{PROGID_KEY}\\DefaultIcon"), "/ve", "/d", &icon_val, "/f"])?;
            run_reg_checked(&["add", &format!("{PROGID_KEY}\\shell\\open\\command"), "/ve", "/d", &open_cmd, "/f"])?;

            for ext in ARCHIVE_EXTENSIONS {
                let owp_key = format!(r"HKCU\Software\Classes\.{ext}\OpenWithProgids");
                let _ = run_reg_status(&["delete", &owp_key, "/v", "ArcPress.Archive", "/f"]);
                run_reg_checked(&["add", &owp_key, "/v", "ZetaZip.Archive", "/t", "REG_SZ", "/d", "", "/f"])?;
            }
        } else {
            let _ = run_reg_status(&["delete", PROGID_KEY, "/f"]);
            for ext in ARCHIVE_EXTENSIONS {
                let owp_key = format!(r"HKCU\Software\Classes\.{ext}\OpenWithProgids");
                let _ = run_reg_status(&["delete", &owp_key, "/v", "ZetaZip.Archive", "/f"]);
                let _ = run_reg_status(&["delete", &owp_key, "/v", "ArcPress.Archive", "/f"]);
            }
        }
        Ok(query_status())
    }
}

#[cfg(not(target_os = "windows"))]
mod win_reg {
    use super::*;

    pub fn query_status() -> OsIntegrationStatus {
        OsIntegrationStatus {
            supported: false,
            explorer_context_menu: false,
            file_associations: false,
            win11_shell_available: false,
            platform: std::env::consts::OS.to_string(),
            message: "Windows Explorer registry integration is only available on Windows.".to_string(),
        }
    }

    pub fn set_explorer_context_menu(_enabled: bool) -> Result<OsIntegrationStatus, ArchiveError> {
        Ok(query_status())
    }

    pub fn set_file_associations(_enabled: bool) -> Result<OsIntegrationStatus, ArchiveError> {
        Ok(query_status())
    }
}

pub fn get_os_integration_status() -> OsIntegrationStatus {
    win_reg::query_status()
}

pub fn set_explorer_context_menu(enabled: bool) -> Result<OsIntegrationStatus, ArchiveError> {
    win_reg::set_explorer_context_menu(enabled)
}

pub fn set_file_associations(enabled: bool) -> Result<OsIntegrationStatus, ArchiveError> {
    win_reg::set_file_associations(enabled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_single_archive_to_open_browse() {
        let args = vec!["D:\\Data\\backup.7z".to_string()];
        let parsed = parse_startup_args(&args).expect("expected action");
        assert_eq!(parsed.mode, StartupMode::OpenBrowse);
        assert_eq!(parsed.paths, vec!["D:\\Data\\backup.7z"]);
    }

    #[test]
    fn parses_second_instance_argv_ignoring_exe_and_flags() {
        let args = vec![
            "C:\\Program Files\\ArcPress\\arcpress.exe".to_string(),
            "--extract-smart".to_string(),
            "D:\\Downloads\\bundle.tar.zst".to_string(),
        ];
        let parsed = parse_startup_args(&args).expect("expected action");
        assert_eq!(parsed.mode, StartupMode::ExtractSmart);
        assert_eq!(parsed.paths, vec!["D:\\Downloads\\bundle.tar.zst"]);
    }

    #[test]
    fn parses_hash_and_multiple_files() {
        let hash_args = vec!["--hash".to_string(), "C:\\Docs\\setup.exe".to_string()];
        let parsed_hash = parse_startup_args(&hash_args).expect("hash action");
        assert_eq!(parsed_hash.mode, StartupMode::HashFile);

        let args = vec![
            "C:\\Docs\\a.pdf".to_string(),
            "C:\\Docs\\b.xlsx".to_string(),
        ];
        let parsed = parse_startup_args(&args).expect("expected action");
        assert_eq!(parsed.mode, StartupMode::CreateArchive);
        assert_eq!(parsed.paths.len(), 2);
    }

    #[test]
    fn ignores_empty_or_flag_only_args() {
        let args = vec!["--inspect".to_string(), "".to_string()];
        assert!(parse_startup_args(&args).is_none());
    }

    #[test]
    fn parses_dwm_abgr_accent_color_to_hex() {
        assert_eq!(parse_dwm_abgr_to_hex(0xff997554), "#547599");
        assert_eq!(parse_dwm_argb_to_hex(0x00547599), "#547599");
        let reg_out = "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\DWM\r\n    AccentColor    REG_DWORD    0xff997554\r\n";
        assert_eq!(parse_reg_dword_hex(reg_out, "AccentColor"), Some(0xff997554));
    }

    #[test]
    fn parses_quick_compress_cli_flags() {
        let zip_action = parse_startup_args(&["--compress-zip".into(), "C:\\Work\\Proj".into()]).unwrap();
        assert_eq!(zip_action.mode, StartupMode::QuickCompressZip);
        assert_eq!(zip_action.paths, vec!["C:\\Work\\Proj"]);

        let sevenz_action = parse_startup_args(&["--compress-7z".into(), "C:\\Work\\Proj".into()]).unwrap();
        assert_eq!(sevenz_action.mode, StartupMode::QuickCompress7z);

        let rar_action = parse_startup_args(&["--compress-rar".into(), "C:\\Work\\Proj".into()]).unwrap();
        assert_eq!(rar_action.mode, StartupMode::QuickCompressRar);

        let tzst_action = parse_startup_args(&["--compress-tar-zst".into(), "C:\\Work\\Proj".into()]).unwrap();
        assert_eq!(tzst_action.mode, StartupMode::QuickCompressTarZst);
    }

    #[test]
    fn recognizes_split_part_archive_extensions() {
        assert!(is_archive_extension("D:\\dl\\pack.z01"));
        assert!(is_archive_extension("D:\\dl\\pack.z12"));
        assert!(is_archive_extension("D:\\dl\\pack.002"));
        assert!(is_archive_extension("D:\\dl\\pack.0010"));
        assert!(is_archive_extension("D:\\dl\\pack.r05"));
        assert!(!is_archive_extension("D:\\dl\\notes.txt"));
    }

    #[test]
    fn coalesces_rapid_second_instance_batch_paths_and_compact_mode() {
        let buf = StartupActionState::default();
        let t0 = std::time::Instant::now();
        let first = StartupAction {
            mode: StartupMode::QuickCompressZip,
            paths: vec!["D:\\A".into()],
        };
        let second = StartupAction {
            mode: StartupMode::QuickCompressZip,
            paths: vec!["D:\\B".into(), "D:\\A".into()],
        };
        let third_diff = StartupAction {
            mode: StartupMode::ExtractSmart,
            paths: vec!["D:\\c.zip".into(), "D:\\d.7z".into()],
        };

        let merged1 = buf.push_or_merge(first, t0);
        assert_eq!(merged1.paths, vec!["D:\\A"]);

        let merged2 = buf.push_or_merge(second, t0 + std::time::Duration::from_millis(80));
        assert_eq!(merged2.paths, vec!["D:\\A", "D:\\B"]);

        // Switching mode replaces cleanly
        let replaced = buf.push_or_merge(third_diff.clone(), t0 + std::time::Duration::from_millis(90));
        assert_eq!(replaced.mode, StartupMode::ExtractSmart);
        assert_eq!(replaced.paths, vec!["D:\\c.zip", "D:\\d.7z"]);
        assert!(is_compact_action(&third_diff));
    }

    #[test]
    fn compact_action_includes_single_file_extract_here_and_smart() {
        let single_here = StartupAction {
            mode: StartupMode::ExtractHere,
            paths: vec!["D:\\single.zip".into()],
        };
        let single_smart = StartupAction {
            mode: StartupMode::ExtractSmart,
            paths: vec!["D:\\single.7z".into()],
        };
        let single_compress = StartupAction {
            mode: StartupMode::QuickCompressZip,
            paths: vec!["D:\\single.rar".into()],
        };
        assert!(is_compact_action(&single_here));
        assert!(is_compact_action(&single_smart));
        assert!(is_compact_action(&single_compress));
    }

    #[test]
    fn semver_comparison_and_github_release_parsing_work() {
        assert!(is_newer_semver("1.7.0", "1.8.0"));
        assert!(is_newer_semver("1.7.0", "v1.7.1"));
        assert!(!is_newer_semver("1.7.0", "v1.7.0"));
        assert!(!is_newer_semver("2.0.0", "1.9.9"));

        let sample = r#"{
            "tag_name": "v1.8.0",
            "name": "ZetaZip v1.8.0",
            "body": "Bug fixes and faster UI",
            "html_url": "https://github.com/zypherianastrid/ZetaZip/releases/tag/v1.8.0",
            "published_at": "2026-12-23T00:00:00Z",
            "assets": [
                {
                    "name": "ZetaZip_1.8.0_x64-setup.exe",
                    "browser_download_url": "https://github.com/zypherianastrid/ZetaZip/releases/download/v1.8.0/ZetaZip_1.8.0_x64-setup.exe",
                    "size": 4100000
                }
            ]
        }"#;
        let parsed = parse_github_release_json("1.7.0", sample).expect("valid release JSON");
        assert!(parsed.update_available);
        assert_eq!(parsed.latest_version, "1.8.0");
        assert_eq!(parsed.installer_name.as_deref(), Some("ZetaZip_1.8.0_x64-setup.exe"));
        assert_eq!(parsed.installer_size_bytes, Some(4100000));
    }

    #[test]
    fn list_system_disks_returns_non_empty_on_windows() {
        let disks = list_system_disks();
        assert!(!disks.is_empty(), "Expected at least one mounted disk");
    }
}
