use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

const MAX_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;
const ATTACHMENTS_DIR_NAME: &str = "attachments";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedAttachment {
    pub id: String,
    pub relative_path: String,
    pub mime_type: String,
    pub size: usize,
}

fn mime_to_ext(mime_type: &str) -> Result<(&'static str, &'static str), String> {
    let clean = mime_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match clean.as_str() {
        "image/png" => Ok(("png", "image/png")),
        "image/jpeg" | "image/jpg" => Ok(("jpg", "image/jpeg")),
        "image/webp" => Ok(("webp", "image/webp")),
        "image/gif" => Ok(("gif", "image/gif")),
        other => Err(format!("不支持的图片格式: {other}")),
    }
}

fn ext_to_mime(ext: &str) -> Result<&'static str, String> {
    match ext.to_ascii_lowercase().as_str() {
        "png" => Ok("image/png"),
        "jpg" | "jpeg" => Ok("image/jpeg"),
        "webp" => Ok("image/webp"),
        "gif" => Ok("image/gif"),
        other => Err(format!("不支持的附件扩展名: {other}")),
    }
}

fn fnv1a_64_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn decode_base64_value(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let trimmed = input.trim();
    let payload = if let Some(rest) = trimmed.strip_prefix("data:") {
        match rest.find(";base64,") {
            Some(idx) => &rest[idx + 8..],
            None => return Err("无效的 Data URL Base64 格式".into()),
        }
    } else {
        trimmed
    };

    let filtered: Vec<u8> = payload
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if filtered.is_empty() {
        return Err("附件内容为空".into());
    }
    if filtered.len() % 4 != 0 {
        return Err("Base64 长度无效".into());
    }
    let estimated = (filtered.len() / 4) * 3;
    if estimated > MAX_ATTACHMENT_BYTES + 3 {
        return Err("图片附件超过 10MB 上限".into());
    }

    let mut out = Vec::with_capacity(estimated);
    let total_chunks = filtered.len() / 4;
    for idx in 0..total_chunks {
        let base = idx * 4;
        let is_last = idx + 1 == total_chunks;
        let v0 = decode_base64_value(filtered[base])
            .ok_or_else(|| "Base64 包含非法字符".to_string())?;
        let v1 = decode_base64_value(filtered[base + 1])
            .ok_or_else(|| "Base64 包含非法字符".to_string())?;
        out.push((v0 << 2) | (v1 >> 4));

        if filtered[base + 2] == b'=' {
            if !is_last || filtered[base + 3] != b'=' {
                return Err("Base64 填充无效".into());
            }
            break;
        }
        let v2 = decode_base64_value(filtered[base + 2])
            .ok_or_else(|| "Base64 包含非法字符".to_string())?;
        out.push((v1 << 4) | (v2 >> 2));

        if filtered[base + 3] == b'=' {
            if !is_last {
                return Err("Base64 填充无效".into());
            }
            break;
        }
        let v3 = decode_base64_value(filtered[base + 3])
            .ok_or_else(|| "Base64 包含非法字符".to_string())?;
        out.push((v2 << 6) | v3);
    }

    if out.is_empty() {
        return Err("附件内容为空".into());
    }
    if out.len() > MAX_ATTACHMENT_BYTES {
        return Err("图片附件超过 10MB 上限".into());
    }
    Ok(out)
}

pub fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0];
        let b1 = *chunk.get(1).unwrap_or(&0);
        let b2 = *chunk.get(2).unwrap_or(&0);

        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub fn save_attachment(
    data_dir: &Path,
    data_base64: &str,
    mime_type: &str,
    _original_name: Option<&str>,
) -> Result<SavedAttachment, String> {
    let (ext, canonical_mime) = mime_to_ext(mime_type)?;
    let bytes = decode_base64(data_base64)?;
    let id = fnv1a_64_hex(&bytes);
    let filename = format!("{id}.{ext}");
    let relative_path = format!("{ATTACHMENTS_DIR_NAME}/{filename}");

    let attachments_dir = data_dir.join(ATTACHMENTS_DIR_NAME);
    fs::create_dir_all(&attachments_dir)
        .map_err(|e| format!("创建附件目录失败: {e}"))?;

    let full_path = attachments_dir.join(&filename);
    if !full_path.exists() {
        fs::write(&full_path, &bytes).map_err(|e| format!("写入附件失败: {e}"))?;
    }

    Ok(SavedAttachment {
        id,
        relative_path,
        mime_type: canonical_mime.to_string(),
        size: bytes.len(),
    })
}

