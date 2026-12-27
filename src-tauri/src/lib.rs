pub mod commands;
pub mod domain;
pub mod error;
pub mod infra;
pub mod state;

use infra::storage::SqliteWorkspaceRepository;
use state::AppState;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_log::{Target, TargetKind};
use tauri_plugin_prevent_default::Flags as PreventDefaultFlags;
use tauri_plugin_window_state::{AppHandleExt, StateFlags, WindowExt};

#[derive(Debug, Clone, PartialEq, Eq)]
enum DeepLinkAction {
    Focus,
    QuickCapture,
    Navigate(&'static str),
}

fn normalize_nav_tab(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "today" => Some("today"),
        "calendar" => Some("calendar"),
        "tasks" => Some("tasks"),
        "habits" => Some("habits"),
        "notes" => Some("notes"),
        "vault" => Some("vault"),
        "rss" => Some("rss"),
        "settings" => Some("settings"),
        _ => None,
    }
}

fn parse_deep_link_action(raw: &str) -> Option<DeepLinkAction> {
    let trimmed = raw.trim();
    let rest = trimmed
        .strip_prefix("allset://")
        .or_else(|| trimmed.strip_prefix("ALLSET://"))
        .or_else(|| {
            if trimmed.len() >= 9 && trimmed[..9].eq_ignore_ascii_case("allset://") {
                Some(&trimmed[9..])
            } else {
                None
            }
        })?;

    let (path_part, query_part) = match rest.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (rest, None),
    };
    let head = path_part.trim_matches('/').split('/').next().unwrap_or("");
    let head_lower = head.to_ascii_lowercase();

    if head_lower == "quick" || head_lower == "quick-capture" {
        return Some(DeepLinkAction::QuickCapture);
    }

    if let Some(query) = query_part {
        for pair in query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                if k.eq_ignore_ascii_case("tab") {
                    if let Some(tab) = normalize_nav_tab(v) {
                        return Some(DeepLinkAction::Navigate(tab));
                    }
                }
            }
        }
    }

    if let Some(tab) = normalize_nav_tab(&head_lower) {
        return Some(DeepLinkAction::Navigate(tab));
    }

    Some(DeepLinkAction::Focus)
}

fn handle_deep_link_url(app: &tauri::AppHandle, raw: &str) {
    let trimmed = raw.trim();
    let Some(action) = parse_deep_link_action(trimmed) else {
        return;
    };
    log::info!("Handling deep link {trimmed} -> {action:?}");
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut pending) = state.pending_deep_link.lock() {
            *pending = Some(trimmed.to_string());
        }
    }
    show_and_focus_main(app);
    let _ = app.emit("allset-deep-link", trimmed.to_string());
    match action {
        DeepLinkAction::Focus => {}
        DeepLinkAction::QuickCapture => {
            let _ = app.emit("allset:quick-capture", ());
        }
        DeepLinkAction::Navigate(tab) => {
            let _ = app.emit("allset:navigate", tab);
        }
    }
}

fn crash_log_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            paths.push(dir.join("all-set-crash.log"));
        }
    }
    paths.push(std::env::temp_dir().join("all-set-crash.log"));
    paths
}

fn write_diagnostic_log(msg: &str) {
    for path in crash_log_paths() {
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
            let _ = writeln!(file, "{msg}");
        }
    }
}

#[cfg(target_os = "windows")]
fn show_windows_error_box(title: &str, body: &str) {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            hwnd: *mut core::ffi::c_void,
            text: *const u16,
            caption: *const u16,
            utype: u32,
        ) -> i32;
    }
    let to_wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let t = to_wide(title);
    let b = to_wide(body);
    unsafe {
        MessageBoxW(core::ptr::null_mut(), b.as_ptr(), t.as_ptr(), 0x0000_0010);
    }
}

#[cfg(not(target_os = "windows"))]
fn show_windows_error_box(_title: &str, _body: &str) {}

fn is_dir_writable(dir: &std::path::Path) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(format!(".write-probe-{}", std::process::id()));
    match OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn resolve_writable_log_dir() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    #[cfg(target_os = "windows")]
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        if !local_app_data.trim().is_empty() {
            candidates.push(
                PathBuf::from(local_app_data)
                    .join("com.allset.planner")
                    .join("logs"),
            );
        }
    }

    #[cfg(target_os = "macos")]
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            candidates.push(
                PathBuf::from(home)
                    .join("Library")
                    .join("Logs")
                    .join("com.allset.planner"),
            );
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Ok(xdg_state) = std::env::var("XDG_STATE_HOME") {
            if !xdg_state.trim().is_empty() {
                candidates.push(
                    PathBuf::from(xdg_state)
                        .join("com.allset.planner")
                        .join("logs"),
                );
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            if !home.trim().is_empty() {
                candidates.push(
                    PathBuf::from(home)
                        .join(".local")
                        .join("share")
                        .join("com.allset.planner")
                        .join("logs"),
                );
            }
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("all-set-logs"));
        }
    }
    candidates.push(std::env::temp_dir().join("all-set-logs"));

    candidates.into_iter().find(|dir| {
        if !is_dir_writable(dir) {
            return false;
        }
        let log_file = dir.join("all-set.log");
        !log_file.exists() || OpenOptions::new().append(true).open(&log_file).is_ok()
    })
}

