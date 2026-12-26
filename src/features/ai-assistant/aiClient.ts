import {
  callMcpTool,
  getLocalSecrets,
  parseEnvMap,
  probeMcpTools,
  runCliSkillSync,
} from "@shared/api/tauriBridge";
import type {
  AiConfig,
  CalendarEvent,
  EventColor,
  McpServerConfig,
  McpToolInfo,
  NotePage,
  Priority,
  TaskItem,
  WorkspaceSnapshot,
} from "@shared/types/workspace";
import { computeStreak, getTodayISO } from "@shared/utils/date";

export type AiPresetAction = "plan_today" | "daily_review" | "decompose_goal";

export interface AiSuggestedTask {
  title: string;
  priority: Priority;
  scheduledTime?: string;
  tags?: string[];
}

export interface AiToolTrace {
  id: string;
  serverName: string;
  toolName: string;
  ok: boolean;
  summary: string;
}

export interface PendingToolApproval {
  serverName: string;
  toolName: string;
  argsPreview: string;
}

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  mode?: "online" | "offline";
  suggestedTasks?: AiSuggestedTask[];
  toolTraces?: AiToolTrace[];
  errorNote?: string;
}

export interface AiResponse {
  content: string;
  mode: "online" | "offline";
  suggestedTasks: AiSuggestedTask[];
  toolTraces?: AiToolTrace[];
  errorNote?: string;
}

export interface AiWorkspaceMutator {
  addTask: (payload: {
    title: string;
    priority?: Priority;
    dueDate?: string;
    scheduledTime?: string;
    tags?: string[];
  }) => TaskItem;
  addEvent: (payload: Omit<CalendarEvent, "id">) => CalendarEvent;
  addNote: (title: string, content: string) => NotePage;
  mergeExternal: (payload: {
    tasks?: TaskItem[];
    events?: CalendarEvent[];
    notes?: NotePage[];
  }) => void;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function findAvailableSlots(
  busyRanges: { start: number; end: number }[]
): { label: string; startTime: string }[] {
  const candidates = [
    { start: 9 * 60, end: 10 * 60, label: "09:00 - 10:00", startTime: "09:00" },
    { start: 11 * 60 + 30, end: 12 * 60 + 30, label: "11:30 - 12:30", startTime: "11:30" },
    { start: 13 * 60, end: 14 * 60, label: "13:00 - 14:00", startTime: "13:00" },
    { start: 16 * 60 + 15, end: 17 * 60 + 30, label: "16:15 - 17:30", startTime: "16:15" },
    { start: 18 * 60, end: 19 * 60, label: "18:00 - 19:00", startTime: "18:00" },
    { start: 20 * 60 + 30, end: 21 * 60 + 30, label: "20:30 - 21:30", startTime: "20:30" },
  ];

  return candidates
    .filter((slot) => !busyRanges.some((b) => slot.start < b.end && slot.end > b.start))
    .map(({ label, startTime }) => ({ label, startTime }));
}

function buildWorkspaceContext(workspace: WorkspaceSnapshot): string {
  const today = getTodayISO();
  const todayEvents = workspace.events
    .filter((e) => e.date === today)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const pendingTasks = workspace.tasks.filter((t) => !t.completed);
  const doneTasks = workspace.tasks.filter((t) => t.completed);
  const habitsSummary = workspace.habits.map((h) => {
    const doneToday = h.completedDates.includes(today);
    const { current } = computeStreak(h.completedDates, today);
    return `${h.name}(${doneToday ? "今日已完成" : "待打卡"}, 连胜${current}天)`;
  });

  return [
    `当前日期：${today}`,
    `未完成任务(${pendingTasks.length})：${
      pendingTasks
        .slice(0, 8)
        .map((t) => `[${t.priority}] ${t.title}${t.scheduledTime ? `(${t.scheduledTime})` : ""}`)
        .join("；") || "无"
    }`,
    `已完成任务(${doneTasks.length})：${doneTasks.map((t) => t.title).join("；") || "无"}`,
    `今日日程(${todayEvents.length})：${
      todayEvents.map((e) => `${e.startTime}-${e.endTime} ${e.title}`).join("；") || "无"
    }`,
    `习惯状态：${habitsSummary.join("；") || "无"}`,
    `笔记列表：${workspace.notes.map((n) => n.title).join("；") || "无"}`,
  ].join("\n");
}

function runOfflinePlanToday(workspace: WorkspaceSnapshot): AiResponse {
  const today = getTodayISO();
  const todayEvents = workspace.events
    .filter((e) => e.date === today)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const busyRanges = todayEvents.map((e) => ({
    start: toMinutes(e.startTime),
    end: toMinutes(e.endTime),
  }));
  const freeSlots = findAvailableSlots(busyRanges);

  const priorityOrder: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
  const pendingTasks = workspace.tasks
    .filter((t) => !t.completed)
    .sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);
  const unscheduled = pendingTasks.filter((t) => !t.scheduledTime);
  const pendingHabits = workspace.habits.filter((h) => !h.completedDates.includes(today));

