pub mod commands;
pub mod domain;
pub mod error;
pub mod infra;
pub mod state;

use infra::storage::SqliteWorkspaceRepository;
use state::AppState;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn show_and_focus_main(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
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
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let repository = Box::new(SqliteWorkspaceRepository::new(app_data_dir));
            app.manage(AppState::new(repository));

            // 系统级全局快捷键 Alt+Space
            let quick_shortcut = Shortcut::new(Some(Modifiers::ALT), Code::Space);
            let _ = app.global_shortcut().register(quick_shortcut);

            // 系统托盘常驻菜单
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
            let _ = tray_builder.build(app);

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
            commands::run_cli_skill_sync
        ])
        .run(tauri::generate_context!())
        .expect("error while running All Set");
}
