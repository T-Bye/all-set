import {
  CURRENT_SCHEMA_VERSION, type BookmarkItem, type NoteFolder, type PromptSnippet,
  type ReminderSettings, type RssFeed, type SavedToolItem, type SyncSettings, type UserSettings, type WorkspaceSnapshot,
} from "@shared/types/workspace";
import { addDaysISO, getTodayISO } from "@shared/utils/date";

export const DEFAULT_FOLDERS: NoteFolder[] = [
  { id: "f-work", name: "工作项目", icon: "💼" },
  { id: "f-clips", name: "网页剪藏", icon: "🌐" },
  { id: "f-rss", name: "RSS 收藏", icon: "📡" },
  { id: "f-review", name: "复盘归档", icon: "🗂️" },
];

const CURATED_EMPTY_FEEDS: [string, string, string, string][] = [
  ["feed-3", "少数派", "https://sspai.com/feed", "效率数字"],
  ["feed-4", "36氪", "https://36kr.com/feed", "科技商业"],
  ["feed-5", "V2EX 热门", "https://www.v2ex.com/index.xml", "开发者社区"],
  ["feed-6", "美团技术团队", "https://tech.meituan.com/feed/", "工程架构"],
  ["feed-7", "Rust Blog", "https://blog.rust-lang.org/feed.xml", "编程语言"],
  ["feed-8", "The Verge", "https://www.theverge.com/rss/index.xml", "科技资讯"],
  ["feed-9", "TechCrunch", "https://techcrunch.com/feed/", "创业动态"],
  ["feed-10", "Ars Technica", "https://feeds.arstechnica.com/arstechnica/index", "深度科技"],
  ["feed-11", "MIT Technology Review", "https://www.technologyreview.com/feed/", "科技前沿"],
  ["feed-12", "OpenAI News", "https://openai.com/news/rss.xml", "AI 前沿"],
  ["feed-13", "Google DeepMind Blog", "https://deepmind.google/blog/rss.xml", "AI 前沿"],
  ["feed-14", "Hugging Face Blog", "https://huggingface.co/blog/feed.xml", "AI 开源"],
  ["feed-15", "GitHub Blog", "https://github.blog/feed/", "开源生态"],
  ["feed-16", "Cloudflare Blog", "https://blog.cloudflare.com/rss/", "工程架构"],
  ["feed-17", "CSS-Tricks", "https://css-tricks.com/feed/", "前端设计"],
  ["feed-18", "Smashing Magazine", "https://www.smashingmagazine.com/feed/", "设计体验"],
  ["feed-19", "Paul Graham Essays", "http://www.aaronsw.com/2002/feeds/pgessays.rss", "深度思考"],
  ["feed-20", "机核 GCORES", "https://www.gcores.com/rss", "文化生活"],
];

export const DEFAULT_RSS_FEEDS: RssFeed[] = [
  {
    id: "feed-1", title: "Hacker News", url: "https://hnrss.org/frontpage", category: "科技前沿", lastFetchedAt: "今日",
    items: [
      { id: "art-1", title: "Local-First Software: Why Your Data Should Live on Your Device", link: "https://www.inkandswitch.com/local-first/", pubDate: "2026-12-26", summary: "探讨本地优先软件架构如何兼顾离线秒开体验、端到端数据归属权与多设备低冲突增量同步。", read: false },
      { id: "art-2", title: "Designing Calm Productivity Tools with Time-Blocking", link: "https://github.com/T-Bye/all-set", pubDate: "2026-12-25", summary: "将待办清单与日程时间轴融合后，每天只需锁定 2–3 个深度专注块，即可大幅减少上下文切换成本。", read: false },
    ],
  },
  {
    id: "feed-2", title: "阮一峰的网络日志", url: "https://www.ruanyifeng.com/blog/atom.xml", category: "独立博客", lastFetchedAt: "今日",
    items: [
      { id: "art-3", title: "科技爱好者周刊：轻量桌面端与跨平台开发趋势", link: "https://www.ruanyifeng.com/blog/", pubDate: "2026-12-25", summary: "随着 Tauri 2 与系统原生 WebView 成熟，越来越多个人效率工具开始用轻量安装包覆盖 Windows、macOS 与 Linux 三端。", read: false },
    ],
  },
  ...CURATED_EMPTY_FEEDS.map(([id, title, url, category]): RssFeed => ({ id, title, url, category, items: [] })),
];

