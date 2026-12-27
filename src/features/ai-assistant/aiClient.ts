import { callMcpTool, getLocalSecrets, getMeetingBriefingNative, parseEnvMap, probeMcpTools, runCliSkillSync } from "@shared/api/tauriBridge";
import type { AiConfig, CalendarEvent, EventColor, McpServerConfig, McpToolInfo, NotePage, Priority, TaskItem, WorkspaceSnapshot } from "@shared/types/workspace";
import { buildCitedBriefing, searchMemoryGraph, type BrainCitation } from "@shared/utils/brain";
import { parseMinutes } from "@shared/utils/calendarLayout";
import { computeStreak, getTodayISO } from "@shared/utils/date";

export type AiPresetAction = "plan_today" | "daily_review" | "decompose_goal" | "meeting_briefing";
export interface AiSuggestedTask { title: string; priority: Priority; scheduledTime?: string; tags?: string[]; }
export interface AiToolTrace { id: string; serverName: string; toolName: string; ok: boolean; summary: string; }
export interface PendingToolApproval { serverName: string; toolName: string; argsPreview: string; }
export interface AiChatMessage { id: string; role: "user" | "assistant"; content: string; createdAt: string; mode?: "online" | "offline"; suggestedTasks?: AiSuggestedTask[]; citations?: BrainCitation[]; toolTraces?: AiToolTrace[]; errorNote?: string; }
export interface AiResponse { content: string; mode: "online" | "offline"; suggestedTasks: AiSuggestedTask[]; citations?: BrainCitation[]; toolTraces?: AiToolTrace[]; errorNote?: string; }
export interface AiWorkspaceMutator {
  addTask: (p: { title: string; priority?: Priority; dueDate?: string; scheduledTime?: string; tags?: string[] }) => TaskItem;
  addEvent: (p: Omit<CalendarEvent, "id">) => CalendarEvent;
  addNote: (title: string, content: string) => NotePage;
  mergeExternal: (p: { tasks?: TaskItem[]; events?: CalendarEvent[]; notes?: NotePage[] }) => void;
}

const SLOTS = [
  { start: 540, end: 600, label: "09:00 - 10:00", startTime: "09:00" },
  { start: 690, end: 750, label: "11:30 - 12:30", startTime: "11:30" },
  { start: 780, end: 840, label: "13:00 - 14:00", startTime: "13:00" },
  { start: 975, end: 1050, label: "16:15 - 17:30", startTime: "16:15" },
  { start: 1080, end: 1140, label: "18:00 - 19:00", startTime: "18:00" },
  { start: 1230, end: 1290, label: "20:30 - 21:30", startTime: "20:30" },
];
const PRIO_ORDER: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
const MUTATING_RE = /(^|_|-)(write|create|delete|remove|rm|update|edit|modify|move|rename|post|send|put|patch|close|merge|assign|archive|publish|add|set|append|insert|comment)(_|-|$)/i;
const mcpToolsCache = new Map<string, { at: number; tools: McpToolInfo[] }>();

function buildWorkspaceContext(ws: WorkspaceSnapshot, prompt = ""): { text: string; citations: BrainCitation[] } {
  const today = getTodayISO();
  const todayEvs = ws.events.filter((e) => e.date === today).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const pending = ws.tasks.filter((t) => !t.completed), done = ws.tasks.filter((t) => t.completed);
  const hits = prompt.trim() ? searchMemoryGraph(ws, prompt, 5) : [];
  const citations: BrainCitation[] = hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title }));
  const memoryLines = hits.length
    ? [`检索到的相关记忆（含 [[双链]] 关联）：`, ...hits.map((h) => `- [${h.kind}:${h.title}] ${h.snippet}${h.relations.length ? ` (关联: ${h.relations.slice(0, 3).map((r) => r.title).join("、")})` : ""}`)]
    : [];
  const text = [
    `当前日期：${today}`,
    `未完成任务(${pending.length})：${pending.slice(0, 8).map((t) => `[${t.priority}] ${t.title}${t.scheduledTime ? `(${t.scheduledTime})` : ""}`).join("；") || "无"}`,
    `已完成任务(${done.length})：${done.map((t) => t.title).join("；") || "无"}`,
    `今日日程(${todayEvs.length})：${todayEvs.map((e) => `${e.startTime}-${e.endTime} ${e.title}`).join("；") || "无"}`,
    `习惯状态：${ws.habits.map((h) => `${h.name}(${h.completedDates.includes(today) ? "今日已完成" : "待打卡"}, 连胜${computeStreak(h.completedDates, today).current}天)`).join("；") || "无"}`,
    `笔记列表：${ws.notes.map((n) => n.title).join("；") || "无"}`,
    ...memoryLines,
  ].join("\n");
  return { text, citations };
}

