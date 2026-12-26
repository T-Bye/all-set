use crate::domain::{ClippedWebPage, FetchedRssResult, RssArticle};
use crate::error::AppError;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::time::Duration;

fn build_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("All Set/0.1 (+https://allset.app)")
        .build()
        .map_err(|e| AppError::storage(format!("HTTP 客户端初始化失败: {e}")))
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn extract_tag_inner(html: &str, tag: &str) -> Option<String> {
    let lower = html.to_lowercase();
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let start = lower.find(&open)?;
    let after_open = lower[start..].find('>')? + start + 1;
    let end = lower[after_open..].find(&close)? + after_open;
    let inner = strip_html_tags(&html[after_open..end]);
    if inner.is_empty() { None } else { Some(inner) }
}

fn extract_meta_description(html: &str) -> Option<String> {
    let lower = html.to_lowercase();
    for key in ["name=\"description\"", "property=\"og:description\"", "name='description'"] {
        if let Some(pos) = lower.find(key) {
            let slice = &html[pos.saturating_sub(80)..(pos + 320).min(html.len())];
            if let Some(cpos) = slice.to_lowercase().find("content=") {
                let rest = &slice[cpos + 8..];
                let quote = rest.chars().next()?;
                if quote == '"' || quote == '\'' {
                    if let Some(end) = rest[1..].find(quote) {
                        let desc = strip_html_tags(&rest[1..1 + end]);
                        if !desc.is_empty() {
                            return Some(desc);
                        }
                    }
                }
            }
        }
    }
    None
}

fn extract_paragraphs(html: &str) -> Vec<String> {
    let lower = html.to_lowercase();
    let mut results = Vec::new();
    let mut cursor = 0;
    while let Some(rel_start) = lower[cursor..].find("<p") {
        let start = cursor + rel_start;
        let Some(gt_rel) = lower[start..].find('>') else { break };
        let content_start = start + gt_rel + 1;
        let Some(end_rel) = lower[content_start..].find("</p>") else { break };
        let content_end = content_start + end_rel;
        let cleaned = strip_html_tags(&html[content_start..content_end]);
        if cleaned.chars().count() >= 18 {
            results.push(cleaned);
            if results.len() >= 6 {
                break;
            }
        }
        cursor = content_end + 4;
    }
    results
}

pub async fn fetch_and_clip_webpage(url: &str) -> Result<ClippedWebPage, AppError> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(AppError::storage("请输入以 http:// 或 https:// 开头的有效网页链接"));
    }
    let client = build_client()?;
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| AppError::storage(format!("拉取网页失败: {e}")))?;
    let html = resp
        .text()
        .await
        .map_err(|e| AppError::storage(format!("读取网页正文失败: {e}")))?;

    let title = extract_tag_inner(&html, "title").unwrap_or_else(|| url.to_string());
    let description = extract_meta_description(&html).unwrap_or_default();
    let paragraphs = extract_paragraphs(&html);

    Ok(ClippedWebPage {
        url: url.to_string(),
        title,
        description,
        paragraphs,
    })
}