  const lines: string[] = [`📅 今日时间建议（${today} · 本地整理）`, ""];

  if (todayEvents.length > 0) {
    lines.push("【已安排的日程】");
    for (const ev of todayEvents) {
      lines.push(`• ${ev.startTime} - ${ev.endTime}  ${ev.title}`);
    }
    lines.push("");
  }

  lines.push("【推荐专注时段】");
  const focusList = unscheduled.length > 0 ? unscheduled : pendingTasks;
  if (focusList.length === 0) {
    lines.push("• 今天暂时没有未完成的待办，不妨留出一段空白，沉淀笔记或轻松看看明天的计划。");
  } else {
    focusList.slice(0, Math.max(2, freeSlots.length)).forEach((task, idx) => {
      const slot = freeSlots[idx];
      const slotLabel = slot ? slot.label : "灵活空闲时段";
      const pTag = task.priority === "high" ? "重要" : task.priority === "medium" ? "普通" : "轻松";
      lines.push(`• ${slotLabel}：推进「${task.title}」（${pTag}）`);
    });
  }

  if (pendingHabits.length > 0) {
    lines.push("");
    lines.push(`【习惯轻提醒】今天还有 ${pendingHabits.length} 项待打卡：${pendingHabits.map((h) => h.name).join("、")}`);
  }

  const suggestedTasks: AiSuggestedTask[] = [
    ...(focusList[0]
      ? [
          {
            title: `专注推进：「${focusList[0].title}」的第一小步`,
            priority: "high" as Priority,
            scheduledTime: freeSlots[0]?.startTime ?? "16:30",
            tags: ["AI建议", "专注"],
          },
        ]
      : []),
    {
      title: "花 15 分钟整理零碎消息与收尾事项",
      priority: "low",
      scheduledTime: freeSlots[1]?.startTime ?? "18:00",
      tags: ["AI建议", "收尾"],
    },
    ...(pendingHabits[0]
      ? [
          {
            title: `打卡今日习惯：${pendingHabits[0].name}`,
            priority: "medium" as Priority,
            scheduledTime: "20:30",
            tags: ["习惯"],
          },
        ]
      : []),
  ];

  return {
    content: lines.join("\n"),
    mode: "offline",
    suggestedTasks,
  };
}

function runOfflineDailyReview(workspace: WorkspaceSnapshot): AiResponse {
  const today = getTodayISO();
  const totalTasks = workspace.tasks.length;
  const doneTasks = workspace.tasks.filter((t) => t.completed);
  const pendingHigh = workspace.tasks.filter((t) => !t.completed && t.priority === "high");
  const todayEvents = workspace.events.filter((e) => e.date === today);
  const doneHabits = workspace.habits.filter((h) => h.completedDates.includes(today));
  const topStreak = workspace.habits.reduce((max, h) => {
    const s = computeStreak(h.completedDates, today).current;
    return s > max ? s : max;
  }, 0);
  const taskRate = totalTasks === 0 ? 0 : Math.round((doneTasks.length / totalTasks) * 100);

  const lines: string[] = [
    `📊 今日小结（${today} · 本地整理）`,
    "",
    "【今日一览】",
    `• 任务完成：${doneTasks.length} / ${totalTasks}（${taskRate}%）`,
    `• 今日日程：${todayEvents.length} 场`,
    `• 习惯打卡：${doneHabits.length} / ${workspace.habits.length}（当前连续 ${topStreak} 天）`,
    `• 笔记记录：共 ${workspace.notes.length} 篇`,
    "",
    "【亮点与提醒】",
    doneTasks.length > 0
      ? `• 今天已完成：${doneTasks.map((t) => `「${t.title}」`).join("、")}`
      : "• 今天还没有勾选完成项，不妨挑一件最重要的事，拆成 25 分钟就能动手的小步。",
    pendingHigh.length > 0
      ? `• 还有 ${pendingHigh.length} 件重要事项待推进：${pendingHigh.map((t) => `「${t.title}」`).join("、")}`
      : "• 重要事项都已经顺利完成，今天的节奏很从容。",
  ];

  const suggestedTasks: AiSuggestedTask[] = [
    ...(pendingHigh[0]
      ? [
          {
            title: `明天先推进：${pendingHigh[0].title}`,
            priority: "high" as Priority,
            scheduledTime: "09:30",
            tags: ["小结"],
          },
        ]
      : []),
    {
      title: "在笔记里随手记下今天的 3 点收获",
      priority: "medium",
      scheduledTime: "21:00",
      tags: ["小结"],
    },
  ];

  return {
    content: lines.join("\n"),
    mode: "offline",
    suggestedTasks,
  };
}

