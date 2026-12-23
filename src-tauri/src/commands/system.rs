use tauri::State;

use crate::error::ArchiveError;
use crate::system::{
    self, LocalDirListing, OsIntegrationStatus, PathMetaInfo, QuickAccessDirs, StartupAction,
    StartupActionState, SystemDiskInfo, UpdateCheckResult,
};

/// Returns and clears any pending startup CLI action queued at app launch or from a second instance.
#[tauri::command]
pub fn take_startup_action(state: State<'_, StartupActionState>) -> Option<StartupAction> {
    state.take()
}

/// [OPTIMASI-06] Runs registry checks off the Tauri IPC thread via spawn_blocking.
#[tauri::command]
pub async fn get_os_integration_status() -> Result<OsIntegrationStatus, ArchiveError> {
    tokio::task::spawn_blocking(system::get_os_integration_status)
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))
}

/// Enables or disables the HKCU Windows Explorer context menu entries without admin elevation.
#[tauri::command]
pub async fn set_explorer_context_menu(enabled: bool) -> Result<OsIntegrationStatus, ArchiveError> {
    tokio::task::spawn_blocking(move || system::set_explorer_context_menu(enabled))
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// Registers or removes HKCU OpenWithProgids file associations for supported archive extensions.
#[tauri::command]
pub async fn set_file_associations(enabled: bool) -> Result<OsIntegrationStatus, ArchiveError> {
    tokio::task::spawn_blocking(move || system::set_file_associations(enabled))
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// [OPTIMASI-NANAZIP] Reveals a file or opens a folder in Windows Explorer / OS file manager.
#[tauri::command]
pub async fn reveal_in_explorer(path: String) -> Result<(), ArchiveError> {
    tokio::task::spawn_blocking(move || system::reveal_in_explorer(&path))
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// [OPTIMASI-NANAZIP] Reads real file/folder sizes and labels for CreateView items.
#[tauri::command]
pub async fn inspect_paths_metadata(paths: Vec<String>) -> Result<Vec<PathMetaInfo>, ArchiveError> {
    tokio::task::spawn_blocking(move || system::inspect_paths_metadata(&paths))
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))
}

/// Lists a local OS folder for Dual-Pane or Quick Access File Manager.
#[tauri::command]
pub async fn list_local_directory(dir_path: Option<String>) -> Result<LocalDirListing, ArchiveError> {
    tokio::task::spawn_blocking(move || system::list_local_directory(dir_path.as_deref()))
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// Returns standard Quick Access OS directories (Desktop, Downloads, Documents).
#[tauri::command]
pub async fn get_quick_access_dirs() -> Result<QuickAccessDirs, ArchiveError> {
    tokio::task::spawn_blocking(system::get_quick_access_dirs)
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))
}

/// Lists all mounted OS drives (C:\, D:\, etc.) with label and capacity.
#[tauri::command]
pub async fn list_system_disks() -> Result<Vec<SystemDiskInfo>, ArchiveError> {
    tokio::task::spawn_blocking(system::list_system_disks)
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))
}

/// Checks GitHub Releases API for a newer ZetaZip installer version.
#[tauri::command]
pub async fn check_app_update(
    current_version: String,
    repo_override: Option<String>,
) -> Result<UpdateCheckResult, ArchiveError> {
    tokio::task::spawn_blocking(move || {
        system::check_github_update(&current_version, repo_override.as_deref())
    })
    .await
    .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// Downloads a verified GitHub Releases NSIS installer and launches it.
#[tauri::command]
pub async fn download_and_launch_update(
    download_url: String,
    file_name: String,
) -> Result<String, ArchiveError> {
    tokio::task::spawn_blocking(move || system::download_and_launch_update(&download_url, &file_name))
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))?
}

/// Reads Windows DWM accent color as a `#RRGGBB` string for automatic theming.
#[tauri::command]
pub async fn get_windows_accent_color() -> Result<String, ArchiveError> {
    tokio::task::spawn_blocking(system::get_windows_accent_color)
        .await
        .map_err(|e| ArchiveError::Internal(e.to_string()))
}

/// Reveals and focuses the main window once frontend initialization has sized and rendered it.
#[tauri::command]
pub fn show_main_window(window: tauri::WebviewWindow) -> Result<(), ArchiveError> {
    window.show().map_err(|e| ArchiveError::Internal(e.to_string()))?;
    let _ = window.set_focus();
    Ok(())
}
