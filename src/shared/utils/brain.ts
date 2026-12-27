import type { WorkspaceSnapshot } from "@shared/types/workspace";
import { getTodayISO } from "./date";

export interface BrainRelation {
  entityId: string;
  kind: "task" | "event" | "note" | "habit" | "rss";
  title: string;
  relation: string;
}

export interface BrainSearchHit {
  id: string;
  kind: "task" | "event" | "note" | "habit" | "rss";
  title: string;
  snippet: string;
  score: number;
  relations: BrainRelation[];
}

export interface BrainCitation {
  id: string;
  kind: "task" | "event" | "note" | "habit" | "rss";
  title: string;
}

export interface BrainBriefing {
  subject: string;
  summary: string;
  openActions: string[];
  citations: BrainCitation[];
  gaps: string[];
}

/** Extract unique `[[Target]]` or `[[Target|Alias]]` wikilinks from text. */
export function extractWikilinks(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/\[\[([^\[\]\n]+?)\]\]/g)) {
    const raw = (m[1].split("|")[0] ?? "").trim();
    const key = raw.toLowerCase();
    if (raw && !seen.has(key)) {
      seen.add(key);
      out.push(raw);
    }
  }
  return out;
}

interface EntityNode {
  id: string;
  kind: BrainSearchHit["kind"];
  title: string;
  body: string;
  snippet: string;
}

function buildGraphIndex(ws: WorkspaceSnapshot) {
  const nodes = new Map<string, EntityNode>();
  const titleIndex = new Map<string, { id: string; kind: BrainSearchHit["kind"] }>();
  const adj = new Map<string, { dstId: string; relation: string }[]>();

  const addNode = (n: EntityNode) => {
    nodes.set(n.id, n);
    const key = n.title.trim().toLowerCase();
    if (key && !titleIndex.has(key)) titleIndex.set(key, { id: n.id, kind: n.kind });
  };
  const addEdge = (srcId: string, dstId: string, relation: string) => {
    if (!srcId || !dstId || srcId === dstId) return;
    const fwd = adj.get(srcId) ?? [];
    if (!fwd.some((e) => e.dstId === dstId && e.relation === relation)) {
      fwd.push({ dstId, relation });
      adj.set(srcId, fwd);
    }
    const revRel = `backlink_${relation}`;
    const rev = adj.get(dstId) ?? [];
    if (!rev.some((e) => e.dstId === srcId && e.relation === revRel)) {
      rev.push({ dstId: srcId, relation: revRel });
      adj.set(dstId, rev);
    }
  };

  for (const n of ws.notes) {
    const body = n.blocks.map((b) => b.content).join("\n");
    const snippet = n.blocks.map((b) => b.content.trim()).filter(Boolean).slice(0, 2).join(" · ").slice(0, 140);
    addNode({ id: n.id, kind: "note", title: n.title, body, snippet });
  }
  for (const t of ws.tasks) {
    const body = `${t.description ?? ""} ${t.tags.join(" ")} ${t.subtasks.map((s) => s.title).join(" ")}`;
    const snippet = t.description?.trim() || `${t.completed ? "已完成" : "待办"} · ${t.dueDate ?? "无截止日"}`;
    addNode({ id: t.id, kind: "task", title: t.title, body, snippet });
  }
  for (const e of ws.events) {
    const snippet = `${e.date} ${e.startTime}–${e.endTime}`;
    addNode({ id: e.id, kind: "event", title: e.title, body: snippet, snippet });
  }
  for (const h of ws.habits) {
    addNode({ id: h.id, kind: "habit", title: h.name, body: "", snippet: `累计打卡 ${h.completedDates.length} 次` });
  }
  for (const f of ws.rssFeeds ?? []) {
    for (const a of f.items) {
      addNode({ id: `${f.id}:${a.id}`, kind: "rss", title: a.title, body: a.summary, snippet: a.summary.slice(0, 120) });
    }
  }

  const wireWikilinks = (srcId: string, text: string) => {
    for (const target of extractWikilinks(text)) {
      const hit = titleIndex.get(target.toLowerCase());
      if (hit) addEdge(srcId, hit.id, "wikilink");
    }
  };

  for (const t of ws.tasks) {
    if (t.linkedNoteId) addEdge(t.id, t.linkedNoteId, "linked_note");
    wireWikilinks(t.id, `${t.title}\n${t.description ?? ""}`);
  }
  for (const e of ws.events) {
    e.linkedTaskIds.forEach((tid) => addEdge(e.id, tid, "linked_task"));
    e.linkedNoteIds.forEach((nid) => addEdge(e.id, nid, "linked_note"));
    wireWikilinks(e.id, e.title);
  }
  for (const n of ws.notes) {
    for (const b of n.blocks) {
      if (b.linkedEntityId) addEdge(n.id, b.linkedEntityId, "block_link");
      wireWikilinks(n.id, b.content);
    }
  }
  for (const f of ws.rssFeeds ?? []) {
    for (const a of f.items) {
      if (a.savedNoteId) addEdge(`${f.id}:${a.id}`, a.savedNoteId, "saved_note");
    }
  }

  return { nodes, titleIndex, adj };
}

export function getEntityRelations(ws: WorkspaceSnapshot, entityId: string): BrainRelation[] {
  const { nodes, adj } = buildGraphIndex(ws);
  const seen = new Set<string>();
  const out: BrainRelation[] = [];
  for (const edge of adj.get(entityId) ?? []) {
    const n = nodes.get(edge.dstId);
    if (n && !seen.has(n.id)) {
      seen.add(n.id);
      out.push({ entityId: n.id, kind: n.kind, title: n.title, relation: edge.relation });
    }
  }
  return out;
}

