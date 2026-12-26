import type { AiConfig, Priority, WorkspaceSnapshot } from "@shared/types/workspace";
import { computeStreak, getTodayISO } from "@shared/utils/date";

export type AiPresetAction = "plan_today" | "daily_review" | "decompose_goal";

export interface AiSuggestedTask {
  title: string;
  priority: Priority;
  scheduledTime?: string;
  tags?: string[];
}

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  mode?: "online" | "offline";
  suggestedTasks?: AiSuggestedTask[];
  errorNote?: string;
}

export interface AiResponse {
  content: string;
  mode: "online" | "offline";
  suggestedTasks: AiSuggestedTask[];
  errorNote?: string;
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

  const lines: string[] = [`📅 今日时间块规划（${today} · 离线本地分析）`, ""];

  if (todayEvents.length > 0) {
    lines.push("【已固定日程】");
    for (const ev of todayEvents) {
      lines.push(`• ${ev.startTime} - ${ev.endTime}  ${ev.title}`);
    }
    lines.push("");
  }

  lines.push("【推荐空闲时间块与聚焦任务】");
  const focusList = unscheduled.length > 0 ? unscheduled : pendingTasks;
  if (focusList.length === 0) {
    lines.push("• 当前没有未完成待办，建议预留 1 小时进行知识沉淀或提前梳理明日计划。");
  } else {
    focusList.slice(0, Math.max(2, freeSlots.length)).forEach((task, idx) => {
      const slot = freeSlots[idx];
      const slotLabel = slot ? slot.label : "灵活缓冲时段";
      const pTag = task.priority === "high" ? "高优" : task.priority === "medium" ? "中优" : "低优";
      lines.push(`• ${slotLabel}：推进「${task.title}」（${pTag}）`);
    });
  }

  if (pendingHabits.length > 0) {
    lines.push("");
    lines.push(`【习惯提醒】今日尚有 ${pendingHabits.length} 项待打卡：${pendingHabits.map((h) => h.name).join("、")}`);
  }

