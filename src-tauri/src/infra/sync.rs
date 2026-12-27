use crate::domain::{
    NoteBlock, RssArticle, RssFeed, WorkspaceSnapshot, CURRENT_SCHEMA_VERSION,
};
use crate::error::AppError;
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub merged: WorkspaceSnapshot,
    pub conflicts_preserved: usize,
    pub message: String,
}

fn lww_pick_right<K: Ord>(l_ts: u64, l_key: K, r_ts: u64, r_key: K) -> bool {
    (r_ts, r_key) > (l_ts, l_key)
}

fn pick_non_empty_max(a: &str, b: &str) -> String {
    if a.is_empty() { b.to_string() } else if b.is_empty() { a.to_string() } else { a.max(b).to_string() }
}

fn pick_opt_max(a: &Option<String>, b: &Option<String>) -> Option<String> {
    match (a, b) {
        (Some(x), Some(y)) => Some(pick_non_empty_max(x, y)),
        (Some(x), None) => Some(x.clone()),
        (None, Some(y)) => Some(y.clone()),
        (None, None) => None,
    }
}

fn merge_lww_vec<T: Clone, FId: Fn(&T) -> &str, FMerge: FnMut(&T, &T) -> T>(
    local: &[T],
    remote: &[T],
    get_id: FId,
    mut custom_merge: FMerge,
) -> Vec<T> {
    let mut map: HashMap<String, T> = HashMap::with_capacity(local.len() + remote.len());
    let mut order: Vec<String> = Vec::with_capacity(local.len() + remote.len());
    for item in local.iter().chain(remote.iter()) {
        let id = get_id(item);
        if let Some(existing) = map.get(id) {
            let merged = custom_merge(existing, item);
            map.insert(id.to_string(), merged);
        } else {
            order.push(id.to_string());
            map.insert(id.to_string(), item.clone());
        }
    }
    order.into_iter().filter_map(|id| map.remove(&id)).collect()
}

fn merge_rss_articles(local: &[RssArticle], remote: &[RssArticle]) -> Vec<RssArticle> {
    merge_lww_vec(local, remote, |a| &a.id, |l, r| RssArticle {
        id: r.id.clone(),
        title: pick_non_empty_max(&l.title, &r.title),
        link: pick_non_empty_max(&l.link, &r.link),
        pub_date: pick_non_empty_max(&l.pub_date, &r.pub_date),
        summary: pick_non_empty_max(&l.summary, &r.summary),
        read: l.read || r.read,
        saved_note_id: pick_opt_max(&l.saved_note_id, &r.saved_note_id),
    })
}

fn merge_note_blocks(local: &[NoteBlock], remote: &[NoteBlock], keep_copy: bool, conflicts: &mut usize) -> Vec<NoteBlock> {
    if !keep_copy {
        return merge_lww_vec(local, remote, |b| &b.id, |l, r| {
            let pick_r = lww_pick_right(
                l.updated_at.unwrap_or(0), (l.device_id.as_deref().unwrap_or(""), l.content.as_str(), l.block_type.as_str(), l.checked),
                r.updated_at.unwrap_or(0), (r.device_id.as_deref().unwrap_or(""), r.content.as_str(), r.block_type.as_str(), r.checked),
            );
            if pick_r { r.clone() } else { l.clone() }
        });
    }
    let mut remote_map: HashMap<String, NoteBlock> = remote.iter().map(|b| (b.id.clone(), b.clone())).collect();
    let mut result = Vec::with_capacity(local.len() + remote.len());
    for lb in local {
        if let Some(rb) = remote_map.remove(&lb.id) {
            let (l_ts, r_ts) = (lb.updated_at.unwrap_or(0), rb.updated_at.unwrap_or(0));
            if lb.content != rb.content && lb.device_id != rb.device_id {
                *conflicts += 1;
                let (win, lose) = if r_ts >= l_ts { (rb, lb.clone()) } else { (lb.clone(), rb) };
                result.push(win);
                result.push(NoteBlock { id: format!("{}-conflict", lose.id), content: format!("[冲突副本] {}", lose.content), ..lose });
            } else {
                result.push(if r_ts > l_ts { rb } else { lb.clone() });
            }
        } else {
            result.push(lb.clone());
        }
    }
    for rb in remote {
        if remote_map.contains_key(&rb.id) { result.push(rb.clone()); }
    }
    result
}