export const DEFAULT_BOOKMARKS: BookmarkItem[] = (
  [
    ["bm-1", "GitHub", "https://github.com", "开发", true],
    ["bm-2", "DeepSeek", "https://chat.deepseek.com", "AI", true],
    ["bm-3", "MDN Web Docs", "https://developer.mozilla.org", "开发", true],
    ["bm-4", "Hacker News", "https://news.ycombinator.com", "资讯", true],
    ["bm-5", "少数派", "https://sspai.com", "效率", false],
    ["bm-6", "Excalidraw", "https://excalidraw.com", "工具", false],
  ] as const
).map(([id, title, url, category, pinned]) => ({ id, title, url, category, pinned }));

export const DEFAULT_PROMPTS: PromptSnippet[] = (
  [
    ["pr-1", "精简润色中文", "写作", true, 5, "请帮我润色下面这段文字：保留核心意思，删除废话和套话，让表达更直接、克制、有条理，直接输出修改后的结果："],
    ["pr-2", "代码审查与隐患排查", "编程", true, 4, "请作为资深工程师审查以下代码，重点指出：1) 潜在边界 Bug 与并发问题；2) 性能瓶颈；3) 更简洁的写法，并给出可直接替换的修改片段："],
    ["pr-3", "会议纪要提炼行动项", "复盘", true, 3, "请把以下会议记录整理为三部分：1) 核心结论（不超过 5 条）；2) 待办行动项（含负责人与截止时间）；3) 悬而未决的风险点："],
    ["pr-4", "深度拆解主题（带变量）", "学习", false, 1, "请用通俗清晰的结构拆解「{{主题}}」：先用一句话说清本质，再列出 3 个核心原理、1 个真实案例，以及最容易踩的 2 个误区。"],
    ["pr-5", "周报一键提炼", "复盘", false, 2, "请把以下零散工作记录整理成一份简洁专业的周报，分为：1) 本周核心产出（量化结果）；2) 推进中与风险；3) 下周重点计划，去掉流水账："],
    ["pr-6", "中英地道互译", "翻译", false, 2, "请将下面内容翻译成自然地道的英文（若为英文则译为自然流畅的中文），保持技术术语准确，避免翻译腔，直接输出结果："],
    ["pr-7", "报错根因定位", "编程", false, 2, "请分析下面这段报错日志与上下文：1) 指出最可能的 1–2 个根本原因；2) 给出最小改动修复步骤；3) 如何补充测试防止复发："],
    ["pr-8", "需求拆解为可执行任务", "规划", false, 1, "请把「{{需求目标}}」拆解为可直接排期的开发/执行清单：按优先级排序，每条控制在 1–2 小时内可完成，并标注关键依赖："],
  ] as const
).map(([id, title, category, pinned, usageCount, content]) => ({ id, title, category, pinned, usageCount, content }));

export const DEFAULT_SAVED_TOOLS: SavedToolItem[] = [
  {
    id: "st-allset-mcp",
    kind: "mcp",
    name: "All Set 本地大脑",
    description: "内置标准 stdio MCP Server，让外部 AI 客户端安全检索你的 FTS5 笔记、日程与待办。",
    command: "all-set --mcp",
    url: "https://github.com/T-Bye/all-set",
    category: "效率",
    pinned: true,
    usageCount: 3,
  },
  {
    id: "st-fs-mcp",
    kind: "mcp",
    name: "Filesystem MCP",
    description: "官方本地文件系统 MCP，免密钥即可安全读取指定目录文档与代码。",
    command: "npx -y @modelcontextprotocol/server-filesystem .",
    url: "https://github.com/modelcontextprotocol/servers",
    category: "开发",
    pinned: true,
    usageCount: 2,
  },
  {
    id: "st-github-mcp",
    kind: "mcp",
    name: "GitHub MCP",
    description: "官方 GitHub MCP，拉取指派的 Issue、PR 评审与仓库代码检索。",
    command: "npx -y @modelcontextprotocol/server-github",
    url: "https://github.com/modelcontextprotocol/servers",
    category: "开发",
    pinned: true,
    usageCount: 2,
  },
  {
    id: "st-context7-mcp",
    kind: "mcp",
    name: "Context7 Docs MCP",
    description: "实时拉取最新版开源库文档与 API 参考，避免 AI 生成过时写法。",
    command: "npx -y @upstash/context7-mcp",
    url: "https://github.com/upstash/context7",
    category: "文档",
    pinned: false,
    usageCount: 1,
  },
  {
    id: "st-playwright-mcp",
    kind: "mcp",
    name: "Playwright Browser MCP",
    description: "微软官方浏览器自动化 MCP，支持页面操作、截图与端到端回归测试。",
    command: "npx -y @playwright/mcp@latest",
    url: "https://github.com/microsoft/playwright-mcp",
    category: "测试",
    pinned: false,
    usageCount: 1,
  },
  {
    id: "st-skill-rootcause",
    kind: "skill",
    name: "第一性原则排障 Skill",
    description: "先用真实日志/调用链证伪根因，再最小闭环修复并补齐防回归测试。",
    command: "---\nname: first-principles-debug\ndescription: 先证根因再修 Bug，禁止靠猜与表面补丁\n---\n1. 收集最小复现步骤与完整报错栈\n2. 拆解输入状态 → 控制流 → 运行时边界\n3. 在根因层做最小修复并补充回归测试",
    category: "工程",
    pinned: true,
    usageCount: 4,
  },
];