async function runOfflineMeetingBriefing(ws: WorkspaceSnapshot, query = ""): Promise<AiResponse> {
  const today = getTodayISO();
  const cleanQ = /^(会前简报|简报|Meeting Briefing|Briefing)$/i.test(query.trim()) ? "" : query.trim();
  const native = await getMeetingBriefingNative(cleanQ, today);
  const briefing = native ?? buildCitedBriefing(ws, cleanQ, today);
  return {
    content: briefing.summary,
    mode: "offline",
    citations: briefing.citations,
    suggestedTasks: briefing.openActions.slice(0, 3).map((title) => ({ title: `会前确认：${title}`, priority: "high" as Priority, tags: ["会前简报"] })),
  };
}

function runOfflinePlanToday(ws: WorkspaceSnapshot): AiResponse {
  const today = getTodayISO();
  const todayEvs = ws.events.filter((e) => e.date === today).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const busy = todayEvs.map((e) => ({ start: parseMinutes(e.startTime), end: parseMinutes(e.endTime) }));
  const free = SLOTS.filter((s) => !busy.some((b) => s.start < b.end && s.end > b.start));
  const pending = ws.tasks.filter((t) => !t.completed).sort((a, b) => PRIO_ORDER[a.priority] - PRIO_ORDER[b.priority]);
  const focus = pending.filter((t) => !t.scheduledTime).length ? pending.filter((t) => !t.scheduledTime) : pending;
  const habits = ws.habits.filter((h) => !h.completedDates.includes(today));
  const lines = [`📅 今日时间建议（${today} · 本地整理）`, ""];
  if (todayEvs.length) { lines.push("【已安排的日程】", ...todayEvs.map((e) => `• ${e.startTime} - ${e.endTime}  ${e.title}`), ""); }
  lines.push("【推荐专注时段】");
  if (!focus.length) lines.push("• 今天暂时没有未完成的待办，留出一段空白沉淀笔记或规划明天吧。");
  else focus.slice(0, Math.max(2, free.length)).forEach((t, i) => lines.push(`• ${free[i]?.label ?? "灵活空闲时段"}：推进「${t.title}」（${t.priority === "high" ? "重要" : t.priority === "medium" ? "普通" : "轻松"}）`));
  if (habits.length) lines.push("", `【习惯轻提醒】今天还有 ${habits.length} 项待打卡：${habits.map((h) => h.name).join("、")}`);
  return {
    content: lines.join("\n"), mode: "offline",
    suggestedTasks: [
      ...(focus[0] ? [{ title: `专注推进：「${focus[0].title}」的第一小步`, priority: "high" as Priority, scheduledTime: free[0]?.startTime ?? "16:30", tags: ["AI建议", "专注"] }] : []),
      { title: "花 15 分钟整理零碎消息与收尾事项", priority: "low", scheduledTime: free[1]?.startTime ?? "18:00", tags: ["AI建议", "收尾"] },
      ...(habits[0] ? [{ title: `打卡今日习惯：${habits[0].name}`, priority: "medium" as Priority, scheduledTime: "20:30", tags: ["习惯"] }] : []),
    ],
  };
}

