use crate::domain::{
    AppInfo, ClippedWebPage, FetchedRssResult, StorageStatus, WorkspaceSnapshot,
};
use crate::error::AppError;
use crate::infra::attachments::{read_attachment_data_url, save_attachment, SavedAttachment};
use crate::infra::brain::{BrainBriefing, BrainSearchHit};
use crate::infra::extensions::{
    call_mcp_tool as run_mcp_tool_call, discover_plugins, probe_mcp_server,
    run_cli_skill_command, scaffold_plugin_template, DiscoveredPlugin, ExtensionDiscoveryResult,
    ExtensionSyncOutput, McpCallResult, McpProbeResult,
};
use crate::infra::network::{
    check_github_latest_release, fetch_and_clip_webpage, fetch_ical_feed_text, fetch_rss_feed_xml,
    AppUpdateInfo,
};
use crate::infra::notify::send_os_notification;
use crate::infra::secrets::{load_local_secrets, save_local_secret};
use crate::infra::sync::{sync_with_folder, sync_with_webdav, SyncResult};
use crate::state::AppState;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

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
    keep_copy: Option<bool>,
) -> Result<SyncResult, AppError> {
    let result = sync_with_webdav(
        &snapshot,
        &endpoint,
        &username,
        &password,
        keep_copy.unwrap_or(false),
    )
    .await?;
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
    keep_copy: Option<bool>,
) -> Result<SyncResult, AppError> {
    let result = sync_with_folder(&snapshot, &folder_path, keep_copy.unwrap_or(false))?;
    state.repository.save(&result.merged)?;
    let mut guard = state
        .snapshot
        .lock()
        .map_err(|e| AppError::state_lock(e.to_string()))?;
    *guard = Some(result.merged.clone());
    Ok(result)
}

#[tauri::command]
pub fn list_extension_plugins(app: AppHandle) -> Result<ExtensionDiscoveryResult, AppError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::storage(format!("无法定位应用数据目录: {e}")))?;
    discover_plugins(&dir)
}

#[tauri::command]
pub fn scaffold_extension_plugin(
    app: AppHandle,
    template: String,
) -> Result<DiscoveredPlugin, AppError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::storage(format!("无法定位应用数据目录: {e}")))?;
    scaffold_plugin_template(&dir, &template)
}

#[tauri::command]
pub async fn probe_mcp_tools(
    server_name: String,
    command_or_url: String,
    env_vars: Option<HashMap<String, String>>,
) -> Result<McpProbeResult, AppError> {
    probe_mcp_server(&server_name, &command_or_url, env_vars.unwrap_or_default()).await
}

#[tauri::command]
pub async fn call_mcp_tool(
    server_name: String,
    command_or_url: String,
    env_vars: Option<HashMap<String, String>>,
    tool_name: String,
    arguments: Option<serde_json::Value>,
) -> Result<McpCallResult, AppError> {
    run_mcp_tool_call(
        &server_name,
        &command_or_url,
        env_vars.unwrap_or_default(),
        &tool_name,
        arguments.unwrap_or_else(|| serde_json::json!({})),
    )
    .await
}

#[tauri::command]
pub fn run_cli_skill_sync(
    provider: String,
    command: String,
    env_vars: Option<HashMap<String, String>>,
) -> Result<ExtensionSyncOutput, AppError> {
    run_cli_skill_command(&provider, &command, env_vars.unwrap_or_default())
}

#[tauri::command]
pub fn get_local_secrets(app: AppHandle) -> Result<HashMap<String, String>, AppError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::storage(format!("无法定位应用数据目录: {e}")))?;
    load_local_secrets(&dir)
}

#[tauri::command]
pub fn set_local_secret(
    app: AppHandle,
    key: String,
    value: String,
) -> Result<HashMap<String, String>, AppError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::storage(format!("无法定位应用数据目录: {e}")))?;
    save_local_secret(&dir, &key, &value)
}

#[tauri::command]
pub async fn check_app_update() -> Result<AppUpdateInfo, AppError> {
    check_github_latest_release().await
}

#[tauri::command]
pub fn send_native_notification(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    body: String,
) -> Result<(), AppError> {
    let icon_path = state.repository.data_dir().join("all-set-toast-icon.png");
    let icon_opt = icon_path.exists().then_some(icon_path);
    send_os_notification(&app, icon_opt, &title, &body)
}

#[tauri::command]
pub fn update_tray_status(app: AppHandle, tooltip: String) -> Result<(), AppError> {
    if let Some(tray) = app.tray_by_id("allset-tray") {
        let clean = tooltip.trim().chars().take(120).collect::<String>();
        let _ = tray.set_tooltip(Some(if clean.is_empty() {
            "All Set".to_string()
        } else {
            clean
        }));
    }
    Ok(())
}

#[tauri::command]
pub fn set_close_to_tray(state: State<'_, AppState>, enabled: bool) {
    state.close_to_tray.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
pub fn get_autostart_enabled(app: AppHandle) -> Result<bool, AppError> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| AppError::storage(format!("无法读取开机自启动状态: {e}")))
}

#[tauri::command]
pub fn set_autostart_enabled(app: AppHandle, enabled: bool) -> Result<bool, AppError> {
    if enabled {
        app.autolaunch()
            .enable()
            .map_err(|e| AppError::storage(format!("开启开机自启动失败: {e}")))?;
    } else {
        app.autolaunch()
            .disable()
            .map_err(|e| AppError::storage(format!("关闭开机自启动失败: {e}")))?;
    }
    app.autolaunch()
        .is_enabled()
        .map_err(|e| AppError::storage(format!("读取开机自启动状态失败: {e}")))
}

