use crate::domain::WorkspaceSnapshot;
use crate::error::AppError;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrainRelation {
    pub entity_id: String,
    pub kind: String,
    pub title: String,
    pub relation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrainSearchHit {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub snippet: String,
    pub score: f64,
    pub relations: Vec<BrainRelation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrainCitation {
    pub id: String,
    pub kind: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrainBriefing {
    pub subject: String,
    pub summary: String,
    pub open_actions: Vec<String>,
    pub citations: Vec<BrainCitation>,
    pub gaps: Vec<String>,
}

/// Extract `[[Target]]` or `[[Target|Alias]]` wikilinks safely across arbitrary UTF-8.
pub fn extract_wikilinks(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut rest = text;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else { break };
        let inner = after[..end].split('|').next().unwrap_or("").trim();
        if !inner.is_empty() && !inner.contains('[') && !inner.contains('\n') {
            let key = inner.to_lowercase();
            if seen.insert(key) {
                out.push(inner.to_string());
            }
        }
        rest = &after[end + 2..];
    }
    out
}

pub fn ensure_brain_schema(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE VIRTUAL TABLE IF NOT EXISTS brain_fts USING fts5(
            entity_id UNINDEXED,
            kind UNINDEXED,
            title,
            body,
            tokenize='unicode61'
        );
        CREATE TABLE IF NOT EXISTS brain_edges (
            src_id TEXT NOT NULL,
            src_kind TEXT NOT NULL,
            dst_id TEXT NOT NULL,
            dst_kind TEXT NOT NULL,
            relation TEXT NOT NULL,
            PRIMARY KEY (src_id, dst_id, relation)
        );
        CREATE INDEX IF NOT EXISTS idx_brain_edges_dst ON brain_edges(dst_id);
        ",
    )
    .map_err(|e| AppError::storage(format!("初始化 FTS5/知识图谱表失败: {e}")))
}

/// Rebuild FTS5 index and typed knowledge graph edges inside a single atomic transaction.
pub fn reindex_brain(conn: &Connection, snap: &WorkspaceSnapshot) -> Result<(), AppError> {
    ensure_brain_schema(conn)?;

    // Lookup map from lowercased title -> (id, kind) for resolving [[wikilinks]]
    let mut title_index: HashMap<String, (String, &'static str)> = HashMap::new();
    for n in &snap.notes {
        if !n.title.trim().is_empty() {
            title_index.insert(n.title.trim().to_lowercase(), (n.id.clone(), "note"));
        }
    }
    for t in &snap.tasks {
        if !t.title.trim().is_empty() {
            title_index
                .entry(t.title.trim().to_lowercase())
                .or_insert_with(|| (t.id.clone(), "task"));
        }
    }
    for e in &snap.events {
        if !e.title.trim().is_empty() {
            title_index
                .entry(e.title.trim().to_lowercase())
                .or_insert_with(|| (e.id.clone(), "event"));
        }
    }

    let id_kind: HashMap<String, &'static str> = snap
        .notes
        .iter()
        .map(|n| (n.id.clone(), "note"))
        .chain(snap.tasks.iter().map(|t| (t.id.clone(), "task")))
        .chain(snap.events.iter().map(|e| (e.id.clone(), "event")))
        .chain(snap.habits.iter().map(|h| (h.id.clone(), "habit")))
        .collect();

    let tx = conn
        .unchecked_transaction()
        .map_err(|e| AppError::storage(format!("开启 FTS5 索引事务失败: {e}")))?;

    tx.execute("DELETE FROM brain_fts", [])
        .map_err(|e| AppError::storage(format!("清理 FTS5 失败: {e}")))?;
    tx.execute("DELETE FROM brain_edges", [])
        .map_err(|e| AppError::storage(format!("清理图谱边失败: {e}")))?;

    {
        let mut fts_stmt = tx
            .prepare_cached("INSERT INTO brain_fts (entity_id, kind, title, body) VALUES (?1, ?2, ?3, ?4)")
            .map_err(|e| AppError::storage(format!("准备 FTS5 写入失败: {e}")))?;
        let mut edge_stmt = tx
            .prepare_cached(
                "INSERT OR IGNORE INTO brain_edges (src_id, src_kind, dst_id, dst_kind, relation) VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(|e| AppError::storage(format!("准备图谱边写入失败: {e}")))?;

        let mut insert_edge = |src_id: &str, src_kind: &str, dst_id: &str, dst_kind: &str, rel: &str| {
            let _ = edge_stmt.execute(params![src_id, src_kind, dst_id, dst_kind, rel]);
        };

        for t in &snap.tasks {
            let body = format!(
                "{} {} {}",
                t.description.as_deref().unwrap_or(""),
                t.tags.join(" "),
                t.subtasks.iter().map(|s| s.title.as_str()).collect::<Vec<_>>().join(" ")
            );
            let _ = fts_stmt.execute(params![t.id, "task", t.title, body]);
            if let Some(nid) = &t.linked_note_id {
                insert_edge(&t.id, "task", nid, "note", "linked_note");
            }
            for text in [t.title.as_str(), t.description.as_deref().unwrap_or("")] {
                for target in extract_wikilinks(text) {
                    if let Some((dst_id, dst_kind)) = title_index.get(&target.to_lowercase()) {
                        if dst_id != &t.id {
                            insert_edge(&t.id, "task", dst_id, dst_kind, "wikilink");
                        }
                    }
                }
            }
        }

        for e in &snap.events {
            let body = format!("{} {}–{}", e.date, e.start_time, e.end_time);
            let _ = fts_stmt.execute(params![e.id, "event", e.title, body]);
            for tid in &e.linked_task_ids {
                insert_edge(&e.id, "event", tid, "task", "linked_task");
            }
            for nid in &e.linked_note_ids {
                insert_edge(&e.id, "event", nid, "note", "linked_note");
            }
            for target in extract_wikilinks(&e.title) {
                if let Some((dst_id, dst_kind)) = title_index.get(&target.to_lowercase()) {
                    if dst_id != &e.id {
                        insert_edge(&e.id, "event", dst_id, dst_kind, "wikilink");
                    }
                }
            }
        }

        for n in &snap.notes {
            let body = n
                .blocks
                .iter()
                .map(|b| b.content.as_str())
                .collect::<Vec<_>>()
                .join("\n");
            let _ = fts_stmt.execute(params![n.id, "note", n.title, body]);
            for b in &n.blocks {
                if let Some(ent_id) = &b.linked_entity_id {
                    let dst_kind = id_kind.get(ent_id).copied().unwrap_or("task");
                    insert_edge(&n.id, "note", ent_id, dst_kind, "block_link");
                }
                for target in extract_wikilinks(&b.content) {
                    if let Some((dst_id, dst_kind)) = title_index.get(&target.to_lowercase()) {
                        if dst_id != &n.id {
                            insert_edge(&n.id, "note", dst_id, dst_kind, "wikilink");
                        }
                    }
                }
            }
        }

        for h in &snap.habits {
            let _ = fts_stmt.execute(params![h.id, "habit", h.name, format!("{} 次打卡", h.completed_dates.len())]);
        }

        for feed in &snap.rss_feeds {
            for art in &feed.items {
                let id = format!("{}:{}", feed.id, art.id);
                let _ = fts_stmt.execute(params![id, "rss", art.title, art.summary]);
                if let Some(nid) = &art.saved_note_id {
                    insert_edge(&id, "rss", nid, "note", "saved_note");
                }
            }
        }
    }

    tx.commit()
        .map_err(|e| AppError::storage(format!("提交 FTS5 索引失败: {e}")))
}

fn sanitize_fts_query(raw: &str) -> Option<String> {
    let tokens: Vec<String> = raw
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|t| !t.trim().is_empty())
        .map(|t| format!("\"{}\"*", t.replace('"', "")))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" OR "))
    }
}

