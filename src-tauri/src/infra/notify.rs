use crate::error::AppError;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

pub const WINDOWS_APP_USER_MODEL_ID: &str = "com.allset.planner";
const TOAST_ICON_BYTES: &[u8] = include_bytes!("../../icons/128x128.png");

pub fn escape_xml(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        let cp = ch as u32;
        if !(cp == 0x09 || cp == 0x0A || cp == 0x0D || cp >= 0x20) {
            continue;
        }
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Persist the embedded PaperSwift PNG icon and register HKCU AppUserModelId on Windows
/// so native Windows 10/11 Notification Center toasts always show "All Set" + our origami bird icon,
/// even when running portable all-set.exe without an MSI Start Menu shortcut.
pub fn ensure_windows_toast_app_id(app_data_dir: &Path) -> Option<PathBuf> {
    let icon_path = app_data_dir.join("all-set-toast-icon.png");
    let needs_write = fs::metadata(&icon_path)
        .map(|m| m.len() != TOAST_ICON_BYTES.len() as u64)
        .unwrap_or(true);
    if needs_write {
        let _ = fs::create_dir_all(app_data_dir);
        let _ = fs::write(&icon_path, TOAST_ICON_BYTES);
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let reg_key = format!(r"HKCU\Software\Classes\AppUserModelId\{WINDOWS_APP_USER_MODEL_ID}");
        let icon_str = icon_path.to_string_lossy().to_string();
        for (name, value) in [
            ("DisplayName", "All Set"),
            ("IconUri", icon_str.as_str()),
            ("IconBackgroundColor", "FFF8F6F3"),
        ] {
            let _ = Command::new("reg")
                .args(["add", &reg_key, "/v", name, "/t", "REG_SZ", "/d", value, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
    }

    Some(icon_path)
}

/// Build the Windows WinRT Toast Notification PowerShell fallback script (safe XML-escaped).
#[cfg(any(target_os = "windows", test))]
fn build_windows_toast_script(title: &str, body: &str, icon_path: Option<&Path>) -> String {
    let t = escape_xml(title).replace('\'', "''");
    let b = escape_xml(body).replace('\'', "''");
    let image_xml = icon_path
        .map(|p| {
            let normalized = p.to_string_lossy().replace('\\', "/");
            let uri = escape_xml(&format!("file:///{normalized}")).replace('\'', "''");
            format!("<image placement=\"appLogoOverride\" hint-crop=\"circle\" src=\"{uri}\"/>")
        })
        .unwrap_or_default();
    format!(
        "$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]; \
         $null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]; \
         $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; \
         $xml.LoadXml('<toast><visual><binding template=\"ToastGeneric\">{image_xml}<text>{t}</text><text>{b}</text></binding></visual></toast>'); \
         $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
         [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{WINDOWS_APP_USER_MODEL_ID}').Show($toast)"
    )
}

/// Dispatch a real OS-level native desktop notification without blocking the UI thread.
/// Uses native `tauri-plugin-notification` first, with a verified OS fallback if unavailable.
pub fn send_os_notification(
    app: &AppHandle,
    icon_path: Option<PathBuf>,
    title: &str,
    body: &str,
) -> Result<(), AppError> {
    let clean_title = title.trim().chars().take(120).collect::<String>();
    let clean_body = body.trim().chars().take(280).collect::<String>();
    if clean_title.is_empty() && clean_body.is_empty() {
        return Ok(());
    }

    // 1. Primary path: native Tauri notification plugin (instant WinRT / UNUserNotificationCenter / D-Bus)
    if app
        .notification()
        .builder()
        .title(&clean_title)
        .body(&clean_body)
        .show()
        .is_ok()
    {
        return Ok(());
    }

    // 2. Fallback path: OS native script using registered AppUserModelId & PaperSwift icon
    thread::spawn(move || {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let script =
                build_windows_toast_script(&clean_title, &clean_body, icon_path.as_deref());
            let _ = Command::new("powershell")
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-Command",
                    &script,
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
        #[cfg(target_os = "macos")]
        {
            let _ = icon_path;
            let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
            let script = format!(
                "display notification \"{}\" with title \"{}\"",
                esc(&clean_body),
                esc(&clean_title)
            );
            let _ = Command::new("osascript").args(["-e", &script]).status();
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            let mut cmd = Command::new("notify-send");
            if let Some(icon) = icon_path.as_deref() {
                cmd.args(["-i", &icon.to_string_lossy()]);
            }
            let _ = cmd.args([&clean_title, &clean_body]).status();
        }
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_xml_special_chars_in_windows_toast_script() {
        let icon = PathBuf::from(r"C:\Users\demo\all-set-toast-icon.png");
        let script = build_windows_toast_script(
            "All Set <提醒> & \"会议\"",
            "14:00 '方案评审' > 提前 10 分钟",
            Some(&icon),
        );
        assert!(script.contains("&lt;提醒&gt; &amp; &quot;会议&quot;"));
        assert!(script.contains("&apos;方案评审&apos; &gt;"));
        assert!(script.contains("CreateToastNotifier('com.allset.planner')"));
        assert!(script.contains("appLogoOverride"));
        assert!(script.contains("file:///C:/Users/demo/all-set-toast-icon.png"));
    }
}
