use crate::domain::{ClippedWebPage, FetchedRssResult, RssArticle};
use crate::error::AppError;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::time::Duration;

fn build_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("All Set/0.2 (+https://allset.app)")
        .build()
        .map_err(|e| AppError::storage(format!("HTTP 客户端初始化失败: {e}")))
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => { in_tag = false; out.push(' '); }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<")
        .replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'")
        .split_whitespace().collect::<Vec<_>>().join(" ")
}

fn floor_char_boundary(s: &str, mut idx: usize) -> usize {
    idx = idx.min(s.len());
    while idx > 0 && !s.is_char_boundary(idx) { idx -= 1; }
    idx
}

fn ceil_char_boundary(s: &str, mut idx: usize) -> usize {
    idx = idx.min(s.len());
    while idx < s.len() && !s.is_char_boundary(idx) { idx += 1; }
    idx
}

fn extract_tag_inner(html: &str, tag: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let start = lower.find(&format!("<{tag}"))?;
    let after = lower[start..].find('>')? + start + 1;
    let end = lower[after..].find(&format!("</{tag}>"))? + after;
    let inner = strip_html_tags(&html[after..end]);
    (!inner.is_empty()).then_some(inner)
}

fn extract_meta_description(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    for key in ["name=\"description\"", "property=\"og:description\"", "name='description'"] {
        let Some(pos) = lower.find(key) else { continue };
        let slice = &html[floor_char_boundary(html, pos.saturating_sub(80))..ceil_char_boundary(html, (pos + 320).min(html.len()))];
        let Some(cpos) = slice.to_ascii_lowercase().find("content=") else { continue };
        let rest = &slice[cpos + 8..];
        let quote = rest.chars().next()?;
        if (quote == '"' || quote == '\'') && rest[1..].find(quote).is_some() {
            let desc = strip_html_tags(&rest[1..1 + rest[1..].find(quote)?]);
            if !desc.is_empty() { return Some(desc); }
        }
    }
    None
}

fn extract_paragraphs(html: &str) -> Vec<String> {
    let lower = html.to_ascii_lowercase();
    let (mut results, mut cursor) = (Vec::new(), 0);
    while let Some(rel) = lower[cursor..].find("<p") {
        let start = cursor + rel;
        let Some(gt) = lower[start..].find('>') else { break };
        let content_start = start + gt + 1;
        let Some(end_rel) = lower[content_start..].find("</p>") else { break };
        let cleaned = strip_html_tags(&html[content_start..content_start + end_rel]);
        if cleaned.chars().count() >= 18 {
            results.push(cleaned);
            if results.len() >= 6 { break; }
        }
        cursor = content_start + end_rel + 4;
    }
    results
}

pub fn clip_html_document(url: &str, html: &str) -> ClippedWebPage {
    ClippedWebPage {
        url: url.to_string(),
        title: extract_tag_inner(html, "title").unwrap_or_else(|| url.to_string()),
        description: extract_meta_description(html).unwrap_or_default(),
        paragraphs: extract_paragraphs(html),
    }
}

pub async fn fetch_and_clip_webpage(url: &str) -> Result<ClippedWebPage, AppError> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(AppError::storage("请输入以 http:// 或 https:// 开头的有效网页链接"));
    }
    let html = build_client()?.get(url).send().await.map_err(|e| AppError::storage(format!("拉取网页失败: {e}")))?
        .text().await.map_err(|e| AppError::storage(format!("读取网页正文失败: {e}")))?;
    Ok(clip_html_document(url, &html))
}

