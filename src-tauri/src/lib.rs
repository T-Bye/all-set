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
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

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

fn setup_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let open_item = MenuItem::with_id(app, "open", "打开 All Set", true, None::<&str>)?;
    let quick_item =
        MenuItem::with_id(app, "quick", "快速记录 (Alt+Space)", true, None::<&str>)?;
    let update_item = MenuItem::with_id(app, "check_update", "检查更新", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &quick_item, &update_item, &quit_item])?;

    let mut tray_builder = TrayIconBuilder::with_id("allset-tray")
        .menu(&menu)
        .tooltip("All Set")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_and_focus_main(app),
            "quick" => {
                show_and_focus_main(app);
                let _ = app.emit("allset:quick-capture", ());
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
                show_and_focus_main(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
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

    let result = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_and_focus_main(app);
        }))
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
            let repository = Box::new(SqliteWorkspaceRepository::new(app_data_dir));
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
                write_diagnostic_log(&format!("[All Set tray warning] {err}"));
            }

            show_and_focus_main(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            // 关闭窗口时隐藏到系统托盘常驻，不中断后台
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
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
            commands::search_brain,
            commands::get_meeting_briefing,
            commands::get_mcp_server_config
        ])
        .run(tauri::generate_context!());

    if let Err(err) = result {
        let msg = format!("[All Set runtime error] {err}");
        write_diagnostic_log(&msg);
        show_windows_error_box("All Set 启动失败", &msg);
    }
}
