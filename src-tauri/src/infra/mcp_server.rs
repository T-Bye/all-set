use crate::domain::{CalendarEvent, NoteBlock, NotePage, TaskItem, WorkspaceSnapshot};
use crate::infra::storage::{SqliteWorkspaceRepository, WorkspaceRepository};
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn today_iso() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    // Approximate local UTC+8 fallback when running headless; consistent YYYY-MM-DD
    let z = ((secs + 8 * 3600) / 86_400) as i64 + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe as i64 + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "allset_get_today",
            "description": "获取 All Set 今日待办（仅含今日/逾期/无截止日任务）、今日日程与习惯打卡状态",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "allset_search_memory",
            "description": "使用本地 SQLite FTS5 + [[双链]] 知识图谱检索 All Set 中的笔记、任务、日程、习惯与 RSS 剪藏",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "关键词或主题" },
                    "limit": { "type": "integer", "description": "最大返回条数，默认 8" }
                },
                "required": ["query"]
            }
        },
        {
            "name": "allset_meeting_briefing",
            "description": "生成带引用出处与信息缺口提醒的会前简报或主题简报（遍历关联笔记、任务与反向链接）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "会议标题、日程 ID 或主题（留空则取下一场日程）" }
                }
            }
        },
        {
            "name": "allset_get_note",
            "description": "按标题或 ID 读取一篇完整 Markdown 笔记及其关联反向链接",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "titleOrId": { "type": "string", "description": "笔记 ID 或标题关键词" }
                },
                "required": ["titleOrId"]
            }
        },
        {
            "name": "allset_create_task",
            "description": "在 All Set 中创建一条待办任务（自动持久化至 SQLite 并刷新索引）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "priority": { "type": "string", "enum": ["high", "medium", "low"] },
                    "dueDate": { "type": "string", "description": "YYYY-MM-DD，默认今天" },
                    "scheduledTime": { "type": "string", "description": "HH:MM（可选）" },
                    "tags": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["title"]
            }
        },
        {
            "name": "allset_complete_task",
            "description": "按任务 ID 或标题将一条待办标记为已完成",
            "inputSchema": {
                "type": "object",
                "properties": { "titleOrId": { "type": "string" } },
                "required": ["titleOrId"]
            }
        },
        {
            "name": "allset_schedule_event",
            "description": "在 All Set 日历中创建一条日程安排",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "date": { "type": "string", "description": "YYYY-MM-DD" },
                    "startTime": { "type": "string", "description": "HH:MM" },
                    "endTime": { "type": "string", "description": "HH:MM" },
                    "meetingUrl": { "type": "string" }
                },
                "required": ["title", "date", "startTime", "endTime"]
            }
        },
        {
            "name": "allset_put_note",
            "description": "新建一篇 Markdown 笔记，或向已有同名笔记追加内容（支持 [[双链]] 自动建图）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "content": { "type": "string", "description": "Markdown 正文内容" },
                    "append": { "type": "boolean", "description": "若同名笔记已存在则追加，默认 true" }
                },
                "required": ["title", "content"]
            }
        }
    ])
}

fn load_or_empty(repo: &SqliteWorkspaceRepository) -> WorkspaceSnapshot {
    repo.load_fresh().ok().flatten().unwrap_or_default()
}