function runOfflineDailyReview(ws: WorkspaceSnapshot): AiResponse {
  const today = getTodayISO();
  const done = ws.tasks.filter((t) => t.completed), pendingHigh = ws.tasks.filter((t) => !t.completed && t.priority === "high");
  const doneHabits = ws.habits.filter((h) => h.completedDates.includes(today));
  const topStreak = ws.habits.reduce((m, h) => Math.max(m, computeStreak(h.completedDates, today).current), 0);
  const rate = ws.tasks.length ? Math.round((done.length / ws.tasks.length) * 100) : 0;
  return {
    content: [
      `📊 今日小结（${today} · 本地整理）`, "", "【今日一览】",
      `• 任务完成：${done.length} / ${ws.tasks.length}（${rate}%）`,
      `• 今日日程：${ws.events.filter((e) => e.date === today).length} 场`,
      `• 习惯打卡：${doneHabits.length} / ${ws.habits.length}（当前连续 ${topStreak} 天）`,
      `• 笔记记录：共 ${ws.notes.length} 篇`, "", "【亮点与提醒】",
      done.length ? `• 今天已完成：${done.map((t) => `「${t.title}」`).join("、")}` : "• 今天还没有勾选完成项，不妨挑一件最重要的事拆成 25 分钟的小步。",
      pendingHigh.length ? `• 还有 ${pendingHigh.length} 件重要事项待推进：${pendingHigh.map((t) => `「${t.title}」`).join("、")}` : "• 重要事项都已经顺利完成，今天的节奏很从容。",
    ].join("\n"),
    mode: "offline",
    suggestedTasks: [
      ...(pendingHigh[0] ? [{ title: `明天先推进：${pendingHigh[0].title}`, priority: "high" as Priority, scheduledTime: "09:30", tags: ["小结"] }] : []),
      { title: "在笔记里随手记下今天的 3 点收获", priority: "medium", scheduledTime: "21:00", tags: ["小结"] },
    ],
  };
}

function runOfflineDecomposeGoal(ws: WorkspaceSnapshot, customGoal?: string): AiResponse {
  const primary = ws.tasks.filter((t) => !t.completed).sort((a, b) => PRIO_ORDER[a.priority] - PRIO_ORDER[b.priority])[0];
  const isPreset = !customGoal || /^(拆任务|拆步骤|Split Goal|Break Down)$/i.test(customGoal) || customGoal.includes("拆解为可执行的子任务清单");
  const clean = isPreset ? "" : customGoal.replace(/^(请帮我|帮我|请)?(拆解|分解|拆分)(当前)?(目标|任务|步骤)[:：]?\s*/i, "").trim();
  const title = clean.length > 2 ? clean : primary?.title ?? "把本周最重要的事稳步推进完";
  const suggestedTasks: AiSuggestedTask[] = [
    { title: `先想清楚「${title}」做到什么程度就算完成`, priority: "high", scheduledTime: "09:30", tags: ["步骤拆解", "梳理"] },
    { title: `整理「${title}」需要用到的参考资料与前提`, priority: "medium", scheduledTime: "11:00", tags: ["步骤拆解", "准备"] },
    { title: `留出一段专注时间，完成「${title}」的主体部分`, priority: "high", scheduledTime: "14:00", tags: ["步骤拆解", "推进"] },
    { title: `回头检查一遍，并在笔记里记下「${title}」的小结`, priority: "medium", scheduledTime: "17:00", tags: ["步骤拆解", "小结"] },
  ];
  return {
    content: [`🎯 拆分思路：「${title}」`, "", "按“理清边界 → 准备材料 → 专注推进 → 简单复盘”四步拆成更容易动手的小步：", ...suggestedTasks.map((t, i) => `${i + 1}. ${t.title}（建议 ${t.scheduledTime}）`), "", "点击下方按钮即可一键加入待办。"].join("\n"),
    mode: "offline", suggestedTasks,
  };
}

function runOfflineGeneral(prompt: string, ws: WorkspaceSnapshot): AiResponse {
  const l = prompt.toLowerCase();
  if (/简报|会前|briefing/.test(l)) {
    const b = buildCitedBriefing(ws, prompt.replace(/^(请帮我|帮我|生成|给我)?(做个|一份)?(会前)?简报[:：]?\s*/i, ""), getTodayISO());
    return { content: b.summary, mode: "offline", citations: b.citations, suggestedTasks: b.openActions.slice(0, 3).map((title) => ({ title: `跟进：${title}`, priority: "high" as Priority, tags: ["简报"] })) };
  }
  if (/复盘|总结|小结|进度|recap/.test(l)) return runOfflineDailyReview(ws);
  if (/规划|时间块|排期|日程|排今天/.test(l)) return runOfflinePlanToday(ws);
  if (/拆解|分解|拆分|拆步骤|目标|计划|break down/.test(l)) return runOfflineDecomposeGoal(ws, prompt);
  const hits = searchMemoryGraph(ws, prompt, 4);
  const pending = ws.tasks.filter((t) => !t.completed).length, todayEvs = ws.events.filter((e) => e.date === getTodayISO()).length;
  const hitLines = hits.length
    ? ["", "【已从本地知识库检索到相关记忆】", ...hits.map((h) => `• [${h.title}] ${h.snippet}`)]
    : ["", "【信息缺口】当前笔记与任务中未检索到与该主题直接相关的历史记录。"];
  return {
    content: [`好呀，已经记下你的问题：「${prompt}」`, ...hitLines, "", `手头当前有 ${pending} 件未完成待办、${todayEvs} 场今日日程和 ${ws.notes.length} 篇笔记。`].join("\n"),
    mode: "offline",
    citations: hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title })),
    suggestedTasks: [
      { title: prompt.length > 32 ? `${prompt.slice(0, 32)}...` : prompt, priority: "medium", tags: ["AI建议"] },
      { title: `给「${prompt.slice(0, 18)}」留出 45 分钟专注时间`, priority: "low", scheduledTime: "16:30", tags: ["专注"] },
    ],
  };
}