fn resolve_writable_app_data_dir(app: &tauri::App) -> PathBuf {
    if let Ok(dir) = app.path().app_data_dir() {
        if is_dir_writable(&dir) {
            return dir;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let local = dir.join("all-set-data");
            if is_dir_writable(&local) {
                return local;
            }
        }
    }
    PathBuf::from(".all-set-data")
}

fn create_main_window_resilient(app: &tauri::App) -> Result<(), String> {
    let win_cfg = app.config().app.windows.first().cloned();

    // Always construct hidden first; show_and_focus_main() reveals only after WebView2 succeeds,
    // making visible window flicker or "repeated launches" structurally impossible.
    let try_build = |custom_data_dir: Option<PathBuf>| -> Result<(), String> {
        let mut builder = if let Some(cfg) = &win_cfg {
            WebviewWindowBuilder::from_config(app.handle(), cfg).map_err(|e| e.to_string())?
        } else {
            WebviewWindowBuilder::new(app.handle(), "main", WebviewUrl::App("index.html".into()))
                .title("All Set")
                .decorations(false)
                .shadow(true)
                .inner_size(1240.0, 800.0)
                .min_inner_size(900.0, 600.0)
        };
        builder = builder.visible(false);
        if let Some(dir) = custom_data_dir {
            let _ = std::fs::create_dir_all(&dir);
            builder = builder.data_directory(dir);
        }
        builder.build().map(|_| ()).map_err(|e| e.to_string())
    };

    // Pre-probe default WebView2 user data dir (%LOCALAPPDATA%\<id>\EBWebView) before creating any window.
    // Under Low Mandatory Level directories (e.g. dev workspaces), this immediately avoids doomed attempts & 400ms stalls.
    let default_dir_writable = app
        .path()
        .app_local_data_dir()
        .map(|d| is_dir_writable(&d.join("EBWebView")))
        .unwrap_or(false);

    let mut last_err = String::new();
    if default_dir_writable {
        match try_build(None) {
            Ok(()) => return Ok(()),
            Err(e) => {
                write_diagnostic_log(&format!("[All Set webview attempt 1 failed] {e}"));
                last_err = e;
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(350));
        if try_build(None).is_ok() {
            return Ok(());
        }
    }

    // Fallback to writable isolated WebView2 directory (first-shot path when default %LOCALAPPDATA% is inaccessible)
    let mut fallback_candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            fallback_candidates.push(dir.join("webview2-data"));
        }
    }
    fallback_candidates.push(
        std::env::temp_dir().join(format!("all-set-webview2-{}", std::process::id())),
    );

    for dir in fallback_candidates {
        if !is_dir_writable(&dir) {
            continue;
        }
        match try_build(Some(dir.clone())) {
            Ok(()) => return Ok(()),
            Err(e) => {
                write_diagnostic_log(&format!(
                    "[All Set webview fallback {} failed] {e}",
                    dir.display()
                ));
                last_err = e;
            }
        }
    }

    Err(if last_err.is_empty() {
        "No writable WebView2 data directory available".to_string()
    } else {
        last_err
    })
}

fn show_and_focus_main(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn toggle_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = win.hide();
        } else {
            show_and_focus_main(app);
        }
    }
}

