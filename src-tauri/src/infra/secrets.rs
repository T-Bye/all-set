use crate::error::AppError;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const KEYRING_SERVICE: &str = "com.allset.planner";
const KEYRING_USER: &str = "local-secrets";

/// 本机独占密钥库：优先存放于 OS 原生凭据管理器（Windows Credential Manager / macOS Keychain / Linux Secret Service），
/// 不可用或测试环境下平滑回退至 `app_data_dir/local-secrets.json`。
/// 严禁进入 SQLite 工作区快照、WebDAV / 云同步载荷或 JSON 导出备份。
fn secrets_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("local-secrets.json")
}

fn use_os_keyring(app_data_dir: &Path) -> bool {
    if cfg!(test) || std::env::var_os("ALLSET_DISABLE_KEYRING").is_some() {
        return false;
    }
    if app_data_dir
        .components()
        .any(|c| c.as_os_str() == "test-tmp")
    {
        return false;
    }
    true
}

trait SecretStoreBackend {
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, value: &str) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

struct OsKeyringBackend;

impl SecretStoreBackend for OsKeyringBackend {
    fn get(&self) -> Result<Option<String>, String> {
        let entry =
            keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn set(&self, value: &str) -> Result<(), String> {
        let entry =
            keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
        entry.set_password(value).map_err(|e| e.to_string())
    }

    fn delete(&self) -> Result<(), String> {
        let entry =
            keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

fn load_legacy_file(app_data_dir: &Path) -> Result<HashMap<String, String>, AppError> {
    let path = secrets_path(app_data_dir);
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read_to_string(&path)
        .map_err(|e| AppError::storage(format!("读取本机密钥库失败: {e}")))?;
    let parsed = serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default();
    Ok(parsed)
}

fn save_legacy_file(app_data_dir: &Path, map: &HashMap<String, String>) -> Result<(), AppError> {
    fs::create_dir_all(app_data_dir)
        .map_err(|e| AppError::storage(format!("创建应用数据目录失败: {e}")))?;
    let serialized = serde_json::to_string_pretty(map)
        .map_err(|e| AppError::storage(format!("序列化密钥库失败: {e}")))?;
    let path = secrets_path(app_data_dir);
    fs::write(&path, serialized)
        .map_err(|e| AppError::storage(format!("写入本机密钥库失败: {e}")))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }

    Ok(())
}

fn load_with_backend(
    app_data_dir: &Path,
    backend: Option<&dyn SecretStoreBackend>,
) -> Result<HashMap<String, String>, AppError> {
    if let Some(kr) = backend {
        match kr.get() {
            Ok(Some(raw)) => {
                let parsed =
                    serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default();
                return Ok(parsed);
            }
            Ok(None) => {
                let legacy_path = secrets_path(app_data_dir);
                if !legacy_path.exists() {
                    return Ok(HashMap::new());
                }
                let legacy = load_legacy_file(app_data_dir)?;
                if legacy.is_empty() {
                    let _ = fs::remove_file(&legacy_path);
                    return Ok(legacy);
                }
                if let Ok(serialized) = serde_json::to_string(&legacy) {
                    match kr.set(&serialized) {
                        Ok(()) => {
                            let _ = fs::remove_file(&legacy_path);
                            log::info!("Migrated legacy local-secrets.json into OS keyring");
                        }
                        Err(err) => {
                            log::warn!(
                                "Failed to migrate legacy local-secrets.json into OS keyring: {err}"
                            );
                        }
                    }
                }
                return Ok(legacy);
            }
            Err(err) => {
                log::warn!("OS keyring unavailable on load, falling back to local file: {err}");
            }
        }
    }
    load_legacy_file(app_data_dir)
}

fn save_with_backend(
    app_data_dir: &Path,
    key: &str,
    value: &str,
    backend: Option<&dyn SecretStoreBackend>,
) -> Result<HashMap<String, String>, AppError> {
    let mut map = load_with_backend(app_data_dir, backend)?;
    let clean_key = key.trim();
    if clean_key.is_empty() {
        return Ok(map);
    }
    if value.trim().is_empty() {
        map.remove(clean_key);
    } else {
        map.insert(clean_key.to_string(), value.to_string());
    }

    if let Some(kr) = backend {
        let keyring_res = if map.is_empty() {
            kr.delete()
        } else {
            let serialized = serde_json::to_string(&map)
                .map_err(|e| AppError::storage(format!("序列化密钥库失败: {e}")))?;
            kr.set(&serialized)
        };
        match keyring_res {
            Ok(()) => {
                let legacy_path = secrets_path(app_data_dir);
                if legacy_path.exists() {
                    let _ = fs::remove_file(&legacy_path);
                }
                return Ok(map);
            }
            Err(err) => {
                log::warn!("OS keyring unavailable on save, falling back to local file: {err}");
            }
        }
    }

    save_legacy_file(app_data_dir, &map)?;
    Ok(map)
}

pub fn load_local_secrets(app_data_dir: &Path) -> Result<HashMap<String, String>, AppError> {
    let kr = OsKeyringBackend;
    let backend: Option<&dyn SecretStoreBackend> = if use_os_keyring(app_data_dir) {
        Some(&kr)
    } else {
        None
    };
    load_with_backend(app_data_dir, backend)
}

pub fn save_local_secret(
    app_data_dir: &Path,
    key: &str,
    value: &str,
) -> Result<HashMap<String, String>, AppError> {
    let kr = OsKeyringBackend;
    let backend: Option<&dyn SecretStoreBackend> = if use_os_keyring(app_data_dir) {
        Some(&kr)
    } else {
        None
    };
    save_with_backend(app_data_dir, key, value, backend)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct MemoryKeyring {
        slot: RefCell<Option<String>>,
        fail: bool,
    }

    impl MemoryKeyring {
        fn working() -> Self {
            Self {
                slot: RefCell::new(None),
                fail: false,
            }
        }

        fn failing() -> Self {
            Self {
                slot: RefCell::new(None),
                fail: true,
            }
        }
    }

    impl SecretStoreBackend for MemoryKeyring {
        fn get(&self) -> Result<Option<String>, String> {
            if self.fail {
                return Err("keyring unavailable".into());
            }
            Ok(self.slot.borrow().clone())
        }

        fn set(&self, value: &str) -> Result<(), String> {
            if self.fail {
                return Err("keyring unavailable".into());
            }
            *self.slot.borrow_mut() = Some(value.to_string());
            Ok(())
        }

        fn delete(&self) -> Result<(), String> {
            if self.fail {
                return Err("keyring unavailable".into());
            }
            *self.slot.borrow_mut() = None;
            Ok(())
        }
    }

    #[test]
    fn roundtrip_local_secrets_and_delete_empty() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("secrets_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);

        save_local_secret(&dir, "webdav_password", "s3cr3t").unwrap();
        let loaded = load_local_secrets(&dir).unwrap();
        assert_eq!(
            loaded.get("webdav_password").map(String::as_str),
            Some("s3cr3t")
        );

        save_local_secret(&dir, "webdav_password", "").unwrap();
        let after = load_local_secrets(&dir).unwrap();
        assert!(!after.contains_key("webdav_password"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn migrates_legacy_file_to_keyring_and_removes_plaintext() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("secrets_migrate_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let legacy_path = secrets_path(&dir);
        fs::write(&legacy_path, r#"{"cloud_token":"tok_abc"}"#).unwrap();

        let kr = MemoryKeyring::working();
        let loaded = load_with_backend(&dir, Some(&kr)).unwrap();
        assert_eq!(loaded.get("cloud_token").map(String::as_str), Some("tok_abc"));
        assert!(
            !legacy_path.exists(),
            "plaintext local-secrets.json should be removed after migration"
        );
        assert!(kr.slot.borrow().is_some());

        // Clearing last key deletes keyring entry cleanly
        let after = save_with_backend(&dir, "cloud_token", "", Some(&kr)).unwrap();
        assert!(after.is_empty());
        assert!(kr.slot.borrow().is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn falls_back_to_file_when_keyring_unavailable() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("secrets_fallback_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);

        let kr = MemoryKeyring::failing();
        save_with_backend(&dir, "webdav_password", "fallback_pw", Some(&kr)).unwrap();
        assert!(secrets_path(&dir).exists());

        let loaded = load_with_backend(&dir, Some(&kr)).unwrap();
        assert_eq!(
            loaded.get("webdav_password").map(String::as_str),
            Some("fallback_pw")
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