export const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  channel: "local", endpoint: "", username: "", folderPath: "", conflictPolicy: "lww", autoSyncMinutes: 5,
};

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: true, eventMinutesBefore: 10, taskTimeReminders: true, habitReminderTime: "21:00", sound: true, nativeNotification: true,
};

export const DEFAULT_SETTINGS: UserSettings = {
  theme: "dark", palette: "crimson", locale: "zh-CN", autoCheckUpdate: true, closeToTray: true,
  ai: { providerName: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", apiKey: "" },
  mcpServers: [],
  sync: DEFAULT_SYNC_SETTINGS,
  reminders: DEFAULT_REMINDER_SETTINGS,
};

export function createSeedWorkspace(deviceId = "dev-local"): WorkspaceSnapshot {
  const today = getTodayISO();
  const tomorrow = addDaysISO(today, 1);
  const now = Date.now();
  const meta = { updatedAt: now, deletedAt: null as null, deviceId };

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    deviceId,
    lastModifiedAt: now,
    tasks: [
      {
        id: "t-1", title: "整理本周重点工作与时间块排期", description: "优先锁定上午 2 小时深度工作时间块，避免碎片化打断。",
        status: "in_progress", completed: false, priority: "high", dueDate: today, scheduledTime: "10:00", tags: ["工作", "重点"],
        subtasks: [
          { id: "st-1", title: "确认今日 3 件最核心任务", completed: true },
          { id: "st-2", title: "把会议与深度工作排进时间轴", completed: true },
          { id: "st-3", title: "晚间完成 10 分钟复盘记录", completed: false },
        ],
        linkedNoteId: "n-1", ...meta,
      },
      {
        id: "t-2", title: "完成需求方案评审与会议纪要整理", description: "会后将结论整理为 Markdown 笔记并拆解后续待办。",
        status: "todo", completed: false, priority: "high", dueDate: today, scheduledTime: "14:00", tags: ["项目", "会议"],
        subtasks: [
          { id: "st-4", title: "提前列出待确认问题清单", completed: true },
          { id: "st-5", title: "同步结论给相关协作方", completed: false },
        ],
        ...meta,
      },
      { id: "t-3", title: "整理个人知识库与周报素材", description: "导出本周关键笔记并归档未完成事项。", status: "todo", completed: false, priority: "medium", dueDate: tomorrow, tags: ["复盘"], subtasks: [], linkedNoteId: "n-2", ...meta },
      { id: "t-4", title: "清理收件箱与待回复消息", description: "集中 20 分钟批处理邮件与即时消息。", status: "done", completed: true, priority: "low", dueDate: today, scheduledTime: "09:00", tags: ["日常"], subtasks: [], ...meta },
    ],
    events: [
      { id: "e-1", title: "上午深度工作时段", date: today, startTime: "10:00", endTime: "11:30", color: "indigo", linkedTaskIds: ["t-1"], linkedNoteIds: ["n-1"], ...meta },
      { id: "e-2", title: "项目方案同步会议", date: today, startTime: "14:00", endTime: "15:30", color: "emerald", meetingUrl: "https://meet.google.com/all-set-sync", linkedTaskIds: ["t-2"], linkedNoteIds: [], ...meta },
      { id: "e-3", title: "晚间复盘与明日规划", date: today, startTime: "19:30", endTime: "20:15", color: "amber", linkedTaskIds: [], linkedNoteIds: ["n-2"], ...meta },
      { id: "e-4", title: "周度回顾与下周目标对齐", date: tomorrow, startTime: "11:00", endTime: "12:00", color: "rose", linkedTaskIds: ["t-3"], linkedNoteIds: ["n-2"], ...meta },
    ],
    habits: [
      { id: "h-1", name: "深度专注工作 2 小时", color: "indigo", completedDates: [-6, -5, -4, -2, -1, 0].map((d) => addDaysISO(today, d)), ...meta },
      { id: "h-2", name: "每日晚间 10 分钟复盘", color: "emerald", completedDates: [-4, -3, -2, -1].map((d) => addDaysISO(today, d)), ...meta },
      { id: "h-3", name: "运动拉伸 30 分钟", color: "amber", completedDates: [-5, -3, -1].map((d) => addDaysISO(today, d)), ...meta },
    ],
    notes: [
      {
        id: "n-1", icon: "📝", title: "今日工作笔记", updatedAt: today, folderId: "f-work", isFavorite: true, lastOpenedAt: now, deletedAt: null, deviceId,
        blocks: [
          { id: "b-1", blockType: "h1", content: "今日重点", ...meta },
          { id: "b-2", blockType: "callout", content: "上午优先完成核心任务，下午集中开会与处理沟通事项。", ...meta },
          { id: "b-3", blockType: "h2", content: "行动清单", ...meta },
          { id: "b-4", blockType: "todo", content: "留出 `2 小时` 连续专注时间", checked: false, linkedEntityId: "t-1", ...meta },
          { id: "b-5", blockType: "bullet", content: "整理 **核心结论** 并同步相关协作者", ...meta },
          { id: "b-6", blockType: "quote", content: "先把今天最重要的一件事安排进日历，再处理其余琐事。", ...meta },
        ],
      },
      {
        id: "n-2", icon: "📅", title: "本周复盘模板", updatedAt: today, folderId: "f-review", isFavorite: false, lastOpenedAt: now - 3600_000, deletedAt: null, deviceId,
        blocks: [
          { id: "b-8", blockType: "h1", content: "本周复盘", ...meta },
          { id: "b-9", blockType: "paragraph", content: "记录本周最值得延续的 **3 个好习惯** 和下周需要调整的节奏。", ...meta },
          { id: "b-10", blockType: "todo", content: "回顾所有未闭环任务并重新排期", checked: false, ...meta },
        ],
      },
      {
        id: "n-3", icon: "🌐", title: "网页剪藏示例：本地优先架构笔记", updatedAt: today, folderId: "f-clips", isFavorite: false, lastOpenedAt: now - 7200_000, sourceUrl: "https://www.inkandswitch.com/local-first/", deletedAt: null, deviceId,
        blocks: [
          { id: "b-11", blockType: "h1", content: "Local-First Software 核心要点", ...meta },
          { id: "b-12", blockType: "callout", content: "来源网页：[inkandswitch.com/local-first](https://www.inkandswitch.com/local-first/)", ...meta },
          { id: "b-13", blockType: "bullet", content: "无等待响应、离线可用、多设备无冲突同步与长期数据归属权。", ...meta },
        ],
      },
    ],
    folders: DEFAULT_FOLDERS.map((f) => ({ ...f, ...meta })),
    rssFeeds: DEFAULT_RSS_FEEDS,
    bookmarks: DEFAULT_BOOKMARKS.map((b) => ({ ...b, ...meta })),
    prompts: DEFAULT_PROMPTS.map((p) => ({ ...p, ...meta })),
    savedTools: DEFAULT_SAVED_TOOLS.map((s) => ({ ...s, ...meta })),
    calendarSubscriptions: [],
    settings: { ...DEFAULT_SETTINGS, onboardingCompleted: false },
  };
}

export const createInitialWorkspace = createSeedWorkspace;

export function createBlankWorkspace(preserve?: Partial<WorkspaceSnapshot>): WorkspaceSnapshot {
  const now = Date.now();
  const prevSettings = preserve?.settings;
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    deviceId: preserve?.deviceId ?? "dev-local",
    lastModifiedAt: now,
    tasks: [],
    events: [],
    habits: [],
    notes: [],
    folders: [],
    rssFeeds: preserve?.rssFeeds ?? DEFAULT_RSS_FEEDS,
    bookmarks: [],
    prompts: [],
    savedTools: [],
    calendarSubscriptions: [],
    settings: {
      ...DEFAULT_SETTINGS,
      ...(prevSettings ?? {}),
      ai: { ...DEFAULT_SETTINGS.ai, ...(prevSettings?.ai ?? {}) },
      mcpServers: prevSettings?.mcpServers ?? DEFAULT_SETTINGS.mcpServers,
      sync: { ...DEFAULT_SYNC_SETTINGS, ...(prevSettings?.sync ?? {}) },
      reminders: { ...DEFAULT_REMINDER_SETTINGS, ...(prevSettings?.reminders ?? {}) },
      onboardingCompleted: true,
    },
  };
}