#[tauri::command]
pub fn search_brain(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<BrainSearchHit>, AppError> {
    let snap = state
        .snapshot
        .lock()
        .map_err(|e| AppError::state_lock(e.to_string()))?
        .clone()
        .unwrap_or_default();
    state.repository.search_brain(&snap, &query, limit.unwrap_or(10))
}

#[tauri::command]
pub fn get_meeting_briefing(
    state: State<'_, AppState>,
    query: String,
    today_iso: String,
) -> Result<BrainBriefing, AppError> {
    let snap = state
        .snapshot
        .lock()
        .map_err(|e| AppError::state_lock(e.to_string()))?
        .clone()
        .unwrap_or_default();
    state.repository.build_briefing(&snap, &query, &today_iso)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMcpServerInfo {
    pub executable_path: String,
    pub data_dir: String,
    pub config_json: String,
    pub tools: Vec<String>,
}

#[tauri::command]
pub fn get_mcp_server_config(state: State<'_, AppState>) -> LocalMcpServerInfo {
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| "all-set".to_string());
    let data_dir = state.repository.data_dir().to_string_lossy().to_string();
    let cfg = serde_json::json!({
        "mcpServers": {
            "all-set": {
                "command": exe,
                "args": ["--mcp", "--data-dir", data_dir]
            }
        }
    });
    LocalMcpServerInfo {
        executable_path: exe,
        data_dir,
        config_json: serde_json::to_string_pretty(&cfg).unwrap_or_default(),
        tools: vec![
            "allset_get_today".into(),
            "allset_search_memory".into(),
            "allset_meeting_briefing".into(),
            "allset_get_note".into(),
            "allset_create_task".into(),
            "allset_complete_task".into(),
            "allset_schedule_event".into(),
            "allset_put_note".into(),
        ],
    }
}

#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> Result<(), AppError> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err(AppError::storage("URL 不能为空"));
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:"))
    {
        return Err(AppError::storage(format!("不支持的外部链接协议: {trimmed}")));
    }
    log::info!("Opening external URL: {trimmed}");
    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|e| {
            log::error!("Failed to open external URL {trimmed}: {e}");
            AppError::storage(format!("无法打开外部链接: {e}"))
        })
}

#[tauri::command]
pub fn open_local_path(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<String, AppError> {
    let trimmed = path.trim();
    let (resolved, ensure_dir) = match trimmed {
        "" | "data" => (state.repository.data_dir().to_path_buf(), true),
        "plugins" => {
            let base = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| state.repository.data_dir().to_path_buf());
            (base.join("plugins"), true)
        }
        other => (PathBuf::from(other), false),
    };

    if ensure_dir {
        let _ = std::fs::create_dir_all(&resolved);
    } else if !resolved.exists() {
        return Err(AppError::storage(format!(
            "路径不存在: {}",
            resolved.display()
        )));
    }

    let resolved_str = resolved.to_string_lossy().to_string();
    log::info!("Opening local path: {resolved_str}");
    app.opener()
        .open_path(&resolved_str, None::<&str>)
        .map_err(|e| {
            log::error!("Failed to open local path {resolved_str}: {e}");
            AppError::storage(format!("无法打开本地目录: {e}"))
        })?;
    Ok(resolved_str)
}

#[tauri::command]
pub async fn pick_folder_dialog(
    app: AppHandle,
    title: Option<String>,
    default_path: Option<String>,
) -> Result<Option<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file();
        if let Some(t) = title.filter(|s| !s.trim().is_empty()) {
            dialog = dialog.set_title(t);
        }
        if let Some(dir) = default_path.filter(|s| !s.trim().is_empty()) {
            let p = PathBuf::from(dir);
            if p.exists() {
                dialog = dialog.set_directory(p);
            }
        }
        let picked = dialog
            .blocking_pick_folder()
            .and_then(|f| f.into_path().ok())
            .map(|p| p.to_string_lossy().to_string());
        Ok(picked)
    })
    .await
    .map_err(|e| {
        log::error!("Folder picker join error: {e}");
        AppError::storage(format!("打开文件夹选择框失败: {e}"))
    })?
}

#[tauri::command]
pub fn write_clipboard_text(app: AppHandle, text: String) -> Result<(), AppError> {
    app.clipboard().write_text(text).map_err(|e| {
        log::error!("Failed to write clipboard text: {e}");
        AppError::storage(format!("写入剪贴板失败: {e}"))
    })
}

#[tauri::command]
pub async fn fetch_ical_subscription(url: String) -> Result<String, String> {
    fetch_ical_feed_text(&url).await.map_err(|e| e.message)
}

#[tauri::command]
pub fn save_note_attachment(
    state: State<'_, AppState>,
    data_base64: String,
    mime_type: String,
    original_name: Option<String>,
) -> Result<SavedAttachment, String> {
    save_attachment(
        state.repository.data_dir(),
        &data_base64,
        &mime_type,
        original_name.as_deref(),
    )
}

#[tauri::command]
pub fn read_note_attachment(
    state: State<'_, AppState>,
    relative_path: String,
) -> Result<String, String> {
    read_attachment_data_url(state.repository.data_dir(), &relative_path)
}

#[tauri::command]
pub fn consume_pending_deep_link(state: State<'_, AppState>) -> Option<String> {
    state
        .pending_deep_link
        .lock()
        .ok()
        .and_then(|mut guard| guard.take())
}