fn entity_lookup(snap: &WorkspaceSnapshot) -> HashMap<String, (String, String, String)> {
    // id -> (kind, title, snippet)
    let mut map = HashMap::new();
    for t in &snap.tasks {
        let sn = t
            .description
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                format!(
                    "{} · {}",
                    if t.completed { "已完成" } else { "待办" },
                    t.due_date.as_deref().unwrap_or("无截止日")
                )
            });
        map.insert(t.id.clone(), ("task".into(), t.title.clone(), sn));
    }
    for e in &snap.events {
        map.insert(
            e.id.clone(),
            ("event".into(), e.title.clone(), format!("{} {}–{}", e.date, e.start_time, e.end_time)),
        );
    }
    for n in &snap.notes {
        let sn: String = n
            .blocks
            .iter()
            .map(|b| b.content.trim())
            .filter(|s| !s.is_empty())
            .take(2)
            .collect::<Vec<_>>()
            .join(" · ")
            .chars()
            .take(140)
            .collect();
        map.insert(n.id.clone(), ("note".into(), n.title.clone(), sn));
    }
    for h in &snap.habits {
        map.insert(
            h.id.clone(),
            ("habit".into(), h.name.clone(), format!("累计打卡 {} 次", h.completed_dates.len())),
        );
    }
    for f in &snap.rss_feeds {
        for a in &f.items {
            map.insert(
                format!("{}:{}", f.id, a.id),
                ("rss".into(), a.title.clone(), a.summary.chars().take(120).collect()),
            );
        }
    }
    map
}