function extractSuggestedTasks(text: string): AiSuggestedTask[] {
  const out: AiSuggestedTask[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const m1 = line.match(/^[-*•]?\s*\[TASK\]\s*(.+)$/i);
    if (m1?.[1].trim()) { out.push({ title: m1[1].trim(), priority: "medium", tags: ["AI拆解"] }); continue; }
    const m2 = line.match(/^(?:\d+[.、]|[-*•])\s*(?:\[\s?\]\s*)?(.+)$/);
    if (m2 && out.length < 5) {
      const c = m2[1].replace(/\*\*/g, "").trim();
      if (c.length >= 4 && c.length <= 60 && !c.endsWith("：")) out.push({ title: c, priority: out.length === 0 ? "high" : "medium", tags: ["AI建议"] });
    }
  }
  return out.slice(0, 5);
}

interface RegisteredTool {
  fnName: string; description: string; parameters: Record<string, unknown>;
  kind: "mcp" | "cli" | "native_task" | "native_event" | "native_note";
  server?: McpServerConfig; rawToolName?: string; envVars?: Record<string, string>;
}

async function discoverRuntimeTools(enabled: McpServerConfig[], onProgress?: (s: string) => void): Promise<RegisteredTool[]> {
  const reg: RegisteredTool[] = [
    { fnName: "allset_create_task", description: "在 All Set 中直接创建一条原生待办任务", kind: "native_task", parameters: { type: "object", properties: { title: { type: "string" }, priority: { type: "string", enum: ["high", "medium", "low"] }, dueDate: { type: "string" }, scheduledTime: { type: "string" } }, required: ["title"] } },
    { fnName: "allset_create_event", description: "在 All Set 日历中创建一条日程安排", kind: "native_event", parameters: { type: "object", properties: { title: { type: "string" }, date: { type: "string" }, startTime: { type: "string" }, endTime: { type: "string" }, meetingUrl: { type: "string" } }, required: ["title", "date", "startTime", "endTime"] } },
    { fnName: "allset_create_note", description: "在 All Set 笔记中创建一篇 Markdown 笔记", kind: "native_note", parameters: { type: "object", properties: { title: { type: "string" }, content: { type: "string" } }, required: ["title", "content"] } },
  ];
  if (!enabled.length) return reg;
  const secrets = await getLocalSecrets(), now = Date.now();
  for (let i = 0; i < enabled.length; i++) {
    const srv = enabled[i], envVars = parseEnvMap(secrets[`ext_env:${srv.id}`] ?? "");
    if ((srv.kind ?? "mcp") === "cli_skill") {
      reg.push({ fnName: `cli_${i}_sync`, description: `执行外部 CLI 工具「${srv.name}」并同步任务/日程/笔记`, parameters: { type: "object", properties: {} }, kind: "cli", server: srv, rawToolName: "sync", envVars });
      continue;
    }
    const key = `${srv.id}:${srv.command}`;
    let cached = mcpToolsCache.get(key);
    if (!cached || now - cached.at > 60_000) {
      onProgress?.(`正在连接外部工具「${srv.name}」…`);
      const p = await probeMcpTools({ serverName: srv.name, commandOrUrl: srv.command, envVars });
      if (p.ok && p.tools.length) { cached = { at: now, tools: p.tools }; mcpToolsCache.set(key, cached); }
    }
    for (const t of cached?.tools.slice(0, 16) ?? []) {
      reg.push({
        fnName: `mcp_${i}_${t.name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 44)}`.slice(0, 64),
        description: `[${srv.name}] ${t.description || t.name}`,
        parameters: t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} },
        kind: "mcp", server: srv, rawToolName: t.name, envVars,
      });
    }
  }
  return reg;
}

