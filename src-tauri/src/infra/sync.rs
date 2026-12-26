use crate::domain::{
    BookmarkItem, CalendarEvent, HabitItem, NoteBlock, NoteFolder, NotePage, PromptSnippet,
    RssFeed, TaskItem, WorkspaceSnapshot, CURRENT_SCHEMA_VERSION,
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

fn merge_lww_vec<T, FId, FTs, FMerge>(
    local: Vec<T>,
    remote: Vec<T>,
    get_id: FId,
    get_ts: FTs,
    mut custom_merge: FMerge,
) -> Vec<T>
where
    T: Clone,
    FId: Fn(&T) -> String,
    FTs: Fn(&T) -> u64,
    FMerge: FnMut(&T, &T) -> T,
{
    let mut map: HashMap<String, T> = HashMap::new();
    let mut order: Vec<String> = Vec::new();

    for item in local {
        let id = get_id(&item);
        order.push(id.clone());
        map.insert(id, item);
    }

    for r in remote {
        let id = get_id(&r);
        if let Some(l) = map.get(&id).cloned() {
            let merged = custom_merge(&l, &r);
            map.insert(id, merged);
        } else {
            order.push(id.clone());
            map.insert(id, r);
        }
    }

    let _ = get_ts;
    order
        .into_iter()
        .filter_map(|id| map.remove(&id))
        .collect()
}

fn merge_note_blocks(
    local: &[NoteBlock],
    remote: &[NoteBlock],
    keep_copy: bool,
    conflicts: &mut usize,
) -> Vec<NoteBlock> {
    let mut remote_map: HashMap<String, NoteBlock> = remote
        .iter()
        .map(|b| (b.id.clone(), b.clone()))
        .collect();
    let mut result: Vec<NoteBlock> = Vec::new();

    for lb in local {
        if let Some(rb) = remote_map.remove(&lb.id) {
            let l_ts = lb.updated_at.unwrap_or(0);
            let r_ts = rb.updated_at.unwrap_or(0);
            if lb.content != rb.content && lb.device_id != rb.device_id && keep_copy {
                *conflicts += 1;
                if r_ts >= l_ts {
                    result.push(rb);
                    let mut copy = lb.clone();
                    copy.id = format!("{}-conflict", lb.id);
                    copy.content = format!("[冲突副本] {}", lb.content);
                    result.push(copy);
                } else {
                    result.push(lb.clone());
                    let mut copy = rb.clone();
                    copy.id = format!("{}-conflict", rb.id);
                    copy.content = format!("[冲突副本] {}", rb.content);
                    result.push(copy);
                }
            } else if r_ts > l_ts {
                result.push(rb);
            } else {
                result.push(lb.clone());
            }
        } else {
            result.push(lb.clone());
        }
    }

    for rb in remote {
        if remote_map.contains_key(&rb.id) {
            result.push(rb.clone());
        }
    }
    result
}

/// 跨设备工作区合并核心：
/// - 任务 / 日程 / 文件夹：LWW + 标签集合并集
/// - 习惯：打卡日期 BTreeSet 并集（永不丢失打卡记录）
/// - 笔记：按 Block 粒度合并，可选保留冲突副本块
pub fn merge_snapshots(
    local: &WorkspaceSnapshot,
    remote: &WorkspaceSnapshot,
    keep_copy: bool,
) -> (WorkspaceSnapshot, usize) {
    let mut conflicts = 0usize;

    let tasks: Vec<TaskItem> = merge_lww_vec(
        local.tasks.clone(),
        remote.tasks.clone(),
        |t| t.id.clone(),
        |t| t.updated_at.unwrap_or(0),
        |l, r| {
            let mut winner = if r.updated_at.unwrap_or(0) > l.updated_at.unwrap_or(0) {
                r.clone()
            } else {
                l.clone()
            };
            let tags: BTreeSet<String> = l
                .tags
                .iter()
                .chain(r.tags.iter())
                .cloned()
                .collect();
            winner.tags = tags.into_iter().collect();
            winner
        },
    );

    let events: Vec<CalendarEvent> = merge_lww_vec(
        local.events.clone(),
        remote.events.clone(),
        |e| e.id.clone(),
        |e| e.updated_at.unwrap_or(0),
        |l, r| {
            if r.updated_at.unwrap_or(0) > l.updated_at.unwrap_or(0) {
                r.clone()
            } else {
                l.clone()
            }
        },
    );

    let habits: Vec<HabitItem> = merge_lww_vec(
        local.habits.clone(),
        remote.habits.clone(),
        |h| h.id.clone(),
        |h| h.updated_at.unwrap_or(0),
        |l, r| {
            let mut winner = if r.updated_at.unwrap_or(0) > l.updated_at.unwrap_or(0) {
                r.clone()
            } else {
                l.clone()
            };
            let dates: BTreeSet<String> = l
                .completed_dates
                .iter()
                .chain(r.completed_dates.iter())
                .cloned()
                .collect();
            winner.completed_dates = dates.into_iter().collect();
            winner
        },
    );

    let folders: Vec<NoteFolder> = merge_lww_vec(
        local.folders.clone(),
        remote.folders.clone(),
        |f| f.id.clone(),
        |f| f.updated_at.unwrap_or(0),
        |l, r| {
            if r.updated_at.unwrap_or(0) > l.updated_at.unwrap_or(0) {
                r.clone()
            } else {
                l.clone()
            }
        },
    );

    let rss_feeds: Vec<RssFeed> = merge_lww_vec(
        local.rss_feeds.clone(),
        remote.rss_feeds.clone(),
        |f| f.id.clone(),
        |_| 0,
        |l, r| {
            if r.items.len() > l.items.len() {
                r.clone()
            } else {
                l.clone()
            }
        },
    );

    let notes: Vec<NotePage> = merge_lww_vec(
        local.notes.clone(),
        remote.notes.clone(),
        |n| n.id.clone(),
        |n| n.last_opened_at.unwrap_or(0),
        |l, r| {
            let blocks = merge_note_blocks(&l.blocks, &r.blocks, keep_copy, &mut conflicts);
            let mut winner = if r.last_opened_at.unwrap_or(0) > l.last_opened_at.unwrap_or(0) {
                r.clone()
            } else {
                l.clone()
            };
            winner.blocks = blocks;
            winner
        },
    );

    let bookmarks: Vec<BookmarkItem> = merge_lww_vec(
        local.bookmarks.clone(),
        remote.bookmarks.clone(),
        |b| b.id.clone(),
        |b| b.updated_at.unwrap_or(0),
        |l, r| {
            if r.updated_at.unwrap_or(0) > l.updated_at.unwrap_or(0) {
                r.clone()
            } else {
                l.clone()
            }
        },
    );

    let prompts: Vec<PromptSnippet> = merge_lww_vec(
        local.prompts.clone(),
        remote.prompts.clone(),
        |p| p.id.clone(),
        |p| p.updated_at.unwrap_or(0),
        |l, r| {
            if r.updated_at.unwrap_or(0) > l.updated_at.unwrap_or(0) {
                r.clone()
            } else {
                l.clone()
            }
        },
    );

    let merged = WorkspaceSnapshot {
        schema_version: Some(CURRENT_SCHEMA_VERSION),
        device_id: local.device_id.clone(),
        last_modified_at: Some(
            local
                .last_modified_at
                .unwrap_or(0)
                .max(remote.last_modified_at.unwrap_or(0)),
        ),
        tasks,
        events,
        habits,
        notes,
        folders,
        rss_feeds,
        bookmarks,
        prompts,
        settings: local.settings.clone().or_else(|| remote.settings.clone()),
    };

    (merged, conflicts)
}

/// 真实 WebDAV 同步：拉取远端 `allset-sync.json` -> 智能合并 -> PUT 回写。
pub async fn sync_with_webdav(
    local: &WorkspaceSnapshot,
    endpoint: &str,
    username: &str,
    password: &str,
    keep_copy: bool,
) -> Result<SyncResult, AppError> {
    let base = endpoint.trim().trim_end_matches('/');
    if !base.starts_with("http://") && !base.starts_with("https://") {
        return Err(AppError::storage("请输入有效的 WebDAV 地址（http/https）"));
    }
    let file_url = if base.ends_with(".json") {
        base.to_string()
    } else {
        format!("{base}/allset-sync.json")
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("All Set/0.2 (+https://allset.app)")
        .build()
        .map_err(|e| AppError::storage(format!("HTTP 客户端创建失败: {e}")))?;

    let mut get_req = client.get(&file_url);
    if !username.trim().is_empty() {
        get_req = get_req.basic_auth(username.trim(), Some(password));
    }

    let (merged, conflicts) = match get_req.send().await {
        Ok(resp) if resp.status().is_success() => {
            let body = resp
                .text()
                .await
                .map_err(|e| AppError::storage(format!("读取远端同步文件失败: {e}")))?;
            if let Ok(remote) = serde_json::from_str::<WorkspaceSnapshot>(&body) {
                merge_snapshots(local, &remote, keep_copy)
            } else {
                (local.clone(), 0)
            }
        }
        Ok(resp) if resp.status().as_u16() == 404 => (local.clone(), 0),
        Ok(resp) => {
            return Err(AppError::storage(format!(
                "WebDAV 连接失败（HTTP {}），请检查地址与账号密码",
                resp.status().as_u16()
            )));
        }
        Err(e) => return Err(AppError::storage(format!("WebDAV 网络异常: {e}"))),
    };

    let payload = serde_json::to_string_pretty(&merged)
        .map_err(|e| AppError::storage(format!("序列化同步数据失败: {e}")))?;

    let mut put_req = client
        .put(&file_url)
        .header("Content-Type", "application/json")
        .body(payload);
    if !username.trim().is_empty() {
        put_req = put_req.basic_auth(username.trim(), Some(password));
    }
    let put_resp = put_req
        .send()
        .await
        .map_err(|e| AppError::storage(format!("上传 WebDAV 失败: {e}")))?;

    if !put_resp.status().is_success() {
        return Err(AppError::storage(format!(
            "WebDAV 写入失败（HTTP {}）",
            put_resp.status().as_u16()
        )));
    }

    Ok(SyncResult {
        merged,
        conflicts_preserved: conflicts,
        message: if conflicts > 0 {
            format!("同步完成，已保留 {conflicts} 处块级冲突副本")
        } else {
            "WebDAV 同步完成".to_string()
        },
    })
}

/// 本地同步文件夹同步（OneDrive / iCloud Drive / Dropbox）：
/// 每个设备独立写入 `devices/<deviceId>.json` 并合并其他设备快照，彻底避免云盘单文件覆盖冲突。
pub fn sync_with_folder(
    local: &WorkspaceSnapshot,
    folder_path: &str,
    keep_copy: bool,
) -> Result<SyncResult, AppError> {
    let dir = Path::new(folder_path.trim());
    if folder_path.trim().is_empty() {
        return Err(AppError::storage("请填写有效的同步文件夹路径"));
    }
    let devices_dir = dir.join("devices");
    fs::create_dir_all(&devices_dir)
        .map_err(|e| AppError::storage(format!("无法访问同步文件夹: {e}")))?;

    let mut merged = local.clone();
    let mut total_conflicts = 0usize;
    let my_dev = local
        .device_id
        .clone()
        .unwrap_or_else(|| format!("desktop-{}", std::env::consts::OS));

    if let Ok(entries) = fs::read_dir(&devices_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            if path.file_stem().and_then(|s| s.to_str()) == Some(my_dev.as_str()) {
                continue;
            }
            if let Ok(raw) = fs::read_to_string(&path) {
                if let Ok(peer) = serde_json::from_str::<WorkspaceSnapshot>(&raw) {
                    let (next, c) = merge_snapshots(&merged, &peer, keep_copy);
                    merged = next;
                    total_conflicts += c;
                }
            }
        }
    }

    let my_file = devices_dir.join(format!("{my_dev}.json"));
    let serialized = serde_json::to_string_pretty(&merged)
        .map_err(|e| AppError::storage(format!("序列化失败: {e}")))?;
    fs::write(my_file, serialized)
        .map_err(|e| AppError::storage(format!("写入设备同步文件失败: {e}")))?;

    Ok(SyncResult {
        merged,
        conflicts_preserved: total_conflicts,
        message: if total_conflicts > 0 {
            format!("文件夹同步完成，保留 {total_conflicts} 处冲突副本")
        } else {
            "文件夹同步完成".to_string()
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_habits_union_and_note_block_conflict_copy() {
        let local = WorkspaceSnapshot {
            schema_version: Some(CURRENT_SCHEMA_VERSION),
            device_id: Some("dev-a".into()),
            habits: vec![HabitItem {
                id: "h-1".into(),
                name: "阅读".into(),
                color: "indigo".into(),
                completed_dates: vec!["2026-12-25".into()],
                updated_at: Some(100),
                deleted_at: None,
                device_id: Some("dev-a".into()),
            }],
            notes: vec![NotePage {
                id: "n-1".into(),
                icon: "📝".into(),
                title: "笔记".into(),
                updated_at: "2026-12-26".into(),
                folder_id: None,
                is_favorite: None,
                last_opened_at: Some(100),
                source_url: None,
                external: None,
                deleted_at: None,
                device_id: Some("dev-a".into()),
                blocks: vec![NoteBlock {
                    id: "b-1".into(),
                    block_type: "paragraph".into(),
                    content: "本地修改版".into(),
                    checked: None,
                    linked_entity_id: None,
                    updated_at: Some(100),
                    deleted_at: None,
                    device_id: Some("dev-a".into()),
                }],
            }],
            ..Default::default()
        };

        let remote = WorkspaceSnapshot {
            schema_version: Some(CURRENT_SCHEMA_VERSION),
            device_id: Some("dev-b".into()),
            habits: vec![HabitItem {
                id: "h-1".into(),
                name: "阅读".into(),
                color: "indigo".into(),
                completed_dates: vec!["2026-12-26".into()],
                updated_at: Some(200),
                deleted_at: None,
                device_id: Some("dev-b".into()),
            }],
            notes: vec![NotePage {
                id: "n-1".into(),
                icon: "📝".into(),
                title: "笔记".into(),
                updated_at: "2026-12-26".into(),
                folder_id: None,
                is_favorite: None,
                last_opened_at: Some(200),
                source_url: None,
                external: None,
                deleted_at: None,
                device_id: Some("dev-b".into()),
                blocks: vec![NoteBlock {
                    id: "b-1".into(),
                    block_type: "paragraph".into(),
                    content: "另一设备修改版".into(),
                    checked: None,
                    linked_entity_id: None,
                    updated_at: Some(200),
                    deleted_at: None,
                    device_id: Some("dev-b".into()),
                }],
            }],
            ..Default::default()
        };

        let (merged, conflicts) = merge_snapshots(&local, &remote, true);
        assert_eq!(merged.habits[0].completed_dates, vec!["2026-12-25", "2026-12-26"]);
        assert_eq!(conflicts, 1);
        assert_eq!(merged.notes[0].blocks.len(), 2);
        assert!(merged.notes[0].blocks[1].content.contains("[冲突副本]"));
    }
}