fn load_neighbors(
    conn: &Connection,
    entity_id: &str,
    lookup: &HashMap<String, (String, String, String)>,
) -> Vec<BrainRelation> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    if let Ok(mut stmt) = conn.prepare_cached(
        "SELECT dst_id, relation FROM brain_edges WHERE src_id = ?1
         UNION
         SELECT src_id, 'backlink_' || relation FROM brain_edges WHERE dst_id = ?1",
    ) {
        if let Ok(rows) = stmt.query_map(params![entity_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            for row in rows.flatten() {
                if seen.insert(row.0.clone()) {
                    if let Some((kind, title, _)) = lookup.get(&row.0) {
                        out.push(BrainRelation {
                            entity_id: row.0,
                            kind: kind.clone(),
                            title: title.clone(),
                            relation: row.1,
                        });
                    }
                }
            }
        }
    }
    out
}

/// Hybrid SQLite FTS5 + CJK substring + 1-hop typed knowledge graph search.
pub fn search_brain(
    conn: &Connection,
    snap: &WorkspaceSnapshot,
    query: &str,
    limit: usize,
) -> Result<Vec<BrainSearchHit>, AppError> {
    ensure_brain_schema(conn)?;
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let lookup = entity_lookup(snap);
    let mut scores: HashMap<String, f64> = HashMap::new();

    // 1. SQLite FTS5 BM25 search
    if let Some(fts_q) = sanitize_fts_query(q) {
        if let Ok(mut stmt) = conn.prepare_cached(
            "SELECT entity_id, -bm25(brain_fts, 2.0, 1.0) AS score
             FROM brain_fts WHERE brain_fts MATCH ?1 ORDER BY score DESC LIMIT ?2",
        ) {
            if let Ok(rows) = stmt.query_map(params![fts_q, (limit * 2) as i64], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?))
            }) {
                for (id, sc) in rows.flatten() {
                    *scores.entry(id).or_insert(0.0) += sc.max(0.5) + 2.0;
                }
            }
        }
    }

    // 2. CJK-friendly substring scoring (unicode61 does not segment continuous Chinese phrases)
    let ql = q.to_lowercase();
    let terms: Vec<&str> = ql.split_whitespace().filter(|s| !s.is_empty()).collect();
    for (id, (_kind, title, snippet)) in &lookup {
        let tl = title.to_lowercase();
        let sl = snippet.to_lowercase();
        let mut bonus = 0.0;
        if tl.contains(&ql) {
            bonus += 5.0;
        } else if sl.contains(&ql) {
            bonus += 2.5;
        }
        for term in &terms {
            if tl.contains(term) {
                bonus += 1.8;
            } else if sl.contains(term) {
                bonus += 0.8;
            }
        }
        if bonus > 0.0 {
            *scores.entry(id.clone()).or_insert(0.0) += bonus;
        }
    }

    // 3. 1-hop knowledge graph expansion from top seeds (RRF-style boost)
    let mut seeds: Vec<(String, f64)> = scores.iter().map(|(k, v)| (k.clone(), *v)).collect();
    seeds.sort_by(|a, b| b.1.total_cmp(&a.1));
    for (seed_id, seed_score) in seeds.into_iter().take(4) {
        for rel in load_neighbors(conn, &seed_id, &lookup) {
            *scores.entry(rel.entity_id).or_insert(0.0) += (seed_score * 0.45).max(0.6);
        }
    }

    let mut ranked: Vec<(String, f64)> = scores.into_iter().collect();
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    let mut results = Vec::new();
    for (id, score) in ranked.into_iter().take(limit.max(1)) {
        if let Some((kind, title, snippet)) = lookup.get(&id) {
            let relations = load_neighbors(conn, &id, &lookup);
            results.push(BrainSearchHit {
                id,
                kind: kind.clone(),
                title: title.clone(),
                snippet: snippet.clone(),
                score: (score * 100.0).round() / 100.0,
                relations,
            });
        }
    }
    Ok(results)
}