  const suggestedTasks: AiSuggestedTask[] = [
    ...(focusList[0]
      ? [
          {
            title: `专注冲刺：完成「${focusList[0].title}」首个里程碑`,
            priority: "high" as Priority,
            scheduledTime: freeSlots[0]?.startTime ?? "16:30",
            tags: ["AI规划", "专注块"],
          },
        ]
      : []),
    {
      title: "清理今日收件箱与未闭环消息（15 分钟）",
      priority: "low",
      scheduledTime: freeSlots[1]?.startTime ?? "18:00",
      tags: ["AI规划", "收尾"],
    },
    ...(pendingHabits[0]
      ? [
          {
            title: `完成今日习惯打卡：${pendingHabits[0].name}`,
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
    `📊 今日进度复盘（${today} · 离线本地分析）`,
    "",
    "【核心数据一览】",
    `• 任务完成度：${doneTasks.length} / ${totalTasks}（${taskRate}%）`,
    `• 今日已排日程：${todayEvents.length} 场`,
    `• 习惯打卡：${doneHabits.length} / ${workspace.habits.length}（当前最高连胜 ${topStreak} 天）`,
    `• 笔记沉淀：共 ${workspace.notes.length} 篇工作区笔记`,
    "",
    "【亮点与风险】",
    doneTasks.length > 0
      ? `• 已闭环成果：${doneTasks.map((t) => `「${t.title}」`).join("、")}`
      : "• 今日尚未勾选完成任务，建议将大任务切分为 30 分钟可执行子项。",
    pendingHigh.length > 0
      ? `• 仍需关注 ${pendingHigh.length} 项高优先级任务：${pendingHigh.map((t) => `「${t.title}」`).join("、")}`
      : "• 所有高优先级任务均已清零，节奏非常健康！",
  ];

  const suggestedTasks: AiSuggestedTask[] = [
    ...(pendingHigh[0]
      ? [
          {
            title: `明日优先推进：${pendingHigh[0].title}`,
            priority: "high" as Priority,
            scheduledTime: "09:30",
            tags: ["复盘结转"],
          },
        ]
      : []),
    {
      title: "在笔记中记录今日 3 条关键收获与改进项",
      priority: "medium",
      scheduledTime: "21:00",
      tags: ["复盘"],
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
    customGoal === "Split Goal" ||
    customGoal.includes("挑出我当前最核心的高优先级目标") ||
    customGoal.includes("拆解为可执行的子任务清单");

  const cleanCustom = isPresetPrompt
    ? ""
    : customGoal
        .replace(/^(请帮我|帮我|请)?(拆解|分解)(当前)?(目标|任务)[:：]?\s*/i, "")
        .trim();

  const targetTitle =
    cleanCustom && cleanCustom.length > 2
      ? cleanCustom
      : primaryTask?.title ?? "提升本周核心项目交付效率";

  const suggestedTasks: AiSuggestedTask[] = [
    {
      title: `明确「${targetTitle}」的验收标准与核心边界`,
      priority: "high",
      scheduledTime: "09:30",
      tags: ["目标拆解", "规划"],
    },
    {
      title: `梳理「${targetTitle}」所需资料、依赖项与风险清单`,
      priority: "medium",
      scheduledTime: "11:00",
      tags: ["目标拆解", "调研"],
    },
    {
      title: `完成「${targetTitle}」核心原型/初稿实现（90 分钟深度块）`,
      priority: "high",
      scheduledTime: "14:00",
      tags: ["目标拆解", "执行"],
    },
    {
      title: `自测验收并整理「${targetTitle}」复盘笔记`,
      priority: "medium",
      scheduledTime: "17:00",
      tags: ["目标拆解", "验收"],
    },
  ];

  const content = [
    `🎯 目标任务拆解：「${targetTitle}」`,
    "",
    "已按照“定义目标 → 准备依赖 → 深度执行 → 验收复盘”四步法为你拆解为可直接落地的子任务：",
    ...suggestedTasks.map((t, i) => `${i + 1}. ${t.title}（建议 ${t.scheduledTime}）`),
    "",
    "你可以点击下方卡片按钮，将建议子任务一键写入待办列表。",
  ].join("\n");

  return {
    content,
    mode: "offline",
    suggestedTasks,
  };
}

function runOfflineGeneral(prompt: string, workspace: WorkspaceSnapshot): AiResponse {
  const lower = prompt.toLowerCase();
  if (lower.includes("复盘") || lower.includes("总结") || lower.includes("进度")) {
    return runOfflineDailyReview(workspace);
  }
  if (lower.includes("规划") || lower.includes("时间块") || lower.includes("排期") || lower.includes("日程")) {
    return runOfflinePlanToday(workspace);
  }
  if (lower.includes("拆解") || lower.includes("分解") || lower.includes("目标") || lower.includes("计划")) {
    return runOfflineDecomposeGoal(workspace, prompt);
  }

  const pending = workspace.tasks.filter((t) => !t.completed).length;
  const today = getTodayISO();
  const todayEvents = workspace.events.filter((e) => e.date === today).length;

  return {
    content: [
      `已收到你的指令：「${prompt}」`,
      "",
      `如需接入外部大模型，可在「设置 → AI 与工具」中配置。`,
      `目前工作区有 ${pending} 项未完成待办、${todayEvents} 个今日日程与 ${workspace.notes.length} 篇笔记。`,
      "为你生成了可立即落地的下一步行动建议：",
    ].join("\n"),
    mode: "offline",
    suggestedTasks: [
      {
        title: prompt.length > 32 ? `${prompt.slice(0, 32)}...` : prompt,
        priority: "medium",
        tags: ["AI建议"],
      },
      {
        title: `为「${prompt.slice(0, 18)}」安排 45 分钟专注时间块`,
        priority: "low",
        scheduledTime: "16:30",
        tags: ["时间块"],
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

export async function requestAiAssistant(params: {
  prompt: string;
  workspace: WorkspaceSnapshot;
  aiConfig: AiConfig;
  preset?: AiPresetAction;
  history?: Pick<AiChatMessage, "role" | "content">[];
}): Promise<AiResponse> {
  const { prompt, workspace, aiConfig, preset, history = [] } = params;
  const apiKey = aiConfig.apiKey.trim();
  const baseUrl = (aiConfig.baseUrl.trim() || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const isLocalEndpoint = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(baseUrl);

  const runLocalFallback = (): AiResponse => {
    if (preset === "plan_today") return runOfflinePlanToday(workspace);
    if (preset === "daily_review") return runOfflineDailyReview(workspace);
    if (preset === "decompose_goal") return runOfflineDecomposeGoal(workspace, prompt);
    return runOfflineGeneral(prompt, workspace);
  };

  // 允许本地 Ollama / 本地大模型在无 API Key 情况下直接发起真实请求
  if (!apiKey && !isLocalEndpoint) {
    return runLocalFallback();
  }

  const model = aiConfig.model.trim() || "deepseek-chat";
  const contextText = buildWorkspaceContext(workspace);
  const enabledExtensions = (workspace.settings?.mcpServers ?? []).filter((m) => m.enabled);
  const extensionCatalog =
    enabledExtensions.length > 0
      ? `用户已授权启用的标准扩展（渐进式披露摘要）：\n${enabledExtensions
          .map(
            (e) =>
              `- [${e.kind === "cli_skill" ? "CLI" : "MCP"}] ${e.name} (${e.permission === "ask_write" ? "写入需确认" : "只读"})${e.description ? `：${e.description}` : ""}`
          )
          .join("\n")}`
      : "";

  const systemPrompt = [
    "你是 All Set 桌面效率工作台的内置 AI 助手，请始终使用简洁清晰的中文回答。",
    "以下是用户当前的实时工作区上下文，请基于真实数据进行分析与建议：",
    contextText,
    extensionCatalog,
    "当你的回复包含可落地的行动项或拆解子任务时，请在回复末尾使用 `- [TASK] 具体任务标题` 格式列出 2-4 条，方便用户一键添加到待办列表。",
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.4,
        messages: [
          { role: "system", content: systemPrompt },
          ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
          { role: "user", content: prompt },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error("模型返回内容为空");
    }

    return {
      content,
      mode: "online",
      suggestedTasks: extractSuggestedTasksFromText(content),
    };
  } catch (err) {
    const fallback = runLocalFallback();
    const reason = err instanceof Error ? err.message : "网络或接口异常";
    return {
      ...fallback,
      errorNote: `模型连接失败（${reason}），已使用本地建议回复。`,
    };
  }
}