function runOfflineDecomposeGoal(workspace: WorkspaceSnapshot, customGoal?: string): AiResponse {
  const priorityOrder: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
  const primaryTask = workspace.tasks
    .filter((t) => !t.completed)
    .sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority])[0];

  const isPresetPrompt =
    !customGoal ||
    customGoal === "拆任务" ||
    customGoal === "拆步骤" ||
    customGoal === "Split Goal" ||
    customGoal === "Break Down" ||
    customGoal.includes("挑出我当前最核心的高优先级目标") ||
    customGoal.includes("拆解为可执行的子任务清单");

  const cleanCustom = isPresetPrompt
    ? ""
    : customGoal
        .replace(/^(请帮我|帮我|请)?(拆解|分解|拆分)(当前)?(目标|任务|步骤)[:：]?\s*/i, "")
        .trim();

  const targetTitle =
    cleanCustom && cleanCustom.length > 2
      ? cleanCustom
      : primaryTask?.title ?? "把本周最重要的事稳步推进完";

  const suggestedTasks: AiSuggestedTask[] = [
    {
      title: `先想清楚「${targetTitle}」做到什么程度就算完成`,
      priority: "high",
      scheduledTime: "09:30",
      tags: ["步骤拆解", "梳理"],
    },
    {
      title: `整理「${targetTitle}」需要用到的参考资料与前提`,
      priority: "medium",
      scheduledTime: "11:00",
      tags: ["步骤拆解", "准备"],
    },
    {
      title: `留出一段专注时间，完成「${targetTitle}」的主体部分`,
      priority: "high",
      scheduledTime: "14:00",
      tags: ["步骤拆解", "推进"],
    },
    {
      title: `回头检查一遍，并在笔记里记下「${targetTitle}」的小结`,
      priority: "medium",
      scheduledTime: "17:00",
      tags: ["步骤拆解", "小结"],
    },
  ];

  const content = [
    `🎯 拆分思路：「${targetTitle}」`,
    "",
    "按“理清边界 → 准备材料 → 专注推进 → 简单复盘”四步，把这件事拆成更容易动手的几小步：",
    ...suggestedTasks.map((t, i) => `${i + 1}. ${t.title}（建议 ${t.scheduledTime}）`),
    "",
    "点击下方按钮，就可以把需要的步骤一键加入待办。",
  ].join("\n");

  return {
    content,
    mode: "offline",
    suggestedTasks,
  };
}