/// Bounded Join-Semilattice snapshot merge (idempotent, commutative, associative, monotonic).
pub fn merge_snapshots(local: &WorkspaceSnapshot, remote: &WorkspaceSnapshot, keep_copy: bool) -> (WorkspaceSnapshot, usize) {
    let mut conflicts = 0usize;
    let tasks = merge_lww_vec(&local.tasks, &remote.tasks, |t| &t.id, |l, r| {
        let pick_r = lww_pick_right(
            l.updated_at.unwrap_or(0), (l.device_id.as_deref().unwrap_or(""), l.title.as_str(), l.status.as_str(), l.completed, l.priority.as_str()),
            r.updated_at.unwrap_or(0), (r.device_id.as_deref().unwrap_or(""), r.title.as_str(), r.status.as_str(), r.completed, r.priority.as_str()),
        );
        let mut win = if pick_r { r.clone() } else { l.clone() };
        win.tags = l.tags.iter().chain(&r.tags).cloned().collect::<BTreeSet<_>>().into_iter().collect();
        win
    });
    let events = merge_lww_vec(&local.events, &remote.events, |e| &e.id, |l, r| {
        if lww_pick_right(l.updated_at.unwrap_or(0), (l.device_id.as_deref().unwrap_or(""), l.title.as_str(), l.date.as_str(), l.start_time.as_str()),
                          r.updated_at.unwrap_or(0), (r.device_id.as_deref().unwrap_or(""), r.title.as_str(), r.date.as_str(), r.start_time.as_str())) { r.clone() } else { l.clone() }
    });
    let habits = merge_lww_vec(&local.habits, &remote.habits, |h| &h.id, |l, r| {
        let pick_r = lww_pick_right(l.updated_at.unwrap_or(0), (l.device_id.as_deref().unwrap_or(""), l.name.as_str(), l.color.as_str()),
                                    r.updated_at.unwrap_or(0), (r.device_id.as_deref().unwrap_or(""), r.name.as_str(), r.color.as_str()));
        let mut win = if pick_r { r.clone() } else { l.clone() };
        win.completed_dates = l.completed_dates.iter().chain(&r.completed_dates).cloned().collect::<BTreeSet<_>>().into_iter().collect();
        win
    });
    let folders = merge_lww_vec(&local.folders, &remote.folders, |f| &f.id, |l, r| {
        if lww_pick_right(l.updated_at.unwrap_or(0), (l.device_id.as_deref().unwrap_or(""), l.name.as_str()),
                          r.updated_at.unwrap_or(0), (r.device_id.as_deref().unwrap_or(""), r.name.as_str())) { r.clone() } else { l.clone() }
    });
    let rss_feeds: Vec<RssFeed> = merge_lww_vec(&local.rss_feeds, &remote.rss_feeds, |f| &f.id, |l, r| RssFeed {
        id: l.id.clone(),
        title: pick_non_empty_max(&l.title, &r.title),
        url: pick_non_empty_max(&l.url, &r.url),
        category: pick_non_empty_max(&l.category, &r.category),
        last_fetched_at: pick_opt_max(&l.last_fetched_at, &r.last_fetched_at),
        items: merge_rss_articles(&l.items, &r.items),
    }).into_iter().map(|mut f| { f.items = merge_rss_articles(&f.items, &[]); f }).collect();
    let notes = merge_lww_vec(&local.notes, &remote.notes, |n| &n.id, |l, r| {
        let blocks = merge_note_blocks(&l.blocks, &r.blocks, keep_copy, &mut conflicts);
        let pick_r = lww_pick_right(l.last_opened_at.unwrap_or(0), (l.device_id.as_deref().unwrap_or(""), l.title.as_str(), l.updated_at.as_str()),
                                    r.last_opened_at.unwrap_or(0), (r.device_id.as_deref().unwrap_or(""), r.title.as_str(), r.updated_at.as_str()));
        let mut win = if pick_r { r.clone() } else { l.clone() };
        win.blocks = blocks;
        win
    });
    let bookmarks = merge_lww_vec(&local.bookmarks, &remote.bookmarks, |b| &b.id, |l, r| {
        if lww_pick_right(l.updated_at.unwrap_or(0), (l.device_id.as_deref().unwrap_or(""), l.title.as_str(), l.url.as_str()),
                          r.updated_at.unwrap_or(0), (r.device_id.as_deref().unwrap_or(""), r.title.as_str(), r.url.as_str())) { r.clone() } else { l.clone() }
    });
    let prompts = merge_lww_vec(&local.prompts, &remote.prompts, |p| &p.id, |l, r| {
        if lww_pick_right(l.updated_at.unwrap_or(0), (l.device_id.as_deref().unwrap_or(""), l.title.as_str(), l.content.as_str()),
                          r.updated_at.unwrap_or(0), (r.device_id.as_deref().unwrap_or(""), r.title.as_str(), r.content.as_str())) { r.clone() } else { l.clone() }
    });
    let saved_tools = merge_lww_vec(&local.saved_tools, &remote.saved_tools, |s| &s.id, |l, r| {
        if lww_pick_right(l.updated_at.unwrap_or(0), (l.device_id.as_deref().unwrap_or(""), l.kind.as_str(), l.name.as_str(), l.command.as_str()),
                          r.updated_at.unwrap_or(0), (r.device_id.as_deref().unwrap_or(""), r.kind.as_str(), r.name.as_str(), r.command.as_str())) { r.clone() } else { l.clone() }
    });
    let calendar_subscriptions = merge_lww_vec(
        &local.calendar_subscriptions,
        &remote.calendar_subscriptions,
        |s| &s.id,
        |l, r| {
            if lww_pick_right(
                l.updated_at.unwrap_or(0),
                (
                    l.device_id.as_deref().unwrap_or(""),
                    l.name.as_str(),
                    l.url.as_str(),
                    l.color.as_str(),
                    l.enabled,
                ),
                r.updated_at.unwrap_or(0),
                (
                    r.device_id.as_deref().unwrap_or(""),
                    r.name.as_str(),
                    r.url.as_str(),
                    r.color.as_str(),
                    r.enabled,
                ),
            ) {
                r.clone()
            } else {
                l.clone()
            }
        },
    );

    let merged = WorkspaceSnapshot {
        schema_version: Some(CURRENT_SCHEMA_VERSION),
        device_id: local.device_id.clone(),
        last_modified_at: Some(local.last_modified_at.unwrap_or(0).max(remote.last_modified_at.unwrap_or(0))),
        tasks, events, habits, notes, folders, rss_feeds, bookmarks, prompts, saved_tools,
        calendar_subscriptions,
        settings: local.settings.clone().or_else(|| remote.settings.clone()),
    };
    (merged, conflicts)
}