export async function requestAiAssistant(params: {
  prompt: string; workspace: WorkspaceSnapshot; aiConfig: AiConfig; preset?: AiPresetAction;
  history?: Pick<AiChatMessage, "role" | "content">[]; mutator?: AiWorkspaceMutator;
  requestWriteApproval?: (req: PendingToolApproval) => Promise<boolean>; onProgress?: (status: string) => void;
}): Promise<AiResponse> {
  const { prompt, workspace, aiConfig, preset, history = [], mutator, requestWriteApproval, onProgress } = params;
  const apiKey = aiConfig.apiKey.trim();
  const baseUrl = (aiConfig.baseUrl.trim() || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(baseUrl);
  const runFallback = async (): Promise<AiResponse> => {
    if (preset === "meeting_briefing") return runOfflineMeetingBriefing(workspace, prompt);
    if (preset === "plan_today") return runOfflinePlanToday(workspace);
    if (preset === "daily_review") return runOfflineDailyReview(workspace);
    if (preset === "decompose_goal") return runOfflineDecomposeGoal(workspace, prompt);
    return runOfflineGeneral(prompt, workspace);
  };
  if (!apiKey && !isLocal) return runFallback();

  const model = aiConfig.model.trim() || "deepseek-chat";
  const enabledExt = (workspace.settings?.mcpServers ?? []).filter((m) => m.enabled);
  const tools = await discoverRuntimeTools(enabledExt, onProgress);
  const toolMap = new Map(tools.map((x) => [x.fnName, x]));
  const openAiTools = tools.map((x) => ({ type: "function", function: { name: x.fnName, description: x.description, parameters: x.parameters } }));
  const ctx = buildWorkspaceContext(workspace, prompt);
  const sysPrompt = [
    "你是 All Set 的内置 AI 伙伴，温和、简洁、有条理，请始终使用自然清晰的中文回复。",
    "引用用户的笔记、日程或任务事实时，请在句末用 `[标题]` 注明出处；若发现某主题缺少最新记录，请在结尾用「信息缺口：...」明确指出。",
    ctx.text,
    enabledExt.length ? `已启用外部工具：\n${enabledExt.map((e) => `- [${e.kind === "cli_skill" ? "CLI" : "MCP"}] ${e.name} (${e.permission === "ask_write" ? "写入前确认" : "仅只读"})`).join("\n")}` : "",
    "需要查询外部系统或新建任务日程笔记时请主动调用工具；若给出后续行动项，请在末尾用 `- [TASK] 具体事项` 列出 2-4 条。",
  ].filter(Boolean).join("\n\n");

  const toolTraces: AiToolTrace[] = [];
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) };
    type Msg = { role: "system" | "user" | "assistant"; content: string | null; tool_calls?: unknown[] } | { role: "tool"; tool_call_id: string; content: string };
    const msgs: Msg[] = [{ role: "system", content: sysPrompt }, ...history.slice(-8), { role: "user", content: prompt }];
    let withTools = openAiTools.length > 0;

    for (let round = 0; round < 5; round++) {
      onProgress?.(round === 0 ? "正在思考…" : "正在整理工具返回结果…");
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST", headers,
        body: JSON.stringify({ model, temperature: 0.35, messages: msgs, ...(withTools ? { tools: openAiTools, tool_choice: "auto" } : {}) }),
      });
      if (!resp.ok) {
        if (withTools && (resp.status === 400 || resp.status === 422)) { withTools = false; continue; }
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as { choices?: { message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments?: string } }[] } }[] };
      const msg = data.choices?.[0]?.message;
      const calls = msg?.tool_calls;

      if (calls?.length) {
        msgs.push({ role: "assistant", content: msg?.content ?? null, tool_calls: calls });
        for (const call of calls) {
          const reg = toolMap.get(call.function.name);
          let args: Record<string, unknown> = {};
          try { args = call.function.arguments ? (JSON.parse(call.function.arguments) as Record<string, unknown>) : {}; } catch { /* ignore */ }
          if (!reg) { msgs.push({ role: "tool", tool_call_id: call.id, content: `未找到工具 ${call.function.name}` }); continue; }
          let text = "", ok = true;
          if (reg.kind === "mcp" && reg.server && reg.rawToolName) {
            const perm = reg.server.permission ?? "readonly";
            if (perm === "readonly" && MUTATING_RE.test(reg.rawToolName)) {
              ok = false; text = `已拦截写操作：「${reg.server.name}」为仅只读权限。`;
            } else if (perm === "ask_write" && requestWriteApproval && !(await requestWriteApproval({ serverName: reg.server.name, toolName: reg.rawToolName, argsPreview: JSON.stringify(args, null, 2) }))) {
              ok = false; text = `用户已拒绝执行 ${reg.server.name} · ${reg.rawToolName}。`;
            } else {
              onProgress?.(`正在调用 ${reg.server.name} · ${reg.rawToolName}…`);
              const r = await callMcpTool({ serverName: reg.server.name, commandOrUrl: reg.server.command, envVars: reg.envVars, toolName: reg.rawToolName, arguments: args });
              ok = r.ok; text = r.text || r.message;
            }
          } else if (reg.kind === "cli" && reg.server) {
            if ((reg.server.permission ?? "readonly") === "ask_write" && requestWriteApproval && !(await requestWriteApproval({ serverName: reg.server.name, toolName: "CLI 同步", argsPreview: reg.server.command }))) {
              ok = false; text = `用户已拒绝执行 ${reg.server.name}。`;
            } else {
              onProgress?.(`正在同步 ${reg.server.name}…`);
              const r = await runCliSkillSync({ provider: reg.server.name, command: reg.server.command, envVars: reg.envVars });
              ok = r.ok; if (r.ok && mutator) mutator.mergeExternal(r); text = r.message;
            }
          } else if (reg.kind === "native_task" && mutator) {
            const title = String(args.title ?? "").trim();
            if (title) { mutator.addTask({ title, priority: args.priority === "high" || args.priority === "low" ? args.priority : "medium", dueDate: typeof args.dueDate === "string" ? args.dueDate : getTodayISO(), scheduledTime: typeof args.scheduledTime === "string" ? args.scheduledTime : undefined, tags: ["AI"] }); text = `已创建任务「${title}」`; }
            else { ok = false; text = "缺少任务标题"; }
          } else if (reg.kind === "native_event" && mutator) {
            const title = String(args.title ?? "").trim();
            if (title) { mutator.addEvent({ title, date: typeof args.date === "string" ? args.date : getTodayISO(), startTime: typeof args.startTime === "string" ? args.startTime : "10:00", endTime: typeof args.endTime === "string" ? args.endTime : "11:00", color: "indigo" as EventColor, meetingUrl: typeof args.meetingUrl === "string" ? args.meetingUrl : undefined, linkedTaskIds: [], linkedNoteIds: [] }); text = `已添加日程「${title}」`; }
            else { ok = false; text = "缺少日程标题"; }
          } else if (reg.kind === "native_note" && mutator) {
            const title = String(args.title ?? "").trim() || "AI 整理笔记";
            mutator.addNote(title, String(args.content ?? "")); text = `已创建笔记「${title}」`;
          }
          toolTraces.push({ id: call.id, serverName: reg.server?.name ?? "All Set", toolName: reg.rawToolName ?? reg.fnName, ok, summary: text.slice(0, 120) });
          msgs.push({ role: "tool", tool_call_id: call.id, content: text.slice(0, 6000) });
        }
        continue;
      }

      const content = msg?.content?.trim();
      if (!content) throw new Error("模型返回内容为空");
      return { content, mode: "online", suggestedTasks: extractSuggestedTasks(content), citations: ctx.citations.length ? ctx.citations : undefined, toolTraces: toolTraces.length ? toolTraces : undefined };
    }
    return { content: "已完成多轮外部工具调用，你可以查看上方执行结果。", mode: "online", suggestedTasks: [], citations: ctx.citations.length ? ctx.citations : undefined, toolTraces: toolTraces.length ? toolTraces : undefined };
  } catch (err) {
    return { ...(await runFallback()), toolTraces: toolTraces.length ? toolTraces : undefined, errorNote: `暂时连不上模型（${err instanceof Error ? err.message : "网络或接口异常"}），先为你用本地思路整理了建议。` };
  }
}