fn setup_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let toggle_item = MenuItem::with_id(app, "toggle", "显示 / 隐藏 All Set", true, None::<&str>)?;
    let quick_item =
        MenuItem::with_id(app, "quick", "快速记录 (Alt+Space)", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let nav_today = MenuItem::with_id(app, "nav:today", "前往 · 今天", true, None::<&str>)?;
    let nav_calendar = MenuItem::with_id(app, "nav:calendar", "前往 · 日历", true, None::<&str>)?;
    let nav_tasks = MenuItem::with_id(app, "nav:tasks", "前往 · 任务", true, None::<&str>)?;
    let nav_notes = MenuItem::with_id(app, "nav:notes", "前往 · 笔记", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let focus_item = MenuItem::with_id(app, "focus:25", "开始 25 分钟专注", true, None::<&str>)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let update_item = MenuItem::with_id(app, "check_update", "检查更新", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 All Set", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &toggle_item,
            &quick_item,
            &sep1,
            &nav_today,
            &nav_calendar,
            &nav_tasks,
            &nav_notes,
            &sep2,
            &focus_item,
            &sep3,
            &update_item,
            &quit_item,
        ],
    )?;

    let mut tray_builder = TrayIconBuilder::with_id("allset-tray")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("All Set")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle" => toggle_main_window(app),
            "quick" => {
                show_and_focus_main(app);
                let _ = app.emit("allset:quick-capture", ());
            }
            "nav:today" => {
                show_and_focus_main(app);
                let _ = app.emit("allset:navigate", "today");
            }
            "nav:calendar" => {
                show_and_focus_main(app);
                let _ = app.emit("allset:navigate", "calendar");
            }
            "nav:tasks" => {
                show_and_focus_main(app);
                let _ = app.emit("allset:navigate", "tasks");
            }
            "nav:notes" => {
                show_and_focus_main(app);
                let _ = app.emit("allset:navigate", "notes");
            }
            "focus:25" => {
                show_and_focus_main(app);
                let _ = app.emit("allset:start-focus", 25u32);
            }
            "check_update" => {
                show_and_focus_main(app);
                let _ = app.emit("allset:open-updates", ());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });

    if let Ok(icon) = Image::from_bytes(include_bytes!("../icons/32x32.png")) {
        tray_builder = tray_builder.icon(icon);
    } else if let Some(icon) = app.default_window_icon() {
        tray_builder = tray_builder.icon(icon.clone());
    }
    tray_builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    std::panic::set_hook(Box::new(|info| {
        let msg = format!("[All Set panic] {info}");
        write_diagnostic_log(&msg);
        show_windows_error_box("All Set 启动异常", &msg);
    }));

    let mut log_builder = tauri_plugin_log::Builder::new()
        .clear_targets()
        .level(log::LevelFilter::Info)
        .target(Target::new(TargetKind::Stdout));
    if let Some(log_dir) = resolve_writable_log_dir() {
        log_builder = log_builder.target(Target::new(TargetKind::Folder {
            path: log_dir,
            file_name: Some("all-set".into()),
        }));
    }

    let result = tauri::Builder::default()
        .plugin(log_builder.build())
        .plugin(tauri_plugin_prevent_default::with_flags(
            PreventDefaultFlags::CONTEXT_MENU
                | PreventDefaultFlags::PRINT
                | PreventDefaultFlags::DOWNLOADS
                | PreventDefaultFlags::FIND
                | PreventDefaultFlags::RELOAD
                | PreventDefaultFlags::SOURCE,
        ))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let mut handled = false;
            for arg in args {
                if arg.len() >= 9 && arg[..9].eq_ignore_ascii_case("allset://") {
                    handle_deep_link_url(app, &arg);
                    handled = true;
                }
            }
            if !handled {
                show_and_focus_main(app);
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        show_and_focus_main(app);
                        let _ = app.emit("allset:quick-capture", ());
                    }
                })
                .build(),
        )
        .setup(|app| {
            let app_data_dir = resolve_writable_app_data_dir(app);
            log::info!(
                "All Set v{} starting; data_dir={}",
                env!("CARGO_PKG_VERSION"),
                app_data_dir.display()
            );
            let _ = infra::notify::ensure_windows_toast_app_id(&app_data_dir);
            let repository = Box::new(SqliteWorkspaceRepository::new(app_data_dir.clone()));
            app.manage(AppState::new(repository));

            if let Err(err) = create_main_window_resilient(app) {
                let is_busy = err.contains("0x800700AA") || err.contains("资源在使用中");
                let user_msg = if is_busy {
                    format!(
                        "无法创建桌面窗口（WebView2 返回 0x800700AA：请求的资源在使用中）。\n\n\
                        常见原因：\n\
                        1. 当前 exe 位于带有「低完整性(Low Mandatory Level)」安全标签的受限目录（例如开发工作区），Windows 会禁止它访问 WebView2 用户数据目录；\n\
                        2. 或有旧的 All Set / WebView2 进程仍在后台占用缓存。\n\n\
                        解决方法：\n\
                        • 推荐直接双击 .msi 安装包安装后，从桌面或开始菜单启动；\n\
                        • 或将 all-set.exe 复制到普通目录（如桌面）后再双击运行。\n\n\
                        技术详情：{err}"
                    )
                } else {
                    format!("无法初始化桌面窗口：\n{err}")
                };
                log::error!("Fatal webview initialization error: {err}");
                write_diagnostic_log(&format!("[All Set fatal webview error] {err}"));
                show_windows_error_box("All Set 无法打开窗口", &user_msg);
                app.handle().exit(1);
                return Ok(());
            }

            // 系统级全局快捷键 Alt+Space（非致命，冲突时静默跳过）
            let quick_shortcut = Shortcut::new(Some(Modifiers::ALT), Code::Space);
            let _ = app.global_shortcut().register(quick_shortcut);

            // 系统托盘常驻菜单（非致命，失败时仅记日志不阻断主窗口启动）
            if let Err(err) = setup_tray(app) {
                log::warn!("Tray setup warning: {err}");
                write_diagnostic_log(&format!("[All Set tray warning] {err}"));
            }

            // 监听 allset:// 深链接
            let deep_link_handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    handle_deep_link_url(&deep_link_handle, url.as_str());
                }
            });

            if let Some(win) = app.get_webview_window("main") {
                let _ = win.restore_state(StateFlags::all());
            }
            show_and_focus_main(app.handle());

            // 冷启动深链接检查：合并 plugin get_current() 与 std::env::args() 并去重
            let mut startup_urls: Vec<String> = Vec::new();
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for url in urls {
                    let s = url.as_str().trim().to_string();
                    if !startup_urls.contains(&s) {
                        startup_urls.push(s);
                    }
                }
            }
            for arg in std::env::args().skip(1) {
                let trimmed = arg.trim();
                if trimmed.len() >= 9
                    && trimmed[..9].eq_ignore_ascii_case("allset://")
                    && !startup_urls.iter().any(|u| u == trimmed)
                {
                    startup_urls.push(trimmed.to_string());
                }
            }
            for url in startup_urls {
                handle_deep_link_url(app.handle(), &url);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.app_handle().save_window_state(StateFlags::all());
                let state = window.state::<AppState>();
                if state.close_to_tray.load(Ordering::Relaxed) {
                    let _ = window.hide();
                    api.prevent_close();
                    if !state.tray_hint_shown.swap(true, Ordering::Relaxed) {
                        let icon_path = state.repository.data_dir().join("all-set-toast-icon.png");
                        let icon_opt = icon_path.exists().then_some(icon_path);
                        let _ = infra::notify::send_os_notification(
                            window.app_handle(),
                            icon_opt,
                            "All Set 已最小化到右下角托盘",
                            "点击托盘图标或按 Alt+Space 可随时唤起",
                        );
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::get_storage_status,
            commands::load_workspace,
            commands::save_workspace,
            commands::clip_webpage,
            commands::fetch_rss_feed,
            commands::run_webdav_sync,
            commands::run_folder_sync,
            commands::list_extension_plugins,
            commands::scaffold_extension_plugin,
            commands::probe_mcp_tools,
            commands::call_mcp_tool,
            commands::run_cli_skill_sync,
            commands::get_local_secrets,
            commands::set_local_secret,
            commands::check_app_update,
            commands::send_native_notification,
            commands::update_tray_status,
            commands::set_close_to_tray,
            commands::get_autostart_enabled,
            commands::set_autostart_enabled,
            commands::search_brain,
            commands::get_meeting_briefing,
            commands::get_mcp_server_config,
            commands::open_external_url,
            commands::open_local_path,
            commands::pick_folder_dialog,
            commands::write_clipboard_text,
            commands::fetch_ical_subscription,
            commands::save_note_attachment,
            commands::read_note_attachment,
            commands::consume_pending_deep_link
        ])
        .run(tauri::generate_context!());

    if let Err(err) = result {
        let msg = format!("[All Set runtime error] {err}");
        log::error!("{msg}");
        write_diagnostic_log(&msg);
        show_windows_error_box("All Set 启动失败", &msg);
    }
}

