use crate::error::AppError;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

/// 本机独占密钥库（存放于 app_data_dir/local-secrets.json），
/// 严禁进入 SQLite 工作区快照、WebDAV / 云同步载荷或 JSON 导出备份。
fn secrets_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("local-secrets.json")
}

pub fn load_local_secrets(app_data_dir: &Path) -> Result<HashMap<String, String>, AppError> {
    let path = secrets_path(app_data_dir);
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read_to_string(&path)
        .map_err(|e| AppError::storage(format!("读取本机密钥库失败: {e}")))?;
    let parsed = serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default();
    Ok(parsed)
}

pub fn save_local_secret(
    app_data_dir: &Path,
    key: &str,
    value: &str,
) -> Result<HashMap<String, String>, AppError> {
    fs::create_dir_all(app_data_dir)
        .map_err(|e| AppError::storage(format!("创建应用数据目录失败: {e}")))?;
    let mut map = load_local_secrets(app_data_dir)?;
    let clean_key = key.trim();
    if clean_key.is_empty() {
        return Ok(map);
    }
    if value.trim().is_empty() {
        map.remove(clean_key);
    } else {
        map.insert(clean_key.to_string(), value.to_string());
    }
    let serialized = serde_json::to_string_pretty(&map)
        .map_err(|e| AppError::storage(format!("序列化密钥库失败: {e}")))?;
    let path = secrets_path(app_data_dir);
    fs::write(&path, serialized)
        .map_err(|e| AppError::storage(format!("写入本机密钥库失败: {e}")))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }

    Ok(map)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_local_secrets_and_delete_empty() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("secrets_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);

        save_local_secret(&dir, "webdav_password", "s3cr3t").unwrap();
        let loaded = load_local_secrets(&dir).unwrap();
        assert_eq!(loaded.get("webdav_password").map(String::as_str), Some("s3cr3t"));

        save_local_secret(&dir, "webdav_password", "").unwrap();
        let after = load_local_secrets(&dir).unwrap();
        assert!(!after.contains_key("webdav_password"));

        let _ = fs::remove_dir_all(&dir);
    }
}