pub fn parse_rss_or_atom(xml: &str, fallback_title: &str) -> FetchedRssResult {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let (mut buf, mut feed_title, mut in_item, mut tag) = (Vec::new(), String::new(), false, String::new());
    let (mut title, mut link, mut pub_date, mut summary, mut items) = (String::new(), String::new(), String::new(), String::new(), Vec::new());

    let extract_href = |e: &quick_xml::events::BytesStart<'_>| -> Option<String> {
        e.attributes().flatten().find(|a| a.key.as_ref() == b"href").and_then(|a| a.unescape_value().ok()).map(|v| v.to_string())
    };
    let local_name = |raw: &[u8]| {
        let s = String::from_utf8_lossy(raw).to_ascii_lowercase();
        s.rsplit(':').next().unwrap_or(&s).to_string()
    };

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = local_name(e.name().as_ref());
                if local == "item" || local == "entry" {
                    in_item = true; title.clear(); link.clear(); pub_date.clear(); summary.clear();
                } else {
                    if in_item && local == "link" { if let Some(h) = extract_href(e) { link = h; } }
                    tag = local;
                }
            }
            Ok(Event::Empty(ref e)) => {
                if in_item && local_name(e.name().as_ref()) == "link" {
                    if let Some(h) = extract_href(e) { link = h; }
                }
            }
            Ok(Event::Text(e)) => if let Ok(txt) = e.unescape() {
                let text = txt.trim();
                if text.is_empty() { continue; }
                if !in_item {
                    if tag == "title" && feed_title.is_empty() { feed_title = text.to_string(); }
                } else {
                    match tag.as_str() {
                        "title" if title.is_empty() => title = strip_html_tags(text),
                        "link" if link.is_empty() => link = text.to_string(),
                        "pubdate" | "published" | "updated" if pub_date.is_empty() => pub_date = text.chars().take(16).collect(),
                        "description" | "summary" | "content" if summary.is_empty() => summary = strip_html_tags(text).chars().take(200).collect(),
                        _ => {}
                    }
                }
            },
            Ok(Event::CData(e)) => {
                let clean = strip_html_tags(&String::from_utf8_lossy(e.as_ref()));
                if in_item {
                    match tag.as_str() {
                        "title" if title.is_empty() => title = clean,
                        "description" | "summary" | "content" if summary.is_empty() => summary = clean.chars().take(200).collect(),
                        _ => {}
                    }
                } else if tag == "title" && feed_title.is_empty() { feed_title = clean; }
            }
            Ok(Event::End(ref e)) => {
                let local = local_name(e.name().as_ref());
                if local == "item" || local == "entry" {
                    if !title.is_empty() {
                        items.push(RssArticle {
                            id: format!("rss-art-{}-{}", items.len() + 1, title.len()),
                            title: title.clone(), link: link.clone(),
                            pub_date: if pub_date.is_empty() { "最新".into() } else { pub_date.clone() },
                            summary: summary.clone(), read: false, saved_note_id: None,
                        });
                    }
                    in_item = false;
                    if items.len() >= 20 { break; }
                }
                tag.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    FetchedRssResult { feed_title: if feed_title.is_empty() { fallback_title.into() } else { feed_title }, items }
}

pub async fn fetch_rss_feed_xml(url: &str) -> Result<FetchedRssResult, AppError> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(AppError::storage("请输入以 http:// 或 https:// 开头的 RSS 订阅地址"));
    }
    let xml = build_client()?.get(url).send().await.map_err(|e| AppError::storage(format!("拉取 RSS 订阅源失败: {e}")))?
        .text().await.map_err(|e| AppError::storage(format!("读取 RSS 内容失败: {e}")))?;
    Ok(parse_rss_or_atom(&xml, url))
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub notes: String,
}