export function resolveWikilinkTarget(ws: WorkspaceSnapshot, rawTarget: string): { id: string; kind: BrainSearchHit["kind"] } | null {
  const key = rawTarget.split("|")[0].trim().toLowerCase();
  if (!key) return null;
  const { titleIndex } = buildGraphIndex(ws);
  return titleIndex.get(key) ?? null;
}

/** Pure-TS hybrid keyword + 1-hop typed knowledge graph search (mirrors Rust SQLite FTS5 + brain_edges). */
export function searchMemoryGraph(ws: WorkspaceSnapshot, query: string, limit = 8): BrainSearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const { nodes, adj } = buildGraphIndex(ws);
  const terms = q.split(/[\s,，。；;、]+/).filter(Boolean);
  const scores = new Map<string, number>();

  for (const [id, node] of nodes) {
    const tl = node.title.toLowerCase();
    const bl = node.body.toLowerCase();
    let score = 0;
    if (tl === q) score += 10;
    else if (tl.includes(q)) score += 6;
    else if (bl.includes(q)) score += 3;
    for (const term of terms) {
      if (term.length < 2 && terms.length > 1) continue;
      if (tl.includes(term)) score += 2.2;
      else if (bl.includes(term)) score += 1.0;
    }
    if (score > 0) scores.set(id, score);
  }

  // 1-hop graph expansion from top seeds
  const seeds = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  for (const [seedId, seedScore] of seeds) {
    for (const edge of adj.get(seedId) ?? []) {
      if (nodes.has(edge.dstId)) {
        scores.set(edge.dstId, (scores.get(edge.dstId) ?? 0) + Math.max(0.6, seedScore * 0.45));
      }
    }
  }

  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([id, score]) => {
      const node = nodes.get(id)!;
      const seen = new Set<string>();
      const relations: BrainRelation[] = [];
      for (const edge of adj.get(id) ?? []) {
        const dst = nodes.get(edge.dstId);
        if (dst && !seen.has(dst.id)) {
          seen.add(dst.id);
          relations.push({ entityId: dst.id, kind: dst.kind, title: dst.title, relation: edge.relation });
        }
      }
      return { id, kind: node.kind, title: node.title, snippet: node.snippet, score: Math.round(score * 100) / 100, relations };
    });
}

/** Build a GBrain-style cited meeting/topic briefing with explicit information gaps. */
export function buildCitedBriefing(ws: WorkspaceSnapshot, query = "", todayISO = getTodayISO()): BrainBriefing {
  const q = query.trim();
  const targetEvent = q
    ? ws.events.find((e) => e.id === q || e.title.toLowerCase().includes(q.toLowerCase()))
    : [...ws.events].filter((e) => e.date >= todayISO).sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`))[0];

  const subject = targetEvent
    ? `${targetEvent.title}（${targetEvent.date} ${targetEvent.startTime}–${targetEvent.endTime}）`
    : q || `今日重点简报（${todayISO}）`;

  const hits = searchMemoryGraph(ws, targetEvent?.title ?? q, 6);
  const citations: BrainCitation[] = [];
  const seen = new Set<string>();
  const openActions: string[] = [];
  const gaps: string[] = [];
  const lines = [`📋 会前 / 主题简报：${subject}`, ""];

  const cite = (id: string, kind: BrainCitation["kind"], title: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      citations.push({ id, kind, title });
    }
  };

  if (targetEvent) {
    cite(targetEvent.id, "event", targetEvent.title);
    if (targetEvent.meetingUrl) lines.push(`• 会议入口：${targetEvent.meetingUrl}`);
    if (targetEvent.linkedNoteIds.length === 0) {
      gaps.push(`日程「${targetEvent.title}」尚未关联笔记，建议会前补一份简短议程。`);
    } else {
      for (const nid of targetEvent.linkedNoteIds) {
        const note = ws.notes.find((n) => n.id === nid);
        if (!note) continue;
        cite(note.id, "note", note.title);
        const preview = note.blocks.map((b) => b.content.trim()).filter(Boolean).slice(0, 3).join("；").slice(0, 160);
        lines.push(`• 关联笔记 [${note.title}]：${preview}`);
      }
    }
    if (targetEvent.linkedTaskIds.length === 0) {
      gaps.push(`日程「${targetEvent.title}」未关联前置任务，请确认是否遗漏待办项。`);
    } else {
      for (const tid of targetEvent.linkedTaskIds) {
        const task = ws.tasks.find((t) => t.id === tid);
        if (!task) continue;
        cite(task.id, "task", task.title);
        if (!task.completed) openActions.push(task.title);
        lines.push(`• 关联任务 [${task.title}]：${task.completed ? "已完成" : "待推进"}（${task.dueDate ?? "无截止日"}）`);
      }
    }
  }

  for (const hit of hits) {
    if (seen.has(hit.id)) continue;
    cite(hit.id, hit.kind, hit.title);
    lines.push(`• 相关记忆 [${hit.title}]：${hit.snippet}`);
    if (hit.kind === "task") {
      const task = ws.tasks.find((t) => t.id === hit.id && !t.completed);
      if (task) openActions.push(task.title);
    }
  }

  if (citations.length === 0) {
    gaps.push(`当前知识库中暂无与「${subject}」直接相关的笔记或任务，建议核对飞书 / 邮件或先记一条速记。`);
  }

  if (gaps.length > 0) {
    lines.push("", "【信息缺口提醒】", ...gaps.map((g) => `• ${g}`));
  }

  return { subject, summary: lines.join("\n"), openActions, citations, gaps };
}