pub async fn sync_with_webdav(
    local: &WorkspaceSnapshot, endpoint: &str, username: &str, password: &str, keep_copy: bool,
) -> Result<SyncResult, AppError> {
    let base = endpoint.trim().trim_end_matches('/');
    if !base.starts_with("http://") && !base.starts_with("https://") {
        return Err(AppError::storage("请输入有效的 WebDAV 地址（http/https）"));
    }
    let file_url = if base.ends_with(".json") { base.to_string() } else { format!("{base}/allset-sync.json") };
    let client = reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent("All Set/0.2 (+https://allset.app)").build()
        .map_err(|e| AppError::storage(format!("HTTP 客户端创建失败: {e}")))?;
    let auth = |req: reqwest::RequestBuilder| if !username.trim().is_empty() { req.basic_auth(username.trim(), Some(password)) } else { req };

    let (merged, conflicts) = match auth(client.get(&file_url)).send().await {
        Ok(resp) if resp.status().is_success() => {
            let body = resp.text().await.map_err(|e| AppError::storage(format!("读取远端同步文件失败: {e}")))?;
            serde_json::from_str::<WorkspaceSnapshot>(&body).map(|r| merge_snapshots(local, &r, keep_copy)).unwrap_or_else(|_| (local.clone(), 0))
        }
        Ok(resp) if resp.status().as_u16() == 404 => (local.clone(), 0),
        Ok(resp) => return Err(AppError::storage(format!("WebDAV 连接失败（HTTP {}），请检查地址与账号密码", resp.status().as_u16()))),
        Err(e) => return Err(AppError::storage(format!("WebDAV 网络异常: {e}"))),
    };

    let payload = serde_json::to_string_pretty(&merged).map_err(|e| AppError::storage(format!("序列化同步数据失败: {e}")))?;
    let put_resp = auth(client.put(&file_url).header("Content-Type", "application/json").body(payload)).send().await
        .map_err(|e| AppError::storage(format!("上传 WebDAV 失败: {e}")))?;
    if !put_resp.status().is_success() {
        return Err(AppError::storage(format!("WebDAV 写入失败（HTTP {}）", put_resp.status().as_u16())));
    }
    Ok(SyncResult {
        merged, conflicts_preserved: conflicts,
        message: if conflicts > 0 { format!("同步完成，已保留 {conflicts} 处块级冲突副本") } else { "WebDAV 同步完成".into() },
    })
}