pub fn read_attachment_data_url(data_dir: &Path, relative_path: &str) -> Result<String, String> {
    let clean = relative_path.trim();
    if clean.contains('\\') || clean.contains('\0') || clean.contains("..") {
        return Err("非法的附件路径".into());
    }
    let Some(filename) = clean.strip_prefix("attachments/") else {
        return Err("仅允许读取 attachments/ 目录内的附件".into());
    };
    if filename.is_empty() || filename.contains('/') || filename.contains(':') {
        return Err("非法的附件文件名".into());
    }
    if !filename
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
    {
        return Err("附件文件名包含非法字符".into());
    }

    let (_, ext) = filename
        .rsplit_once('.')
        .ok_or_else(|| "附件缺少有效扩展名".to_string())?;
    let mime = ext_to_mime(ext)?;

    let attachments_dir = data_dir.join(ATTACHMENTS_DIR_NAME);
    let target = attachments_dir.join(filename);
    if !target.is_file() {
        return Err("附件不存在".into());
    }

    let canonical_dir = fs::canonicalize(&attachments_dir)
        .map_err(|e| format!("无法定位附件目录: {e}"))?;
    let canonical_target =
        fs::canonicalize(&target).map_err(|e| format!("无法定位附件文件: {e}"))?;
    if !canonical_target.starts_with(&canonical_dir) {
        return Err("拒绝越界访问附件路径".into());
    }

    let metadata = fs::metadata(&canonical_target).map_err(|e| format!("读取附件元数据失败: {e}"))?;
    if metadata.len() as usize > MAX_ATTACHMENT_BYTES {
        return Err("图片附件超过 10MB 上限".into());
    }

    let bytes = fs::read(&canonical_target).map_err(|e| format!("读取附件失败: {e}"))?;
    Ok(format!("data:{mime};base64,{}", encode_base64(&bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn tmp_dir(label: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("{label}_{}", std::process::id()))
    }

    #[test]
    fn saves_and_reads_attachment_roundtrip_and_deduplicates() {
        let dir = tmp_dir("attachments_roundtrip");
        let _ = fs::remove_dir_all(&dir);

        // Minimal valid 1x1 PNG bytes
        let png_bytes: &[u8] = &[
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
        ];
        let b64 = encode_base64(png_bytes);

        let saved = save_attachment(&dir, &b64, "image/png", Some("shot.png")).unwrap();
        assert!(saved.relative_path.starts_with("attachments/"));
        assert!(saved.relative_path.ends_with(".png"));
        assert_eq!(saved.mime_type, "image/png");
        assert_eq!(saved.size, png_bytes.len());

        // Data URL prefix also accepted & deduplicates to same path
        let saved2 = save_attachment(
            &dir,
            &format!("data:image/png;base64,{b64}"),
            "image/png",
            None,
        )
        .unwrap();
        assert_eq!(saved2, saved);

        let read_back = read_attachment_data_url(&dir, &saved.relative_path).unwrap();
        assert_eq!(read_back, format!("data:image/png;base64,{b64}"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_disallowed_mime_and_path_traversal() {
        let dir = tmp_dir("attachments_security");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("attachments")).unwrap();
        fs::write(dir.join("secret.txt"), "top-secret").unwrap();

        let b64 = encode_base64(b"<svg onload=alert(1)>");
        assert!(save_attachment(&dir, &b64, "image/svg+xml", None).is_err());
        assert!(save_attachment(&dir, &b64, "text/html", None).is_err());

        for malicious in [
            "../secret.txt",
            "attachments/../secret.txt",
            "attachments/..\\secret.txt",
            "attachments\\foo.png",
            "/etc/passwd",
            "C:\\Windows\\win.ini",
            "attachments/nested/foo.png",
            "attachments/evil.svg",
            "attachments/..png",
            "",
        ] {
            assert!(
                read_attachment_data_url(&dir, malicious).is_err(),
                "path should be rejected: {malicious}"
            );
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
