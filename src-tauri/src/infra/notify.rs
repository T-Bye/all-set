use crate::error::AppError;
use std::process::Command;
use std::thread;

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

/// Build the Windows WinRT Toast Notification PowerShell script (safe XML-escaped).
#[cfg(any(target_os = "windows", test))]
fn build_windows_toast_script(title: &str, body: &str) -> String {
    let t = escape_xml(title).replace('\'', "''");
    let b = escape_xml(body).replace('\'', "''");
    format!(
        "$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]; \
         $null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]; \
         $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; \
         $xml.LoadXml('<toast><visual><binding template=\"ToastGeneric\"><text>{t}</text><text>{b}</text></binding></visual></toast>'); \
         $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
         [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('All Set').Show($toast)"
    )
}

/// Dispatch a real OS-level native desktop notification without blocking the UI thread.
pub fn send_os_notification(title: &str, body: &str) -> Result<(), AppError> {
    let clean_title = title.trim().chars().take(120).collect::<String>();
    let clean_body = body.trim().chars().take(280).collect::<String>();
    if clean_title.is_empty() && clean_body.is_empty() {
        return Ok(());
    }

    thread::spawn(move || {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let script = build_windows_toast_script(&clean_title, &clean_body);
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
            let _ = Command::new("notify-send")
                .args([&clean_title, &clean_body])
                .status();
        }
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_xml_special_chars_in_windows_toast_script() {
        let script = build_windows_toast_script(
            "All Set <提醒> & \"会议\"",
            "14:00 '方案评审' > 提前 10 分钟",
        );
        assert!(script.contains("&lt;提醒&gt; &amp; &quot;会议&quot;"));
        assert!(script.contains("&apos;方案评审&apos; &gt;"));
        assert!(script.contains("CreateToastNotifier('All Set')"));
    }
}