pub fn parse_rss_or_atom(xml: &str, fallback_title: &str) -> FetchedRssResult {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut buf = Vec::new();
    let mut feed_title = String::new();
    let mut in_item = false;
    let mut current_tag = String::new();

    let mut title = String::new();
    let mut link = String::new();
    let mut pub_date = String::new();
    let mut summary = String::new();
    let mut items: Vec<RssArticle> = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                let local = name.rsplit(':').next().unwrap_or(&name).to_string();
                if local == "item" || local == "entry" {
                    in_item = true;
                    title.clear();
                    link.clear();
                    pub_date.clear();
                    summary.clear();
                } else if in_item && local == "link" {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"href" {
                            if let Ok(val) = attr.unescape_value() {
                                link = val.to_string();
                            }
                        }
                    }
                    current_tag = local;
                } else {
                    current_tag = local;
                }
            }
            Ok(Event::Empty(ref e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                let local = name.rsplit(':').next().unwrap_or(&name);
                if in_item && local == "link" {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"href" {
                            if let Ok(val) = attr.unescape_value() {
                                link = val.to_string();
                            }
                        }
                    }
                }
            }
            Ok(Event::Text(e)) => {
                if let Ok(txt) = e.unescape() {
                    let text = txt.trim();
                    if text.is_empty() {
                        continue;
                    }
                    if !in_item {
                        if current_tag == "title" && feed_title.is_empty() {
                            feed_title = text.to_string();
                        }
                    } else {
                        match current_tag.as_str() {
                            "title" if title.is_empty() => title = strip_html_tags(text),
                            "link" if link.is_empty() => link = text.to_string(),
                            "pubdate" | "published" | "updated" if pub_date.is_empty() => {
                                pub_date = text.chars().take(16).collect();
                            }
                            "description" | "summary" | "content" if summary.is_empty() => {
                                let clean = strip_html_tags(text);
                                summary = clean.chars().take(200).collect();
                            }
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::CData(e)) => {
                let raw = String::from_utf8_lossy(e.as_ref());
                let clean = strip_html_tags(&raw);
                if in_item {
                    match current_tag.as_str() {
                        "title" if title.is_empty() => title = clean,
                        "description" | "summary" | "content" if summary.is_empty() => {
                            summary = clean.chars().take(200).collect();
                        }
                        _ => {}
                    }
                } else if current_tag == "title" && feed_title.is_empty() {
                    feed_title = clean;
                }
            }
            Ok(Event::End(ref e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                let local = name.rsplit(':').next().unwrap_or(&name);
                if local == "item" || local == "entry" {
                    if !title.is_empty() {
                        let idx = items.len() + 1;
                        items.push(RssArticle {
                            id: format!("rss-art-{idx}-{}", title.len()),
                            title: title.clone(),
                            link: link.clone(),
                            pub_date: if pub_date.is_empty() {
                                "最新".to_string()
                            } else {
                                pub_date.clone()
                            },
                            summary: summary.clone(),
                            read: false,
                            saved_note_id: None,
                        });
                    }
                    in_item = false;
                    if items.len() >= 20 {
                        break;
                    }
                }
                current_tag.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    FetchedRssResult {
        feed_title: if feed_title.is_empty() {
            fallback_title.to_string()
        } else {
            feed_title
        },
        items,
    }
}

pub async fn fetch_rss_feed_xml(url: &str) -> Result<FetchedRssResult, AppError> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(AppError::storage("请输入以 http:// 或 https:// 开头的 RSS 订阅地址"));
    }
    let client = build_client()?;
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| AppError::storage(format!("拉取 RSS 订阅源失败: {e}")))?;
    let xml = resp
        .text()
        .await
        .map_err(|e| AppError::storage(format!("读取 RSS 内容失败: {e}")))?;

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
    let parse = |s: &str| -> Vec<u32> {
        s.trim()
            .trim_start_matches('v')
            .split('.')
            .map(|p| p.parse::<u32>().unwrap_or(0))
            .collect()
    };
    let va = parse(a);
    let vb = parse(b);
    let len = va.len().max(vb.len());
    for i in 0..len {
        let x = *va.get(i).unwrap_or(&0);
        let y = *vb.get(i).unwrap_or(&0);
        if x != y {
            return x.cmp(&y);
        }
    }
    std::cmp::Ordering::Equal
}

pub async fn check_github_latest_release() -> Result<AppUpdateInfo, AppError> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = build_client()?;
    let resp = client
        .get("https://api.github.com/repos/T-Bye/all-set/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| AppError::storage(format!("检查更新失败: {e}")))?;

    if resp.status().as_u16() == 404 {
        return Ok(AppUpdateInfo {
            current_version: current.clone(),
            latest_version: current,
            has_update: false,
            release_url: "https://github.com/T-Bye/all-set/releases".to_string(),
            notes: "当前已是最新版本".to_string(),
        });
    }

    let body = resp
        .text()
        .await
        .map_err(|e| AppError::storage(format!("读取版本信息失败: {e}")))?;
    let val: serde_json::Value = serde_json::from_str(&body)
        .map_err(|e| AppError::storage(format!("解析版本 JSON 失败: {e}")))?;

    let latest_raw = val
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(&current);
    let latest_clean = latest_raw.trim_start_matches('v').to_string();
    let release_url = val
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/T-Bye/all-set/releases")
        .to_string();
    let notes = val
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(240)
        .collect();

    let has_update = compare_semver(&latest_clean, &current) == std::cmp::Ordering::Greater;

    Ok(AppUpdateInfo {
        current_version: current,
        latest_version: latest_clean,
        has_update,
        release_url,
        notes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_rss_2_xml() {
        let sample = r#"<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel>
          <title>Tech Weekly</title>
          <item>
            <title>Tauri 2 Cross-Platform Guide</title>
            <link>https://example.com/tauri-2</link>
            <pubDate>Sat, 26 Dec 2026</pubDate>
            <description><![CDATA[<p>Build <b>fast</b> desktop apps.</p>]]></description>
          </item>
        </channel></rss>"#;

        let res = parse_rss_or_atom(sample, "fallback");
        assert_eq!(res.feed_title, "Tech Weekly");
        assert_eq!(res.items.len(), 1);
        assert_eq!(res.items[0].title, "Tauri 2 Cross-Platform Guide");
        assert_eq!(res.items[0].link, "https://example.com/tauri-2");
        assert!(res.items[0].summary.contains("Build fast desktop apps."));
    }
}