function runOfflineGeneral(prompt: string, workspace: WorkspaceSnapshot): AiResponse {
  const lower = prompt.toLowerCase();
  if (lower.includes("复盘") || lower.includes("总结") || lower.includes("小结") || lower.includes("进度") || lower.includes("recap")) {
    return runOfflineDailyReview(workspace);
  }
  if (lower.includes("规划") || lower.includes("时间块") || lower.includes("排期") || lower.includes("日程") || lower.includes("排今天")) {
    return runOfflinePlanToday(workspace);
  }
  if (lower.includes("拆解") || lower.includes("分解") || lower.includes("拆分") || lower.includes("拆步骤") || lower.includes("目标") || lower.includes("计划") || lower.includes("break down")) {
    return runOfflineDecomposeGoal(workspace, prompt);
  }

  const pending = workspace.tasks.filter((t) => !t.completed).length;
  const today = getTodayISO();
  const todayEvents = workspace.events.filter((e) => e.date === today).length;

  return {
    content: [
      `好呀，已经记下你的想法：「${prompt}」`,
      "",
      `如果想连接外部大模型，可以随时在「设置 → AI 与工具」里配置。`,
      `目前手头有 ${pending} 件未完成待办、${todayEvents} 场今日日程和 ${workspace.notes.length} 篇笔记。`,
      "先为你整理了两个可以马上开始的下一步：",
    ].join("\n"),
    mode: "offline",
    suggestedTasks: [
      {
        title: prompt.length > 32 ? `${prompt.slice(0, 32)}...` : prompt,
        priority: "medium",
        tags: ["AI建议"],
      },
      {
        title: `给「${prompt.slice(0, 18)}」留出 45 分钟专注时间`,
        priority: "low",
        scheduledTime: "16:30",
        tags: ["专注"],
      },
    ],
  };
}

function extractSuggestedTasksFromText(text: string): AiSuggestedTask[] {
  const results: AiSuggestedTask[] = [];
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const taskTagMatch = line.match(/^[-*•]?\s*\[TASK\]\s*(.+)$/i);
    if (taskTagMatch) {
      const cleaned = taskTagMatch[1].trim();
      if (cleaned) {
        results.push({
          title: cleaned,
          priority: "medium",
          tags: ["AI拆解"],
        });
      }
      continue;
    }
    const numberedMatch = line.match(/^(?:\d+[.、]|[-*•])\s*(?:\[\s?\]\s*)?(.+)$/);
    if (numberedMatch && results.length < 5) {
      const candidate = numberedMatch[1].replace(/\*\*/g, "").trim();
      if (candidate.length >= 4 && candidate.length <= 60 && !candidate.endsWith("：")) {
        results.push({
          title: candidate,
          priority: results.length === 0 ? "high" : "medium",
          tags: ["AI建议"],
        });
      }
    }
  }
  return results.slice(0, 5);
}

const MUTATING_TOOL_RE =
  /(^|_|-)(write|create|delete|remove|rm|update|edit|modify|move|rename|post|send|put|patch|close|merge|assign|archive|publish|add|set|append|insert|comment)(_|-|$)/i;

const mcpToolsCache = new Map<string, { at: number; tools: McpToolInfo[] }>();

interface RegisteredTool {
  fnName: string;
  description: string;
  parameters: Record<string, unknown>;
  kind: "mcp" | "cli" | "native_task" | "native_event" | "native_note";
  server?: McpServerConfig;
  rawToolName?: string;
  envVars?: Record<string, string>;
}

function sanitizeToolSlug(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 44);
}