/// Build a GBrain-style cited meeting/topic briefing with explicit information gaps.
pub fn build_brain_briefing(
    conn: &Connection,
    snap: &WorkspaceSnapshot,
    query: &str,
    today_iso: &str,
) -> Result<BrainBriefing, AppError> {
    let q = query.trim();
    let target_event = if q.is_empty() {
        snap.events
            .iter()
            .filter(|e| e.date.as_str() >= today_iso)
            .min_by(|a, b| a.date.cmp(&b.date).then_with(|| a.start_time.cmp(&b.start_time)))
    } else {
        let ql = q.to_lowercase();
        snap.events
            .iter()
            .find(|e| e.id == q || e.title.to_lowercase().contains(&ql))
    };

    let subject = if let Some(ev) = target_event {
        format!("{} ({} {}–{})", ev.title, ev.date, ev.start_time, ev.end_time)
    } else if !q.is_empty() {
        q.to_string()
    } else {
        format!("今日重点简报 ({today_iso})")
    };

    let search_q = target_event.map(|e| e.title.as_str()).unwrap_or(q);
    let hits = if search_q.is_empty() {
        vec![]
    } else {
        search_brain(conn, snap, search_q, 6)?
    };

    let mut citations = Vec::new();
    let mut seen_cite = HashSet::new();
    let mut open_actions = Vec::new();
    let mut gaps = Vec::new();
    let mut lines = vec![format!("📋 会前/主题简报：{subject}")];

    let mut push_cite = |id: &str, kind: &str, title: &str| -> bool {
        if seen_cite.insert(id.to_string()) {
            citations.push(BrainCitation {
                id: id.to_string(),
                kind: kind.to_string(),
                title: title.to_string(),
            });
            true
        } else {
            false
        }
    };

    if let Some(ev) = target_event {
        push_cite(&ev.id, "event", &ev.title);
        if let Some(url) = &ev.meeting_url {
            lines.push(format!("• 会议链接：{url}"));
        }
        if ev.linked_note_ids.is_empty() {
            gaps.push(format!("日程「{}」尚未关联任何笔记，建议会前建一份议程记录。", ev.title));
        } else {
            for nid in &ev.linked_note_ids {
                if let Some(note) = snap.notes.iter().find(|n| &n.id == nid) {
                    push_cite(&note.id, "note", &note.title);
                    let preview: String = note
                        .blocks
                        .iter()
                        .map(|b| b.content.trim())
                        .filter(|s| !s.is_empty())
                        .take(3)
                        .collect::<Vec<_>>()
                        .join("；")
                        .chars()
                        .take(180)
                        .collect();
                    lines.push(format!("• 关联笔记 [{title}]：{preview}", title = note.title));
                }
            }
        }
        if ev.linked_task_ids.is_empty() {
            gaps.push(format!("日程「{}」未关联前置任务，请确认是否遗漏待确认事项。", ev.title));
        } else {
            for tid in &ev.linked_task_ids {
                if let Some(t) = snap.tasks.iter().find(|x| &x.id == tid) {
                    push_cite(&t.id, "task", &t.title);
                    if !t.completed {
                        open_actions.push(format!("[{}] {}", t.priority, t.title));
                    }
                    lines.push(format!(
                        "• 关联任务 [{}]：{}（{}）",
                        t.title,
                        if t.completed { "已完成" } else { "进行中/待办" },
                        t.due_date.as_deref().unwrap_or("无截止日")
                    ));
                }
            }
        }
    }

    for hit in &hits {
        if !push_cite(&hit.id, &hit.kind, &hit.title) {
            continue;
        }
        lines.push(format!("• 相关记忆 [{}]：{}", hit.title, hit.snippet));
        if hit.kind == "task" {
            if let Some(t) = snap.tasks.iter().find(|x| x.id == hit.id && !x.completed) {
                open_actions.push(format!("[{}] {}", t.priority, t.title));
            }
        }
    }

    if citations.is_empty() {
        gaps.push(format!("知识库中暂无与「{subject}」直接相关的笔记或任务，请先核对外部工具或新建笔记。"));
    }

    if !gaps.is_empty() {
        lines.push(String::new());
        lines.push("【信息缺口提醒】".into());
        for g in &gaps {
            lines.push(format!("• {g}"));
        }
    }

    Ok(BrainBriefing {
        subject,
        summary: lines.join("\n"),
        open_actions,
        citations,
        gaps,
    })
}