fn dispatch_tool(repo: &SqliteWorkspaceRepository, name: &str, args: &Value) -> (bool, String) {
    let today = today_iso();
    match name {
        "allset_get_today" => {
            let snap = load_or_empty(repo);
            let today_tasks: Vec<&TaskItem> = snap
                .tasks
                .iter()
                .filter(|t| t.due_date.as_deref().map(|d| d <= today.as_str()).unwrap_or(true))
                .collect();
            let today_events: Vec<&CalendarEvent> = snap
                .events
                .iter()
                .filter(|e| e.date == today)
                .collect();
            let payload = json!({
                "date": today,
                "tasks": today_tasks.iter().map(|t| json!({
                    "id": t.id, "title": t.title, "completed": t.completed,
                    "priority": t.priority, "dueDate": t.due_date, "scheduledTime": t.scheduled_time
                })).collect::<Vec<_>>(),
                "events": today_events.iter().map(|e| json!({
                    "id": e.id, "title": e.title, "startTime": e.start_time, "endTime": e.end_time,
                    "meetingUrl": e.meeting_url, "linkedTaskIds": e.linked_task_ids, "linkedNoteIds": e.linked_note_ids
                })).collect::<Vec<_>>(),
                "habits": snap.habits.iter().map(|h| json!({
                    "id": h.id, "name": h.name, "checkedToday": h.completed_dates.iter().any(|d| d == &today),
                    "totalCheckins": h.completed_dates.len()
                })).collect::<Vec<_>>()
            });
            (false, serde_json::to_string_pretty(&payload).unwrap_or_default())
        }
        "allset_search_memory" => {
            let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("").trim();
            let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(8).clamp(1, 20) as usize;
            let snap = load_or_empty(repo);
            match repo.search_brain(&snap, query, limit) {
                Ok(hits) => (false, serde_json::to_string_pretty(&hits).unwrap_or_default()),
                Err(e) => (true, format!("检索失败: {e}")),
            }
        }
        "allset_meeting_briefing" => {
            let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
            let snap = load_or_empty(repo);
            match repo.build_briefing(&snap, query, &today) {
                Ok(b) => (false, serde_json::to_string_pretty(&b).unwrap_or_default()),
                Err(e) => (true, format!("生成简报失败: {e}")),
            }
        }
        "allset_get_note" => {
            let q = args.get("titleOrId").and_then(|v| v.as_str()).unwrap_or("").trim();
            let ql = q.to_lowercase();
            let snap = load_or_empty(repo);
            if let Some(note) = snap
                .notes
                .iter()
                .find(|n| n.id == q || n.title.to_lowercase() == ql || n.title.to_lowercase().contains(&ql))
            {
                let md = note
                    .blocks
                    .iter()
                    .map(|b| match b.block_type.as_str() {
                        "h1" => format!("# {}", b.content),
                        "h2" => format!("## {}", b.content),
                        "todo" => format!("- [{}] {}", if b.checked.unwrap_or(false) { "x" } else { " " }, b.content),
                        "bullet" => format!("- {}", b.content),
                        "quote" => format!("> {}", b.content),
                        _ => b.content.clone(),
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
                let hits = repo.search_brain(&snap, &note.title, 4).unwrap_or_default();
                let relations = hits.into_iter().find(|h| h.id == note.id).map(|h| h.relations).unwrap_or_default();
                (false, serde_json::to_string_pretty(&json!({ "id": note.id, "title": note.title, "updatedAt": note.updated_at, "markdown": md, "relations": relations })).unwrap_or_default())
            } else {
                (true, format!("未找到匹配「{q}」的笔记"))
            }
        }
        "allset_create_task" => {
            let title = args.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
            if title.is_empty() {
                return (true, "缺少必填字段 title".into());
            }
            let mut snap = load_or_empty(repo);
            let ts = now_millis();
            let id = format!("t-mcp-{ts}");
            let priority = match args.get("priority").and_then(|v| v.as_str()) {
                Some("high") => "high",
                Some("low") => "low",
                _ => "medium",
            };
            let tags = args
                .get("tags")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                .unwrap_or_else(|| vec!["MCP".into()]);
            snap.tasks.insert(
                0,
                TaskItem {
                    id: id.clone(),
                    title: title.to_string(),
                    description: None,
                    status: "todo".into(),
                    completed: false,
                    priority: priority.into(),
                    due_date: Some(args.get("dueDate").and_then(|v| v.as_str()).unwrap_or(&today).to_string()),
                    scheduled_time: args.get("scheduledTime").and_then(|v| v.as_str()).map(String::from),
                    repeat: None,
                    tags,
                    subtasks: vec![],
                    linked_note_id: None,
                    external: None,
                    updated_at: Some(ts),
                    deleted_at: None,
                    device_id: Some("mcp-server".into()),
                },
            );
            match repo.save(&snap) {
                Ok(()) => (false, format!("已创建任务「{title}」(id: {id})")),
                Err(e) => (true, format!("保存任务失败: {e}")),
            }
        }
        "allset_complete_task" => {
            let q = args.get("titleOrId").and_then(|v| v.as_str()).unwrap_or("").trim();
            let ql = q.to_lowercase();
            let mut snap = load_or_empty(repo);
            if let Some(task) = snap
                .tasks
                .iter_mut()
                .find(|t| t.id == q || t.title.to_lowercase().contains(&ql))
            {
                task.completed = true;
                task.status = "done".into();
                task.updated_at = Some(now_millis());
                let title = task.title.clone();
                match repo.save(&snap) {
                    Ok(()) => (false, format!("已将任务「{title}」标记为已完成")),
                    Err(e) => (true, format!("更新任务失败: {e}")),
                }
            } else {
                (true, format!("未找到匹配「{q}」的任务"))
            }
        }
        "allset_schedule_event" => {
            let title = args.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
            let date = args.get("date").and_then(|v| v.as_str()).unwrap_or(&today);
            let start = args.get("startTime").and_then(|v| v.as_str()).unwrap_or("10:00");
            let end = args.get("endTime").and_then(|v| v.as_str()).unwrap_or("11:00");
            if title.is_empty() {
                return (true, "缺少日程标题 title".into());
            }
            let mut snap = load_or_empty(repo);
            let ts = now_millis();
            let id = format!("e-mcp-{ts}");
            snap.events.push(CalendarEvent {
                id: id.clone(),
                title: title.to_string(),
                date: date.to_string(),
                start_time: start.to_string(),
                end_time: end.to_string(),
                color: "indigo".into(),
                meeting_url: args.get("meetingUrl").and_then(|v| v.as_str()).map(String::from),
                reminder_minutes: None,
                repeat: None,
                linked_task_ids: vec![],
                linked_note_ids: vec![],
                external: None,
                updated_at: Some(ts),
                deleted_at: None,
                device_id: Some("mcp-server".into()),
            });
            match repo.save(&snap) {
                Ok(()) => (false, format!("已安排日程「{title}」({date} {start}–{end}, id: {id})")),
                Err(e) => (true, format!("保存日程失败: {e}")),
            }
        }
        "allset_put_note" => {
            let title = args.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
            let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("").trim();
            let append = args.get("append").and_then(|v| v.as_bool()).unwrap_or(true);
            if title.is_empty() || content.is_empty() {
                return (true, "title 和 content 不能为空".into());
            }
            let mut snap = load_or_empty(repo);
            let ts = now_millis();
            let new_blocks: Vec<NoteBlock> = content
                .lines()
                .enumerate()
                .filter(|(_, l)| !l.trim().is_empty())
                .map(|(i, l)| {
                    let t = l.trim();
                    let (bt, text, checked) = if let Some(r) = t.strip_prefix("# ") {
                        ("h1", r, None)
                    } else if let Some(r) = t.strip_prefix("## ") {
                        ("h2", r, None)
                    } else if let Some(r) = t.strip_prefix("- [x] ").or_else(|| t.strip_prefix("- [X] ")) {
                        ("todo", r, Some(true))
                    } else if let Some(r) = t.strip_prefix("- [ ] ") {
                        ("todo", r, Some(false))
                    } else if let Some(r) = t.strip_prefix("- ") {
                        ("bullet", r, None)
                    } else if let Some(r) = t.strip_prefix("> ") {
                        ("quote", r, None)
                    } else {
                        ("paragraph", t, None)
                    };
                    NoteBlock {
                        id: format!("b-mcp-{ts}-{i}"),
                        block_type: bt.into(),
                        content: text.to_string(),
                        checked,
                        linked_entity_id: None,
                        updated_at: Some(ts),
                        deleted_at: None,
                        device_id: Some("mcp-server".into()),
                    }
                })
                .collect();

            let tl = title.to_lowercase();
            let note_id = if append {
                if let Some(existing) = snap.notes.iter_mut().find(|n| n.title.to_lowercase() == tl) {
                    existing.blocks.extend(new_blocks);
                    existing.updated_at = today;
                    existing.last_opened_at = Some(ts);
                    existing.id.clone()
                } else {
                    let id = format!("n-mcp-{ts}");
                    snap.notes.insert(
                        0,
                        NotePage {
                            id: id.clone(),
                            icon: "🧠".into(),
                            title: title.to_string(),
                            updated_at: today,
                            blocks: new_blocks,
                            folder_id: Some("f-work".into()),
                            is_favorite: Some(false),
                            last_opened_at: Some(ts),
                            source_url: None,
                            external: None,
                            deleted_at: None,
                            device_id: Some("mcp-server".into()),
                        },
                    );
                    id
                }
            } else {
                let id = format!("n-mcp-{ts}");
                snap.notes.insert(
                    0,
                    NotePage {
                        id: id.clone(),
                        icon: "🧠".into(),
                        title: title.to_string(),
                        updated_at: today,
                        blocks: new_blocks,
                        folder_id: Some("f-work".into()),
                        is_favorite: Some(false),
                        last_opened_at: Some(ts),
                        source_url: None,
                        external: None,
                        deleted_at: None,
                        device_id: Some("mcp-server".into()),
                    },
                );
                id
            };

            match repo.save(&snap) {
                Ok(()) => (false, format!("已写入笔记「{title}」(id: {note_id}) 并更新知识图谱索引")),
                Err(e) => (true, format!("保存笔记失败: {e}")),
            }
        }
        _ => (true, format!("未知工具: {name}")),
    }
}

/// Process a single MCP JSON-RPC 2.0 request line; returns `None` for notifications.
pub fn handle_mcp_request(repo: &SqliteWorkspaceRepository, raw: &str) -> Option<Value> {
    let req: Value = match serde_json::from_str(raw.trim()) {
        Ok(v) => v,
        Err(e) => {
            return Some(json!({
                "jsonrpc": "2.0", "id": null,
                "error": { "code": -32700, "message": format!("Parse error: {e}") }
            }));
        }
    };
    let id = req.get("id").cloned();
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    if method.starts_with("notifications/") || id.is_none() {
        return None;
    }
    let id = id.unwrap();

    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": { "tools": { "listChanged": false } },
            "serverInfo": { "name": "all-set", "version": env!("CARGO_PKG_VERSION") }
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_definitions() })),
        "tools/call" => {
            let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let (is_error, text) = dispatch_tool(repo, tool_name, &args);
            Ok(json!({
                "content": [{ "type": "text", "text": text }],
                "isError": is_error
            }))
        }
        _ => Err((-32601, format!("Method not found: {method}"))),
    };

    Some(match result {
        Ok(res) => json!({ "jsonrpc": "2.0", "id": id, "result": res }),
        Err((code, message)) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
    })
}