async function discoverRuntimeTools(
  enabledExtensions: McpServerConfig[],
  onProgress?: (msg: string) => void
): Promise<RegisteredTool[]> {
  const registry: RegisteredTool[] = [
    {
      fnName: "allset_create_task",
      description: "在 All Set 中直接创建一条原生待办任务",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "任务标题" },
          priority: {
            type: "string",
            enum: ["high", "medium", "low"],
            description: "优先级，默认 medium",
          },
          dueDate: { type: "string", description: "截止日期 YYYY-MM-DD（可选）" },
          scheduledTime: { type: "string", description: "计划开始时间 HH:MM（可选）" },
        },
        required: ["title"],
      },
      kind: "native_task",
    },
    {
      fnName: "allset_create_event",
      description: "在 All Set 日历中创建一条日程安排",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "日程名称" },
          date: { type: "string", description: "日期 YYYY-MM-DD" },
          startTime: { type: "string", description: "开始时间 HH:MM" },
          endTime: { type: "string", description: "结束时间 HH:MM" },
          meetingUrl: { type: "string", description: "会议链接（可选）" },
        },
        required: ["title", "date", "startTime", "endTime"],
      },
      kind: "native_event",
    },
    {
      fnName: "allset_create_note",
      description: "在 All Set 笔记中创建一篇 Markdown 笔记",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "笔记标题" },
          content: { type: "string", description: "笔记正文内容" },
        },
        required: ["title", "content"],
      },
      kind: "native_note",
    },
  ];

  if (enabledExtensions.length === 0) return registry;

  const secrets = await getLocalSecrets();
  const now = Date.now();

  for (let idx = 0; idx < enabledExtensions.length; idx++) {
    const srv = enabledExtensions[idx];
    const envVars = parseEnvMap(secrets[`ext_env:${srv.id}`] ?? "");
    if ((srv.kind ?? "mcp") === "cli_skill") {
      registry.push({
        fnName: `cli_${idx}_sync`,
        description: `执行外部 CLI 工具「${srv.name}」并同步其返回的任务、日程与笔记到 All Set${srv.description ? `（${srv.description}）` : ""}`,
        parameters: { type: "object", properties: {} },
        kind: "cli",
        server: srv,
        rawToolName: "sync",
        envVars,
      });
      continue;
    }

    const cacheKey = `${srv.id}:${srv.command}`;
    let tools = mcpToolsCache.get(cacheKey);
    if (!tools || now - tools.at > 60_000) {
      onProgress?.(`正在连接外部工具「${srv.name}」…`);
      const probed = await probeMcpTools({
        serverName: srv.name,
        commandOrUrl: srv.command,
        envVars,
      });
      if (probed.ok && probed.tools.length > 0) {
        tools = { at: now, tools: probed.tools };
        mcpToolsCache.set(cacheKey, tools);
      }
    }

    if (tools) {
      for (const t of tools.tools.slice(0, 16)) {
        const fnName = `mcp_${idx}_${sanitizeToolSlug(t.name)}`.slice(0, 64);
        const schema =
          t.inputSchema && typeof t.inputSchema === "object"
            ? t.inputSchema
            : { type: "object", properties: {} };
        registry.push({
          fnName,
          description: `[${srv.name}] ${t.description || t.name}`,
          parameters: schema,
          kind: "mcp",
          server: srv,
          rawToolName: t.name,
          envVars,
        });
      }
    }
  }

  return registry;
}

