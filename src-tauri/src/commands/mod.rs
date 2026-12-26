use crate::domain::{
    AppInfo, ClippedWebPage, FetchedRssResult, StorageStatus, WorkspaceSnapshot,
};
use crate::error::AppError;
use crate::infra::network::{fetch_and_clip_webpage, fetch_rss_feed_xml};
use crate::infra::sync::{sync_with_folder, sync_with_webdav, SyncResult};
use crate::state::AppState;
use tauri::State;

#[tauri::command]
pub fn get_app_info() -> AppInfo {
    AppInfo {
        name: "All Set".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

#[tauri::command]
pub fn get_storage_status(state: State<'_, AppState>) -> StorageStatus {
    state.repository.status()
}

#[tauri::command]
pub fn load_workspace(state: State<'_, AppState>) -> Result<Option<WorkspaceSnapshot>, AppError> {
    let guard = state
        .snapshot
        .lock()
        .map_err(|e| AppError::state_lock(e.to_string()))?;
    Ok(guard.clone())
}

#[tauri::command]
pub fn save_workspace(
    state: State<'_, AppState>,
    snapshot: WorkspaceSnapshot,
) -> Result<(), AppError> {
    state.repository.save(&snapshot)?;
    let mut guard = state
        .snapshot
        .lock()
        .map_err(|e| AppError::state_lock(e.to_string()))?;
    *guard = Some(snapshot);
    Ok(())
}

#[tauri::command]
pub async fn clip_webpage(url: String) -> Result<ClippedWebPage, AppError> {
    fetch_and_clip_webpage(&url).await
}

#[tauri::command]
pub async fn fetch_rss_feed(url: String) -> Result<FetchedRssResult, AppError> {
    fetch_rss_feed_xml(&url).await
}

#[tauri::command]
pub async fn run_webdav_sync(
    state: State<'_, AppState>,
    snapshot: WorkspaceSnapshot,
    endpoint: String,
    username: String,
    password: String,
    keep_copy: bool,
) -> Result<SyncResult, AppError> {
    let result = sync_with_webdav(&snapshot, &endpoint, &username, &password, keep_copy).await?;
    state.repository.save(&result.merged)?;
    let mut guard = state
        .snapshot
        .lock()
        .map_err(|e| AppError::state_lock(e.to_string()))?;
    *guard = Some(result.merged.clone());
    Ok(result)
}

#[tauri::command]
pub fn run_folder_sync(
    state: State<'_, AppState>,
    snapshot: WorkspaceSnapshot,
    folder_path: String,
    keep_copy: bool,
) -> Result<SyncResult, AppError> {
    let result = sync_with_folder(&snapshot, &folder_path, keep_copy)?;
    state.repository.save(&result.merged)?;
    let mut guard = state
        .snapshot
        .lock()
        .map_err(|e| AppError::state_lock(e.to_string()))?;
    *guard = Some(result.merged.clone());
    Ok(result)
}