#[cfg(test)]
mod deep_link_tests {
    use super::{parse_deep_link_action, DeepLinkAction};

    #[test]
    fn parses_quick_capture_and_tabs() {
        assert_eq!(
            parse_deep_link_action("allset://quick"),
            Some(DeepLinkAction::QuickCapture)
        );
        assert_eq!(
            parse_deep_link_action("ALLSET://quick/"),
            Some(DeepLinkAction::QuickCapture)
        );
        assert_eq!(
            parse_deep_link_action("allset://open?tab=vault"),
            Some(DeepLinkAction::Navigate("vault"))
        );
        assert_eq!(
            parse_deep_link_action("allset://open?foo=1&tab=rss"),
            Some(DeepLinkAction::Navigate("rss"))
        );
        assert_eq!(
            parse_deep_link_action("allset://tasks"),
            Some(DeepLinkAction::Navigate("tasks"))
        );
        assert_eq!(
            parse_deep_link_action("allset://notes/"),
            Some(DeepLinkAction::Navigate("notes"))
        );
        assert_eq!(
            parse_deep_link_action("allset://settings"),
            Some(DeepLinkAction::Navigate("settings"))
        );
        assert_eq!(
            parse_deep_link_action("allset://"),
            Some(DeepLinkAction::Focus)
        );
        assert_eq!(
            parse_deep_link_action("https://example.com"),
            None
        );
    }
}
