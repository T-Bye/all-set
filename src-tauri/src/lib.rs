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
    Emitter, Manager, WindowEvent,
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
    let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &quick_item, &quit_item])?;

    let mut tray_builder = TrayIconBuilder::with_id("allset-tray")
        .menu(&menu)
        .tooltip("All Set")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_and_focus_main(app),
            "quick" => {
                show_and_focus_main(app);
                let _ = app.emit("allset:quick-capture", ());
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
            let app_data_dir = app.path().app_data_dir().unwrap_or_else(|_| {
                std::env::current_exe()
                    .ok()
                    .and_then(|p| p.parent().map(|d| d.join("all-set-data")))
                    .unwrap_or_else(|| PathBuf::from(".all-set-data"))
            });
            let repository = Box::new(SqliteWorkspaceRepository::new(app_data_dir));
            app.manage(AppState::new(repository));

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
            commands::send_native_notification
        ])
        .run(tauri::generate_context!());

    if let Err(err) = result {
        let msg = format!("[All Set runtime error] {err}");
        write_diagnostic_log(&msg);
        show_windows_error_box("All Set 启动失败", &msg);
    }
}