export async function requestAiAssistant(params: {
  prompt: string;
  workspace: WorkspaceSnapshot;
  aiConfig: AiConfig;
  preset?: AiPresetAction;
  history?: Pick<AiChatMessage, "role" | "content">[];
  mutator?: AiWorkspaceMutator;
  requestWriteApproval?: (req: PendingToolApproval) => Promise<boolean>;
  onProgress?: (status: string) => void;
}): Promise<AiResponse> {
  const {
    prompt,
    workspace,
    aiConfig,
    preset,
    history = [],
    mutator,
    requestWriteApproval,
    onProgress,
  } = params;
  const apiKey = aiConfig.apiKey.trim();
  const baseUrl = (aiConfig.baseUrl.trim() || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const isLocalEndpoint = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(baseUrl);

  const runLocalFallback = (): AiResponse => {
    if (preset === "plan_today") return runOfflinePlanToday(workspace);
    if (preset === "daily_review") return runOfflineDailyReview(workspace);
    if (preset === "decompose_goal") return runOfflineDecomposeGoal(workspace, prompt);
    return runOfflineGeneral(prompt, workspace);
  };

  if (!apiKey && !isLocalEndpoint) {
    return runLocalFallback();
  }

  const model = aiConfig.model.trim() || "deepseek-chat";
  const contextText = buildWorkspaceContext(workspace);
  const enabledExtensions = (workspace.settings?.mcpServers ?? []).filter((m) => m.enabled);

  const registeredTools = await discoverRuntimeTools(enabledExtensions, onProgress);
  const toolByName = new Map(registeredTools.map((rt) => [rt.fnName, rt]));
  const openAiTools = registeredTools.map((rt) => ({
    type: "function",
    function: {
      name: rt.fnName,
      description: rt.description,
      parameters: rt.parameters,
    },
  }));

  const extensionCatalog =
    enabledExtensions.length > 0
      ? `用户已启用的外部工具：\n${enabledExtensions
          .map(
            (e) =>
              `- [${e.kind === "cli_skill" ? "CLI" : "MCP"}] ${e.name} (${e.permission === "ask_write" ? "写入前确认" : "仅只读"})${e.description ? `：${e.description}` : ""}`
          )
          .join("\n")}`
      : "";

  const systemPrompt = [
    "你是 All Set 的内置 AI 伙伴，温和、简洁、有条理，请始终使用自然清晰的中文回复，帮助用户从容安排每一天。",
    "以下是用户当前的日程、待办、习惯与笔记近况，请结合这些真实信息给出贴合当下节奏的建议：",
    contextText,
    extensionCatalog,
    "当用户让你查询外部系统（如本地文件、Jira、飞书、GitHub、Linear、Notion 等）或帮你同步/新建任务日程笔记时，请主动调用对应的工具获取真实结果后再回复。",
    "当回复中包含适合落地的下一步行动或拆分出的小任务时，请在末尾使用 `- [TASK] 具体事项` 列出 2-4 条，方便用户一键加入待办。",
  ]
    .filter(Boolean)
    .join("\n\n");

  const toolTraces: AiToolTrace[] = [];

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    type ChatMsg =
      | { role: "system" | "user" | "assistant"; content: string | null; tool_calls?: unknown[] }
      | { role: "tool"; tool_call_id: string; content: string };

    const chatMessages: ChatMsg[] = [
      { role: "system", content: systemPrompt },
      ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: prompt },
    ];

    let includeTools = openAiTools.length > 0;

    for (let round = 0; round < 5; round++) {
      onProgress?.(round === 0 ? "正在思考…" : "正在整理工具返回结果…");
      const reqBody: Record<string, unknown> = {
        model,
        temperature: 0.35,
        messages: chatMessages,
      };
      if (includeTools) {
        reqBody.tools = openAiTools;
        reqBody.tool_choice = "auto";
      }

      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(reqBody),
      });

      if (!response.ok) {
        // Fallback once without tools if the user's model doesn't support Function Calling
        if (includeTools && (response.status === 400 || response.status === 422)) {
          includeTools = false;
          continue;
        }
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as {
        choices?: {
          message?: {
            content?: string | null;
            tool_calls?: {
              id: string;
              function: { name: string; arguments?: string };
            }[];
          };
        }[];
      };
      const msg = data.choices?.[0]?.message;
      const calls = msg?.tool_calls;

      if (calls && calls.length > 0) {
        chatMessages.push({
          role: "assistant",
          content: msg?.content ?? null,
          tool_calls: calls,
        });

        for (const call of calls) {
          const reg = toolByName.get(call.function.name);
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = call.function.arguments
              ? (JSON.parse(call.function.arguments) as Record<string, unknown>)
              : {};
          } catch {
            parsedArgs = {};
          }

          if (!reg) {
            chatMessages.push({
              role: "tool",
              tool_call_id: call.id,
              content: `未找到工具 ${call.function.name}`,
            });
            continue;
          }

          const serverLabel = reg.server?.name ?? "All Set";
          const displayTool = reg.rawToolName ?? reg.fnName;
          let toolResultText = "";
          let ok = true;

          if (reg.kind === "mcp" && reg.server && reg.rawToolName) {
            const perm = reg.server.permission ?? "readonly";
            const looksMutating = MUTATING_TOOL_RE.test(reg.rawToolName);

            if (perm === "readonly" && looksMutating) {
              ok = false;
              toolResultText = `已拦截写操作：工具「${reg.server.name}」当前为「仅只读」权限，禁止调用 ${reg.rawToolName}。`;
            } else {
              let approved = true;
              if (perm === "ask_write" && requestWriteApproval) {
                onProgress?.(`等待确认：${reg.server.name} · ${reg.rawToolName}`);
                approved = await requestWriteApproval({
                  serverName: reg.server.name,
                  toolName: reg.rawToolName,
                  argsPreview: JSON.stringify(parsedArgs, null, 2),
                });
              }
              if (!approved) {
                ok = false;
                toolResultText = `用户已拒绝执行 ${reg.server.name} · ${reg.rawToolName}。`;
              } else {
                onProgress?.(`正在调用 ${reg.server.name} · ${reg.rawToolName}…`);
                const res = await callMcpTool({
                  serverName: reg.server.name,
                  commandOrUrl: reg.server.command,
                  envVars: reg.envVars,
                  toolName: reg.rawToolName,
                  arguments: parsedArgs,
                });
                ok = res.ok;
                toolResultText = res.text || res.message;
              }
            }
          } else if (reg.kind === "cli" && reg.server) {
            let approved = true;
            if ((reg.server.permission ?? "readonly") === "ask_write" && requestWriteApproval) {
              onProgress?.(`等待确认：${reg.server.name}`);
              approved = await requestWriteApproval({
                serverName: reg.server.name,
                toolName: "CLI 同步",
                argsPreview: reg.server.command,
              });
            }
            if (!approved) {
              ok = false;
              toolResultText = `用户已拒绝执行 ${reg.server.name}。`;
            } else {
              onProgress?.(`正在同步 ${reg.server.name}…`);
              const res = await runCliSkillSync({
                provider: reg.server.name,
                command: reg.server.command,
                envVars: reg.envVars,
              });
              ok = res.ok;
              if (res.ok && mutator) {
                mutator.mergeExternal({
                  tasks: res.tasks,
                  events: res.events,
                  notes: res.notes,
                });
              }
              toolResultText = res.message;
            }
          } else if (reg.kind === "native_task" && mutator) {
            const title = String(parsedArgs.title ?? "").trim();
            if (title) {
              const priority =
                parsedArgs.priority === "high" || parsedArgs.priority === "low"
                  ? parsedArgs.priority
                  : "medium";
              mutator.addTask({
                title,
                priority,
                dueDate:
                  typeof parsedArgs.dueDate === "string"
                    ? parsedArgs.dueDate
                    : getTodayISO(),
                scheduledTime:
                  typeof parsedArgs.scheduledTime === "string"
                    ? parsedArgs.scheduledTime
                    : undefined,
                tags: ["AI"],
              });
              toolResultText = `已创建任务「${title}」`;
            } else {
              ok = false;
              toolResultText = "缺少任务标题";
            }
          } else if (reg.kind === "native_event" && mutator) {
            const title = String(parsedArgs.title ?? "").trim();
            if (title) {
              mutator.addEvent({
                title,
                date:
                  typeof parsedArgs.date === "string"
                    ? parsedArgs.date
                    : getTodayISO(),
                startTime:
                  typeof parsedArgs.startTime === "string"
                    ? parsedArgs.startTime
                    : "10:00",
                endTime:
                  typeof parsedArgs.endTime === "string"
                    ? parsedArgs.endTime
                    : "11:00",
                color: "indigo" as EventColor,
                meetingUrl:
                  typeof parsedArgs.meetingUrl === "string"
                    ? parsedArgs.meetingUrl
                    : undefined,
                linkedTaskIds: [],
                linkedNoteIds: [],
              });
              toolResultText = `已添加日程「${title}」`;
            } else {
              ok = false;
              toolResultText = "缺少日程标题";
            }
          } else if (reg.kind === "native_note" && mutator) {
            const title = String(parsedArgs.title ?? "").trim() || "AI 整理笔记";
            const content = String(parsedArgs.content ?? "");
            mutator.addNote(title, content);
            toolResultText = `已创建笔记「${title}」`;
          }

          toolTraces.push({
            id: call.id,
            serverName: serverLabel,
            toolName: displayTool,
            ok,
            summary: toolResultText.slice(0, 120),
          });

          chatMessages.push({
            role: "tool",
            tool_call_id: call.id,
            content: toolResultText.slice(0, 6000),
          });
        }
        continue;
      }

      const content = msg?.content?.trim();
      if (!content) {
        throw new Error("模型返回内容为空");
      }

      return {
        content,
        mode: "online",
        suggestedTasks: extractSuggestedTasksFromText(content),
        toolTraces: toolTraces.length > 0 ? toolTraces : undefined,
      };
    }

    return {
      content: "已完成多轮外部工具调用，你可以查看上方执行结果。",
      mode: "online",
      suggestedTasks: [],
      toolTraces: toolTraces.length > 0 ? toolTraces : undefined,
    };
  } catch (err) {
    const fallback = runLocalFallback();
    const reason = err instanceof Error ? err.message : "网络或接口异常";
    return {
      ...fallback,
      toolTraces: toolTraces.length > 0 ? toolTraces : undefined,
      errorNote: `暂时连不上模型（${reason}），先为你用本地思路整理了建议。`,
    };
  }
}