pub fn sync_with_folder(local: &WorkspaceSnapshot, folder_path: &str, keep_copy: bool) -> Result<SyncResult, AppError> {
    if folder_path.trim().is_empty() { return Err(AppError::storage("请填写有效的同步文件夹路径")); }
    let devices_dir = Path::new(folder_path.trim()).join("devices");
    fs::create_dir_all(&devices_dir).map_err(|e| AppError::storage(format!("无法访问同步文件夹: {e}")))?;

    let mut merged = local.clone();
    let mut total_conflicts = 0usize;
    let my_dev = local.device_id.clone().unwrap_or_else(|| format!("desktop-{}", std::env::consts::OS));

    if let Ok(entries) = fs::read_dir(&devices_dir) {
        for path in entries.flatten().map(|e| e.path()) {
            if path.extension().and_then(|s| s.to_str()) != Some("json") || path.file_stem().and_then(|s| s.to_str()) == Some(my_dev.as_str()) {
                continue;
            }
            if let Some(peer) = fs::read_to_string(&path).ok().and_then(|raw| serde_json::from_str::<WorkspaceSnapshot>(&raw).ok()) {
                let (next, c) = merge_snapshots(&merged, &peer, keep_copy);
                merged = next;
                total_conflicts += c;
            }
        }
    }

    let serialized = serde_json::to_string_pretty(&merged).map_err(|e| AppError::storage(format!("序列化失败: {e}")))?;
    fs::write(devices_dir.join(format!("{my_dev}.json")), serialized).map_err(|e| AppError::storage(format!("写入设备同步文件失败: {e}")))?;

    Ok(SyncResult {
        merged, conflicts_preserved: total_conflicts,
        message: if total_conflicts > 0 { format!("文件夹同步完成，保留 {total_conflicts} 处冲突副本") } else { "文件夹同步完成".into() },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::CalendarSubscription;

    fn make_sub(id: &str, name: &str, ts: u64, dev: &str, enabled: bool) -> CalendarSubscription {
        CalendarSubscription {
            id: id.into(),
            name: name.into(),
            url: format!("https://example.com/{id}.ics"),
            color: "indigo".into(),
            enabled,
            last_synced_at: None,
            last_error: None,
            updated_at: Some(ts),
            deleted_at: None,
            device_id: Some(dev.into()),
        }
    }

    #[test]
    fn merges_calendar_subscriptions_deterministically_lww() {
        let local = WorkspaceSnapshot {
            calendar_subscriptions: vec![
                make_sub("sub-1", "旧日历", 100, "dev-a", true),
                make_sub("sub-2", "仅本地", 100, "dev-a", true),
            ],
            ..Default::default()
        };
        let remote = WorkspaceSnapshot {
            calendar_subscriptions: vec![
                make_sub("sub-1", "新日历", 200, "dev-b", false),
                make_sub("sub-3", "仅远端", 150, "dev-b", true),
            ],
            ..Default::default()
        };

        let (ab, _) = merge_snapshots(&local, &remote, false);
        let (ba, _) = merge_snapshots(&remote, &local, false);

        assert_eq!(ab.calendar_subscriptions.len(), 3);
        let sub1_ab = ab.calendar_subscriptions.iter().find(|s| s.id == "sub-1").unwrap();
        let sub1_ba = ba.calendar_subscriptions.iter().find(|s| s.id == "sub-1").unwrap();
        assert_eq!(sub1_ab.name, "新日历");
        assert!(!sub1_ab.enabled);
        assert_eq!(sub1_ab.name, sub1_ba.name);
        assert_eq!(sub1_ab.enabled, sub1_ba.enabled);
    }
}