fn compare_semver(a: &str, b: &str) -> std::cmp::Ordering {
    let parse = |s: &str| s.trim().trim_start_matches('v').split('.').map(|p| p.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>();
    let (va, vb) = (parse(a), parse(b));
    (0..va.len().max(vb.len())).find_map(|i| {
        let ord = va.get(i).copied().unwrap_or(0).cmp(&vb.get(i).copied().unwrap_or(0));
        (ord != std::cmp::Ordering::Equal).then_some(ord)
    }).unwrap_or(std::cmp::Ordering::Equal)
}

pub async fn check_github_latest_release() -> Result<AppUpdateInfo, AppError> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let resp = build_client()?.get("https://api.github.com/repos/T-Bye/all-set/releases/latest")
        .header("Accept", "application/vnd.github+json").send().await.map_err(|e| AppError::storage(format!("检查更新失败: {e}")))?;
    if resp.status().as_u16() == 404 {
        return Ok(AppUpdateInfo { current_version: current.clone(), latest_version: current, has_update: false, release_url: "https://github.com/T-Bye/all-set/releases".into(), notes: "当前已是最新版本".into() });
    }
    let val: serde_json::Value = serde_json::from_str(&resp.text().await.map_err(|e| AppError::storage(format!("读取版本信息失败: {e}")))?)
        .map_err(|e| AppError::storage(format!("解析版本 JSON 失败: {e}")))?;
    let latest_clean = val.get("tag_name").and_then(|v| v.as_str()).unwrap_or(&current).trim_start_matches('v').to_string();
    Ok(AppUpdateInfo {
        has_update: compare_semver(&latest_clean, &current) == std::cmp::Ordering::Greater,
        current_version: current,
        latest_version: latest_clean,
        release_url: val.get("html_url").and_then(|v| v.as_str()).unwrap_or("https://github.com/T-Bye/all-set/releases").into(),
        notes: val.get("body").and_then(|v| v.as_str()).unwrap_or("").chars().take(240).collect(),
    })
}

const MAX_ICAL_BYTES: usize = 5 * 1024 * 1024;

pub fn normalize_ical_url(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::storage("iCal 订阅地址不能为空"));
    }
    let normalized = if trimmed.len() >= 9 && trimmed[..9].eq_ignore_ascii_case("webcal://") {
        format!("https://{}", &trimmed[9..])
    } else if trimmed.len() >= 10 && trimmed[..10].eq_ignore_ascii_case("webcals://") {
        format!("https://{}", &trimmed[10..])
    } else {
        trimmed.to_string()
    };

    let lower = normalized.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err(AppError::storage(
            "仅支持 http://、https:// 或 webcal:// 协议的日历订阅地址",
        ));
    }
    Ok(normalized)
}

pub async fn fetch_ical_feed_text(url: &str) -> Result<String, AppError> {
    let normalized = normalize_ical_url(url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("All Set/0.3 (+https://allset.app)")
        .build()
        .map_err(|e| AppError::storage(format!("HTTP 客户端初始化失败: {e}")))?;

    let mut resp = client
        .get(&normalized)
        .header("Accept", "text/calendar, text/plain;q=0.9, */*;q=0.8")
        .send()
        .await
        .map_err(|e| AppError::storage(format!("拉取日历订阅失败: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::storage(format!(
            "日历订阅服务器返回 HTTP {}",
            resp.status().as_u16()
        )));
    }
    if let Some(len) = resp.content_length() {
        if len as usize > MAX_ICAL_BYTES {
            return Err(AppError::storage("日历订阅文件超过 5MB 上限"));
        }
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| AppError::storage(format!("读取日历订阅内容失败: {e}")))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_ICAL_BYTES {
            return Err(AppError::storage("日历订阅文件超过 5MB 上限"));
        }
        bytes.extend_from_slice(&chunk);
    }

    let text = String::from_utf8(bytes)
        .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
    if text.trim().is_empty() {
        return Err(AppError::storage("日历订阅内容为空"));
    }
    Ok(text)
}

#[cfg(test)]
mod ical_tests {
    use super::normalize_ical_url;

    #[test]
    fn normalizes_webcal_and_validates_schemes() {
        assert_eq!(
            normalize_ical_url("webcal://calendar.example.com/feed.ics").unwrap(),
            "https://calendar.example.com/feed.ics"
        );
        assert_eq!(
            normalize_ical_url("WEBCAL://calendar.example.com/a?b=1").unwrap(),
            "https://calendar.example.com/a?b=1"
        );
        assert_eq!(
            normalize_ical_url("https://calendar.example.com/feed.ics").unwrap(),
            "https://calendar.example.com/feed.ics"
        );
        assert!(normalize_ical_url("file:///etc/passwd").is_err());
        assert!(normalize_ical_url("javascript:alert(1)").is_err());
        assert!(normalize_ical_url("   ").is_err());
    }
}