/// Serve MCP over arbitrary reader/writer (enables zero-flakiness unit & integration tests).
pub fn serve_mcp_io<R: BufRead, W: Write>(
    repo: &SqliteWorkspaceRepository,
    reader: R,
    mut writer: W,
) {
    for line in reader.lines().map_while(Result::ok) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(resp) = handle_mcp_request(repo, trimmed) {
            let _ = writeln!(writer, "{resp}");
            let _ = writer.flush();
        }
    }
}

/// Resolve the default All Set SQLite data directory when launched headlessly via `all-set --mcp`.
pub fn resolve_cli_data_dir(explicit: Option<PathBuf>) -> PathBuf {
    if let Some(dir) = explicit {
        return dir;
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let portable = parent.join("all-set-data");
            if portable.join("allset.db").exists() {
                return portable;
            }
        }
    }
    #[cfg(target_os = "windows")]
    if let Ok(appdata) = std::env::var("APPDATA") {
        let p = PathBuf::from(appdata).join("com.allset.planner");
        if p.join("allset.db").exists() || std::fs::create_dir_all(&p).is_ok() {
            return p;
        }
    }
    #[cfg(target_os = "macos")]
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join("Library/Application Support/com.allset.planner");
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".local/share/com.allset.planner");
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            return parent.join("all-set-data");
        }
    }
    PathBuf::from(".all-set-data")
}

pub fn run_stdio_mcp_server(explicit_data_dir: Option<PathBuf>) {
    let dir = resolve_cli_data_dir(explicit_data_dir);
    let repo = SqliteWorkspaceRepository::new(dir);
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    serve_mcp_io(&repo, stdin.lock(), stdout.lock());
}
