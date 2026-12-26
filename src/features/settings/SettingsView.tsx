import { useEffect, useRef, useState } from "react";
import {
  Bot,
  Calendar,
  Check,
  Cloud,
  Download,
  FolderOpen,
  FolderSync,
  Globe,
  HardDrive,
  KeyRound,
  Languages,
  Moon,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sun,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react";
import {
  checkAppUpdate,
  exportEventsToICS,
  getLocalSecrets,
  isTauriRuntime,
  listExtensionPlugins,
  parseICSFile,
  probeMcpTools,
  runCliSkillSync,
  runCloudSync,
  runFolderSync,
  runWebdavSync,
  scaffoldExtensionPlugin,
  setLocalSecret,
  type AppUpdateInfo,
  type ExtensionTemplateId,
} from "@shared/api/tauriBridge";
import { COLOR_PALETTES } from "@shared/theme/palettes";
import { SelectMenu } from "@shared/components/SelectMenu";
import { MoreMenu } from "@shared/components/MoreMenu";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type {
  DiscoveredPlugin,
  ExtensionKind,
  ExtensionPermission,
  Locale,
  McpServerConfig,
  SyncChannel,
  SyncConflictPolicy,
  WorkspaceSnapshot,
} from "@shared/types/workspace";
import { createId } from "@shared/utils/date";

interface SettingsViewProps {
  store: WorkspaceStore;
}

type SettingsTab = "appearance" | "ai_mcp" | "sync_data";

export function SettingsView({ store }: SettingsViewProps) {
  const { settings, workspace, appInfo, locale, t } = store;
  const isZh = locale === "zh-CN";
  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");
  const [mcpName, setMcpName] = useState("");
  const [mcpCmd, setMcpCmd] = useState("");
  const [extKind, setExtKind] = useState<ExtensionKind>("mcp");
  const [extPerm, setExtPerm] = useState<ExtensionPermission>("readonly");
  const [extDesc, setExtDesc] = useState("");
  const [showAddExt, setShowAddExt] = useState(false);
  const [pluginsDir, setPluginsDir] = useState("");
  const [diskPlugins, setDiskPlugins] = useState<DiscoveredPlugin[]>([]);
  const [runningExtId, setRunningExtId] = useState<string | null>(null);
  const [pendingConfirmExt, setPendingConfirmExt] = useState<McpServerConfig | null>(null);
  const [envModalExt, setEnvModalExt] = useState<McpServerConfig | null>(null);
  const [envDraftText, setEnvDraftText] = useState("");
  const [localSecrets, setLocalSecrets] = useState<Record<string, string>>({});
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<AppUpdateInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [webdavPassword, setWebdavPassword] = useState("");
  const [cloudToken, setCloudToken] = useState("");
  const [syncing, setSyncing] = useState(false);
  const jsonFileRef = useRef<HTMLInputElement | null>(null);
  const icsFileRef = useRef<HTMLInputElement | null>(null);
  const skillImportRef = useRef<HTMLInputElement | null>(null);

  // Hydrate persistent local-only secrets (never stored in sync snapshot)
  useEffect(() => {
    void getLocalSecrets().then((secrets) => {
      setLocalSecrets(secrets);
      if (secrets.webdav_password) setWebdavPassword(secrets.webdav_password);
      if (secrets.cloud_token) setCloudToken(secrets.cloud_token);
    });
  }, []);

  const refreshDiskPlugins = async () => {
    const res = await listExtensionPlugins();
    setPluginsDir(res.pluginsDir);
    setDiskPlugins(res.plugins);
  };

  useEffect(() => {
    if (activeTab === "ai_mcp") {
      void refreshDiskPlugins();
    }
  }, [activeTab]);

  const syncCfg = settings.sync ?? {
    channel: "local" as SyncChannel,
    endpoint: "",
    username: "",
    folderPath: "",
    conflictPolicy: "keep_copy" as SyncConflictPolicy,
    autoSyncMinutes: 5,
  };

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2200);
  };

  const handleAddMcp = () => {
    if (!mcpName.trim() || !mcpCmd.trim()) return;
    store.updateSettings({
      mcpServers: [
        ...settings.mcpServers,
        {
          id: createId("ext"),
          name: mcpName.trim(),
          command: mcpCmd.trim(),
          kind: extKind,
          description: extDesc.trim() || undefined,
          permission: extPerm,
          enabled: extPerm === "readonly",
        },
      ],
    });
    setMcpName("");
    setMcpCmd("");
    setExtDesc("");
    flash(
      extPerm === "ask_write"
        ? isZh
          ? "已添加（含写权限，默认关闭，请手动开启）"
          : "Added (disabled by default for write safety)"
        : isZh
          ? "已加入扩展白名单"
          : "Added to extension whitelist"
    );
  };

  const parseEnvMap = (raw: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const idx = line.indexOf("=");
      if (idx <= 0) continue;
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      if (k) out[k] = v;
    }
    return out;
  };

  const executeExtension = async (srv: McpServerConfig) => {
    setRunningExtId(srv.id);
    const extEnvRaw = localSecrets[`ext_env:${srv.id}`] ?? "";
    const envVars = parseEnvMap(extEnvRaw);
    try {
      if ((srv.kind ?? "mcp") === "cli_skill") {
        const res = await runCliSkillSync({
          provider: srv.name,
          command: srv.command,
          envVars,
        });
        if (res.ok) {
          store.mergeExternalEntities({
            tasks: res.tasks,
            events: res.events,
            notes: res.notes,
          });
          store.updateSettings({
            mcpServers: settings.mcpServers.map((m) =>
              m.id === srv.id
                ? { ...m, lastSyncedAt: new Date().toLocaleTimeString() }
                : m
            ),
          });
        }
        flash(res.message);
      } else {
        const res = await probeMcpTools({
          serverName: srv.name,
          commandOrUrl: srv.command,
          envVars,
        });
        if (res.ok) {
          store.updateSettings({
            mcpServers: settings.mcpServers.map((m) =>
              m.id === srv.id ? { ...m, toolsCount: res.tools.length } : m
            ),
          });
        }
        flash(res.message);
      }
    } finally {
      setRunningExtId(null);
    }
  };

  const handleRunExtensionClick = (srv: McpServerConfig) => {
    if (!srv.enabled) {
      flash(isZh ? "请先开启该扩展开关" : "Enable this extension first");
      return;
    }
    if ((srv.permission ?? "readonly") === "ask_write") {
      setPendingConfirmExt(srv);
      return;
    }
    void executeExtension(srv);
  };

  const handleImportSkillOrPlugin = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? "").trim();
      if (file.name.endsWith(".json")) {
        try {
          const parsed = JSON.parse(raw) as {
            name?: string;
            displayName?: string;
            description?: string;
            permission?: ExtensionPermission;
            cliCommand?: string;
            mcpServers?: Record<string, { command?: string; args?: string[]; url?: string }>;
          };
          if (parsed.mcpServers) {
            const added: McpServerConfig[] = Object.entries(parsed.mcpServers).map(
              ([name, cfg]) => ({
                id: createId("ext"),
                name,
                kind: "mcp",
                command: cfg.url
                  ? cfg.url
                  : [cfg.command ?? "", ...(cfg.args ?? [])].join(" ").trim(),
                permission: "readonly",
                enabled: false,
              })
            );
            store.updateSettings({
              mcpServers: [...settings.mcpServers, ...added],
            });
            flash(
              isZh
                ? `已导入 ${added.length} 个 MCP（默认关闭，请核对后开启）`
                : `Imported ${added.length} MCP servers (disabled by default)`
            );
            return;
          }
          if (parsed.name) {
            store.updateSettings({
              mcpServers: [
                ...settings.mcpServers,
                {
                  id: createId("ext"),
                  name: parsed.displayName ?? parsed.name,
                  description: parsed.description,
                  kind: parsed.cliCommand ? "cli_skill" : "mcp",
                  command: parsed.cliCommand ?? "",
                  permission: parsed.permission ?? "readonly",
                  enabled: false,
                },
              ],
            });
            flash(isZh ? `已导入插件「${parsed.name}」（默认关闭）` : `Imported ${parsed.name}`);
          }
        } catch {
          flash(isZh ? "JSON 格式无效" : "Invalid JSON");
        }
      } else {
        // Parse SKILL.md YAML frontmatter
        const nameMatch = raw.match(/^name:\s*(.+)$/m);
        const descMatch = raw.match(/^description:\s*(.+)$/m);
        const name = nameMatch
          ? nameMatch[1].trim().replace(/^["']|["']$/g, "")
          : file.name.replace(/\.md$/i, "");
        const desc = descMatch
          ? descMatch[1].trim().replace(/^["']|["']$/g, "")
          : "";
        store.updateSettings({
          mcpServers: [
            ...settings.mcpServers,
            {
              id: createId("ext"),
              name,
              description: desc,
              kind: "cli_skill",
              command: "",
              permission: "readonly",
              enabled: false,
            },
          ],
        });
        flash(isZh ? `已导入 Skill「${name}」` : `Imported Skill "${name}"`);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const extensionTemplates: {
    id: ExtensionTemplateId;
    label: string;
    name: string;
    kind: ExtensionKind;
    command: string;
    description: string;
    permission: ExtensionPermission;
    defaultEnabled: boolean;
  }[] = [
    {
      id: "jira",
      label: "Jira",
      name: "Jira (MCP)",
      kind: "mcp",
      command: "npx -y @sooperset/mcp-atlassian",
      description: isZh
        ? "拉取指派给我的 Jira Issue 并同步为待办（需配置 JIRA_URL / TOKEN）"
        : "Sync assigned Jira issues via standard MCP",
      permission: "ask_write",
      defaultEnabled: false,
    },
    {
      id: "feishu",
      label: isZh ? "飞书" : "Feishu",
      name: isZh ? "飞书 (MCP / Skill)" : "Feishu (MCP / Skill)",
      kind: "mcp",
      command: "npx -y @larksuiteoapi/lark-mcp mcp -a ${FEISHU_APP_ID} -s ${FEISHU_APP_SECRET}",
      description: isZh
        ? "同步飞书今日会议日程链接与飞书待办任务"
        : "Sync Feishu meetings and tasks via standard MCP",
      permission: "readonly",
      defaultEnabled: false,
    },
    {
      id: "github",
      label: "GitHub",
      name: "GitHub (MCP)",
      kind: "mcp",
      command: "npx -y @modelcontextprotocol/server-github",
      description: isZh
        ? "拉取指派给我的 GitHub Issue 与待审 PR"
        : "Sync assigned GitHub Issues and PR reviews",
      permission: "ask_write",
      defaultEnabled: false,
    },
    {
      id: "gitlab",
      label: "GitLab",
      name: "GitLab (MCP)",
      kind: "mcp",
      command: "npx -y @modelcontextprotocol/server-gitlab",
      description: isZh
        ? "同步自建或官方 GitLab Issue 与 Merge Request"
        : "Sync GitLab issues and merge requests",
      permission: "ask_write",
      defaultEnabled: false,
    },
    {
      id: "linear",
      label: "Linear",
      name: "Linear (MCP)",
      kind: "mcp",
      command: "npx -y mcp-remote https://mcp.linear.app/sse",
      description: isZh
        ? "同步 Linear 当前迭代个人任务与状态"
        : "Sync Linear cycle issues via official MCP",
      permission: "ask_write",
      defaultEnabled: false,
    },
    {
      id: "notion",
      label: "Notion",
      name: "Notion (MCP)",
      kind: "mcp",
      command: "npx -y @notionhq/notion-mcp-server",
      description: isZh
        ? "检索 Notion 知识库文档或拉取数据库待办"
        : "Query Notion docs and database tasks",
      permission: "readonly",
      defaultEnabled: false,
    },
    {
      id: "dingtalk",
      label: isZh ? "钉钉" : "DingTalk",
      name: isZh ? "钉钉 (MCP)" : "DingTalk (MCP)",
      kind: "mcp",
      command: "npx -y dingtalk-mcp",
      description: isZh
        ? "同步钉钉当日会议日程与审批待办"
        : "Sync DingTalk meetings and approval tasks",
      permission: "readonly",
      defaultEnabled: false,
    },
    {
      id: "slack",
      label: "Slack",
      name: "Slack (MCP)",
      kind: "mcp",
      command: "npx -y @modelcontextprotocol/server-slack",
      description: isZh
        ? "将 Slack 收藏/稍后处理消息同步为待办"
        : "Turn saved Slack items into tasks",
      permission: "readonly",
      defaultEnabled: false,
    },
    {
      id: "gcal",
      label: isZh ? "Google 日历" : "Google Cal",
      name: isZh ? "Google 日历 (MCP)" : "Google Calendar (MCP)",
      kind: "mcp",
      command: "npx -y @cocal/google-calendar-mcp",
      description: isZh
        ? "拉取 Google Calendar 日程与 Meet 会议链接"
        : "Sync Google Calendar events & Meet links",
      permission: "readonly",
      defaultEnabled: false,
    },
    {
      id: "custom",
      label: isZh ? "CLI 示例" : "CLI Sample",
      name: isZh ? "自定义 CLI Skill" : "Custom CLI Skill",
      kind: "cli_skill",
      command:
        "node -e \"console.log(JSON.stringify({tasks:[{id:'demo-1',title:'来自标准 CLI Skill 的示例任务',priority:'medium',external:{provider:'custom-cli',externalId:'CLI-1',label:'CLI-1'}}]}))\"",
      description: isZh
        ? "运行任意本地命令输出标准 JSON 自动导入任务/日程/笔记"
        : "Run any local CLI returning {tasks, events, notes} JSON",
      permission: "readonly",
      defaultEnabled: true,
    },
  ];

  const handleScaffoldTemplate = async (tpl: ExtensionTemplateId) => {
    const meta = extensionTemplates.find((x) => x.id === tpl);
    if (!meta) return;

    // 1. Always add into user's extension whitelist if not yet added (works in BOTH Web & Desktop!)
    const exists = settings.mcpServers.some((m) => m.name === meta.name);
    if (!exists) {
      store.updateSettings({
        mcpServers: [
          ...settings.mcpServers,
          {
            id: createId("ext"),
            name: meta.name,
            kind: meta.kind,
            command: meta.command,
            description: meta.description,
            permission: meta.permission,
            enabled: meta.defaultEnabled,
          },
        ],
      });
    }

    // 2. In Desktop Tauri runtime, also scaffold the real plugins/<dir>/ bundle on disk
    if (isTauriRuntime()) {
      const res = await scaffoldExtensionPlugin(tpl);
      if (res.ok && res.plugin) {
        await refreshDiskPlugins();
      }
      flash(res.message);
    } else {
      flash(
        exists
          ? isZh
            ? `「${meta.name}」已在白名单中`
            : `${meta.name} is already added`
          : isZh
            ? `已添加「${meta.name}」到白名单（${meta.defaultEnabled ? "已启用" : "默认关闭，请核对后开启"}）`
            : `Added ${meta.name} (${meta.defaultEnabled ? "enabled" : "disabled by default"})`
      );
    }
  };

  const handleExportIcs = () => {
    const ics = exportEventsToICS(workspace);
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "all-set-calendar.ics";
    a.click();
    URL.revokeObjectURL(url);
    flash(isZh ? "已导出日历" : "Calendar exported");
  };

  const handleExportJson = () => {
    // Strip API key from exported backup for security
    const sanitized: WorkspaceSnapshot = {
      ...workspace,
      settings: workspace.settings
        ? {
            ...workspace.settings,
            ai: { ...workspace.settings.ai, apiKey: "" },
          }
        : undefined,
    };
    const blob = new Blob([JSON.stringify(sanitized, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "all-set-backup.json";
    a.click();
    URL.revokeObjectURL(url);
    flash(isZh ? "已导出脱敏备份（不含密钥）" : "Backup exported (keys stripped)");
  };

  const handleImportIcs = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const events = parseICSFile(String(reader.result ?? ""));
      if (events.length > 0) {
        store.mergeExternalEntities({ events });
        flash(
          isZh
            ? `已导入 ${events.length} 条日历日程`
            : `Imported ${events.length} events`
        );
      } else {
        flash(isZh ? "未识别到有效日程" : "No valid events found");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleCheckUpdateNow = async () => {
    setCheckingUpdate(true);
    try {
      const info = await checkAppUpdate();
      setUpdateResult(info);
      flash(
        info.hasUpdate
          ? isZh
            ? `发现新版本 v${info.latestVersion}`
            : `Update available: v${info.latestVersion}`
          : isZh
            ? `当前已是最新版本 (v${info.currentVersion})`
            : `Up to date (v${info.currentVersion})`
      );
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as WorkspaceSnapshot;
        if (
          !Array.isArray(parsed.tasks) ||
          !Array.isArray(parsed.events) ||
          !Array.isArray(parsed.notes)
        ) {
          throw new Error("Invalid");
        }
        store.replaceWorkspace(parsed);
        flash(isZh ? "已恢复备份" : "Backup restored");
      } catch {
        flash(isZh ? "文件格式不对" : "Invalid file");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const tabs: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
    { id: "appearance", label: t("tabAppearance"), icon: Palette },
    { id: "ai_mcp", label: t("tabAiMcp"), icon: Bot },
    { id: "sync_data", label: t("tabSyncData"), icon: FolderSync },
  ];

  const aiPresets = [
    { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
    { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
    { name: "Ollama", baseUrl: "http://localhost:11434/v1", model: "qwen2.5:14b" },
  ];

  const syncChannels: {
    id: SyncChannel;
    label: string;
    icon: typeof HardDrive;
  }[] = [
    { id: "local", label: t("syncChannelLocal"), icon: HardDrive },
    { id: "webdav", label: t("syncChannelWebdav"), icon: Globe },
    { id: "folder", label: t("syncChannelFolder"), icon: FolderSync },
    { id: "cloud", label: t("syncChannelCloud"), icon: Cloud },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* 顶部 Tab */}
      <div className="as-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-2">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`settings-tab-${id}`}
                onClick={() => setActiveTab(id)}
                style={
                  active
                    ? {
                        backgroundColor: "var(--as-accent)",
                        color: "var(--as-accent-fg)",
                      }
                    : { color: "var(--as-ink-secondary)" }
                }
                className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
                  active ? "shadow-xs" : "hover:bg-[var(--as-surface-subtle)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {notice && (
          <span
            className="rounded-lg px-2.5 py-1 text-xs font-medium"
            style={{
              backgroundColor: "var(--as-accent-soft)",
              color: "var(--as-accent)",
            }}
          >
            {notice}
          </span>
        )}
      </div>

      {/* Tab 1: 外观（主题色 + 明暗 + 语言） */}
      {activeTab === "appearance" && (
        <div className="space-y-5">
          <section className="as-card rounded-2xl p-5">
            <h3 className="text-sm font-semibold">
              {isZh ? "主题色" : "Color Theme"}
            </h3>
            <div className="mt-3.5 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {COLOR_PALETTES.map((pal) => {
                const active = (settings.palette ?? "porcelain") === pal.id;
                const swatches =
                  settings.theme === "dark" ? pal.swatchesDark : pal.swatchesLight;
                return (
                  <button
                    key={pal.id}
                    type="button"
                    data-testid={`settings-palette-${pal.id}`}
                    onClick={() => store.updateSettings({ palette: pal.id })}
                    style={
                      active
                        ? {
                            borderColor: "var(--as-accent)",
                            backgroundColor: "var(--as-accent-soft)",
                          }
                        : { borderColor: "var(--as-border)" }
                    }
                    className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-left transition hover:border-[var(--as-border-strong)]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-semibold">
                        {isZh ? pal.nameZh : pal.nameEn}
                      </span>
                      {active && (
                        <Check
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: "var(--as-accent)" }}
                        />
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {swatches.slice(0, 3).map((hex, i) => (
                        <span
                          key={i}
                          className="h-3.5 w-3.5 rounded-full border border-black/15"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <section className="as-card rounded-2xl p-5">
              <h3 className="text-sm font-semibold">{t("themeSectionTitle")}</h3>
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="settings-theme-light"
                  onClick={() => store.updateSettings({ theme: "light" })}
                  style={
                    settings.theme === "light"
                      ? {
                          borderColor: "var(--as-accent)",
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent)",
                        }
                      : { borderColor: "var(--as-border)" }
                  }
                  className="flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-medium"
                >
                  <Sun className="h-4 w-4" />
                  <span>{t("themeLightTitle")}</span>
                </button>
                <button
                  type="button"
                  data-testid="settings-theme-dark"
                  onClick={() => store.updateSettings({ theme: "dark" })}
                  style={
                    settings.theme === "dark"
                      ? {
                          borderColor: "var(--as-accent)",
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent)",
                        }
                      : { borderColor: "var(--as-border)" }
                  }
                  className="flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-medium"
                >
                  <Moon className="h-4 w-4" />
                  <span>{t("themeDarkTitle")}</span>
                </button>
              </div>
            </section>

            <section className="as-card rounded-2xl p-5">
              <div className="flex items-center gap-1.5">
                <Languages className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
                <h3 className="text-sm font-semibold">{t("languageSectionTitle")}</h3>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                {(
                  [
                    { id: "zh-CN", label: "简体中文" },
                    { id: "en-US", label: "English" },
                  ] as { id: Locale; label: string }[]
                ).map((opt) => {
                  const active = locale === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`settings-locale-${opt.id}`}
                      onClick={() => store.updateSettings({ locale: opt.id })}
                      style={
                        active
                          ? {
                              borderColor: "var(--as-accent)",
                              backgroundColor: "var(--as-accent-soft)",
                              color: "var(--as-accent)",
                            }
                          : { borderColor: "var(--as-border)" }
                      }
                      className="rounded-xl border py-2.5 text-xs font-medium"
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Tab 2: AI 与工具 */}
      {activeTab === "ai_mcp" && (
        <div className="space-y-5">
          <section className="as-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{isZh ? "AI 模型" : "AI Model"}</h3>
              <div className="flex gap-1.5">
                {aiPresets.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() =>
                      store.updateSettings({
                        ai: {
                          ...settings.ai,
                          providerName: p.name,
                          baseUrl: p.baseUrl,
                          model: p.model,
                        },
                      })
                    }
                    className="as-btn-ghost rounded-lg px-2.5 py-1 text-xs"
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs">
                <span style={{ color: "var(--as-ink-muted)" }}>API URL</span>
                <input
                  value={settings.ai.baseUrl}
                  onChange={(e) =>
                    store.updateSettings({
                      ai: { ...settings.ai, baseUrl: e.target.value },
                    })
                  }
                  className="as-input mt-1 w-full rounded-xl px-3 py-2 text-xs"
                />
              </label>
              <label className="block text-xs">
                <span style={{ color: "var(--as-ink-muted)" }}>
                  {isZh ? "模型名称" : "Model"}
                </span>
                <input
                  value={settings.ai.model}
                  onChange={(e) =>
                    store.updateSettings({
                      ai: { ...settings.ai, model: e.target.value },
                    })
                  }
                  className="as-input mt-1 w-full rounded-xl px-3 py-2 text-xs"
                />
              </label>
              <label className="block text-xs sm:col-span-2">
                <span style={{ color: "var(--as-ink-muted)" }}>API Key</span>
                <input
                  type="password"
                  value={settings.ai.apiKey}
                  onChange={(e) =>
                    store.updateSettings({
                      ai: { ...settings.ai, apiKey: e.target.value },
                    })
                  }
                  placeholder="sk-..."
                  className="as-input mt-1 w-full rounded-xl px-3 py-2 text-xs"
                />
              </label>
            </div>
          </section>

          <section className="as-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
                <h3 className="text-sm font-semibold">
                  {isZh ? "标准协议扩展（MCP & CLI Skill）" : "Extensions (MCP & CLI Skill)"}
                </h3>
                <span
                  className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                  style={{
                    backgroundColor: "var(--as-surface-subtle)",
                    color: "var(--as-ink-muted)",
                  }}
                >
                  {settings.mcpServers.filter((m) => m.enabled).length}/
                  {settings.mcpServers.length}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  ref={skillImportRef}
                  type="file"
                  accept=".json,.md"
                  onChange={handleImportSkillOrPlugin}
                  className="hidden"
                />
                <button
                  type="button"
                  data-testid="ext-toggle-add-btn"
                  onClick={() => setShowAddExt((v) => !v)}
                  className="as-btn-primary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{isZh ? "添加扩展" : "Add Extension"}</span>
                </button>
                <MoreMenu
                  testId="ext-more-menu"
                  title={isZh ? "更多操作" : "More"}
                  items={[
                    {
                      id: "import-skill",
                      label: isZh ? "导入 SKILL.md / JSON" : "Import SKILL / JSON",
                      icon: Upload,
                      onClick: () => skillImportRef.current?.click(),
                    },
                    {
                      id: "rescan-plugins",
                      label: isZh ? "重新扫描本地插件目录" : "Rescan plugins/",
                      icon: RefreshCw,
                      onClick: () => void refreshDiskPlugins(),
                    },
                  ]}
                />
              </div>
            </div>

            {/* 白名单扩展列表 */}
            <div className="mt-3 space-y-2">
              {settings.mcpServers.length === 0 ? (
                <div
                  className="rounded-xl border border-dashed px-4 py-5 text-center text-xs"
                  style={{
                    borderColor: "var(--as-border-strong)",
                    color: "var(--as-ink-muted)",
                  }}
                >
                  {isZh
                    ? "当前未接入任何外部扩展（纯本地零外连），按需添加你的 MCP 或 CLI Skill"
                    : "No external extensions enabled. Add your own MCP server or CLI Skill below."}
                </div>
              ) : (
                settings.mcpServers.map((srv) => {
                  const isCli = (srv.kind ?? "mcp") === "cli_skill";
                  const perm = srv.permission ?? "readonly";
                  return (
                    <div
                      key={srv.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3 py-2.5"
                      style={{ borderColor: "var(--as-hairline)" }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor: isCli
                                ? "var(--as-ochre-soft)"
                                : "var(--as-accent-soft)",
                              color: isCli ? "var(--as-ochre)" : "var(--as-accent)",
                            }}
                          >
                            {isCli ? (
                              <Terminal className="h-2.5 w-2.5" />
                            ) : (
                              <Server className="h-2.5 w-2.5" />
                            )}
                            {isCli ? "CLI" : "MCP"}
                          </span>
                          <span className="truncate text-xs font-semibold">
                            {srv.name}
                          </span>
                          {typeof srv.toolsCount === "number" && (
                            <span
                              className="tabular-nums text-[10.5px]"
                              style={{ color: "var(--as-sage)" }}
                            >
                              {srv.toolsCount} tools
                            </span>
                          )}
                          {srv.lastSyncedAt && (
                            <span
                              className="tabular-nums text-[10.5px]"
                              style={{ color: "var(--as-ink-muted)" }}
                            >
                              · {srv.lastSyncedAt}
                            </span>
                          )}
                        </div>
                        {srv.description && (
                          <div
                            className="mt-0.5 truncate text-[11px]"
                            style={{ color: "var(--as-ink-secondary)" }}
                          >
                            {srv.description}
                          </div>
                        )}
                        <div
                          className="mt-0.5 truncate font-mono text-[11px]"
                          style={{ color: "var(--as-ink-muted)" }}
                        >
                          {srv.command || (isZh ? "未填命令" : "No command")}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <SelectMenu<ExtensionPermission>
                          value={perm}
                          align="right"
                          onChange={(nextPerm) =>
                            store.updateSettings({
                              mcpServers: settings.mcpServers.map((m) =>
                                m.id === srv.id ? { ...m, permission: nextPerm } : m
                              ),
                            })
                          }
                          options={[
                            {
                              value: "readonly",
                              label: isZh ? "仅只读" : "Read-only",
                              dotColor: "var(--as-sage)",
                            },
                            {
                              value: "ask_write",
                              label: isZh ? "写入前确认" : "Ask on write",
                              dotColor: "var(--as-warm)",
                            },
                          ]}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setEnvModalExt(srv);
                            setEnvDraftText(localSecrets[`ext_env:${srv.id}`] ?? "");
                          }}
                          title={isZh ? "配置本机环境变量与密钥" : "Local env & secrets"}
                          className="as-btn-ghost flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                        >
                          <KeyRound className="h-3 w-3" />
                          <span>{isZh ? "密钥" : "Env"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={runningExtId === srv.id}
                          onClick={() => handleRunExtensionClick(srv)}
                          title={isCli ? (isZh ? "运行同步" : "Run sync") : (isZh ? "探活 tools/list" : "Probe MCP")}
                          className="as-btn-ghost flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-45"
                        >
                          <Play className="h-3 w-3" />
                          <span>
                            {isCli
                              ? isZh
                                ? "同步"
                                : "Sync"
                              : isZh
                                ? "探活"
                                : "Probe"}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            store.updateSettings({
                              mcpServers: settings.mcpServers.map((m) =>
                                m.id === srv.id ? { ...m, enabled: !m.enabled } : m
                              ),
                            })
                          }
                          style={
                            srv.enabled
                              ? {
                                  backgroundColor: "var(--as-accent-soft)",
                                  color: "var(--as-accent)",
                                }
                              : {
                                  backgroundColor: "var(--as-surface-subtle)",
                                  color: "var(--as-ink-muted)",
                                }
                          }
                          className="rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                        >
                          {srv.enabled ? "ON" : "OFF"}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            store.updateSettings({
                              mcpServers: settings.mcpServers.filter((m) => m.id !== srv.id),
                            })
                          }
                          className="rounded-lg p-1 hover:bg-[var(--as-warm-soft)]"
                          style={{ color: "var(--as-warm)" }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* 按需展开：自定义扩展表单 + 常用模板库 + 本地插件目录 */}
            {showAddExt && (
              <div
                className="mt-4 space-y-4 rounded-xl border p-4"
                style={{
                  borderColor: "var(--as-hairline)",
                  backgroundColor: "var(--as-surface-subtle)",
                }}
              >
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold" style={{ color: "var(--as-ink-secondary)" }}>
                    {isZh ? "手动接入 MCP 或 CLI Skill" : "Add Custom MCP / CLI Skill"}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <SelectMenu<ExtensionKind>
                      value={extKind}
                      onChange={setExtKind}
                      options={[
                        { value: "mcp", label: "MCP" },
                        { value: "cli_skill", label: "CLI Skill" },
                      ]}
                    />
                    <input
                      data-testid="ext-name-input"
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder={isZh ? "名称（如 jira / feishu）" : "Name (e.g. jira)"}
                      className="as-input w-40 rounded-xl px-3 py-1.5 text-xs"
                    />
                    <SelectMenu<ExtensionPermission>
                      value={extPerm}
                      onChange={setExtPerm}
                      options={[
                        { value: "readonly", label: isZh ? "仅只读" : "Read-only", dotColor: "var(--as-sage)" },
                        { value: "ask_write", label: isZh ? "写入前确认" : "Ask on write", dotColor: "var(--as-warm)" },
                      ]}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      data-testid="ext-cmd-input"
                      value={mcpCmd}
                      onChange={(e) => setMcpCmd(e.target.value)}
                      placeholder={
                        extKind === "mcp"
                          ? isZh
                            ? "MCP 启动命令或 HTTP 地址 (npx ... / https://...)"
                            : "MCP command or HTTP URL"
                          : isZh
                            ? "CLI 命令（标准输出 {tasks, events, notes} JSON）"
                            : "CLI command returning {tasks, events, notes} JSON"
                      }
                      className="as-input flex-1 rounded-xl px-3 py-1.5 font-mono text-xs"
                    />
                    <button
                      type="button"
                      data-testid="ext-add-btn"
                      onClick={handleAddMcp}
                      className="as-btn-primary flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-medium"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t("add")}</span>
                    </button>
                  </div>
                </div>

                <div
                  className="border-t pt-3"
                  style={{ borderColor: "var(--as-hairline)" }}
                >
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: "var(--as-ink-secondary)" }}>
                    <FolderOpen
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--as-ink-muted)" }}
                    />
                    <span>
                      {isZh ? "常用标准协议模板（点击加入白名单）" : "Standard Protocol Templates"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {extensionTemplates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        data-testid={`ext-tpl-${tpl.id}`}
                        onClick={() => void handleScaffoldTemplate(tpl.id)}
                        className="as-btn-ghost rounded-lg px-2.5 py-1 text-[11px]"
                      >
                        + {tpl.label}
                      </button>
                    ))}
                  </div>

                  {pluginsDir && (
                    <div
                      className="mt-2 truncate font-mono text-[10.5px]"
                      style={{ color: "var(--as-ink-muted)" }}
                    >
                      {pluginsDir}
                    </div>
                  )}

                  {diskPlugins.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {diskPlugins.map((pl) => (
                        <div
                          key={pl.dir}
                          className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                          style={{
                            borderColor: "var(--as-hairline)",
                            backgroundColor: "var(--as-surface)",
                          }}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold">{pl.displayName}</div>
                            <div
                              className="truncate text-[10.5px]"
                              style={{ color: "var(--as-ink-muted)" }}
                            >
                              {pl.skillSummary ?? pl.description}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (settings.mcpServers.some((m) => m.name === pl.displayName)) {
                                flash(isZh ? "已在白名单中" : "Already added");
                                return;
                              }
                              store.updateSettings({
                                mcpServers: [
                                  ...settings.mcpServers,
                                  {
                                    id: createId("ext"),
                                    name: pl.displayName,
                                    description: pl.skillSummary ?? pl.description,
                                    kind: pl.cliCommand ? "cli_skill" : "mcp",
                                    command: pl.cliCommand || pl.path,
                                    permission:
                                      pl.permission === "ask_write"
                                        ? "ask_write"
                                        : "readonly",
                                    enabled: !pl.defaultDisabled,
                                  },
                                ],
                              });
                              flash(isZh ? `已载入 ${pl.displayName}` : `Loaded ${pl.displayName}`);
                            }}
                            className="as-btn-ghost shrink-0 rounded-lg px-2 py-1 text-[11px]"
                          >
                            {isZh ? "载入" : "Load"}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 扩展环境变量 / 密钥本机配置弹窗 */}
          {envModalExt && (
            <div
              onClick={() => setEnvModalExt(null)}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="as-sheet w-full max-w-md space-y-3 rounded-2xl p-5"
                style={{ boxShadow: "var(--as-shadow-float)" }}
              >
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
                  <h4 className="text-sm font-semibold">
                    {envModalExt.name} · {isZh ? "本机环境变量" : "Local Secrets"}
                  </h4>
                </div>
                <textarea
                  rows={5}
                  value={envDraftText}
                  onChange={(e) => setEnvDraftText(e.target.value)}
                  placeholder={"JIRA_URL=https://your.atlassian.net\nJIRA_API_TOKEN=xxx"}
                  className="as-input w-full resize-none rounded-xl p-3 font-mono text-xs"
                />
                <div
                  className="text-[11px]"
                  style={{ color: "var(--as-ink-muted)" }}
                >
                  {isZh
                    ? "仅保存于本机密钥库，绝不写入多端同步或备份导出文件。"
                    : "Stored locally only. Never synced or exported."}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEnvModalExt(null)}
                    className="as-btn-ghost rounded-xl px-3 py-1.5 text-xs"
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const updated = await setLocalSecret(
                        `ext_env:${envModalExt.id}`,
                        envDraftText
                      );
                      setLocalSecrets(updated);
                      setEnvModalExt(null);
                      flash(isZh ? "已保存至本机密钥库" : "Saved locally");
                    }}
                    className="as-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium"
                  >
                    {isZh ? "保存" : "Save"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 写入前确认弹窗 */}
          {pendingConfirmExt && (
            <div
              onClick={() => setPendingConfirmExt(null)}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="as-sheet w-full max-w-sm space-y-3 rounded-2xl p-5"
                style={{ boxShadow: "var(--as-shadow-float)" }}
              >
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    className="h-4 w-4"
                    style={{ color: "var(--as-warm)" }}
                  />
                  <h4 className="text-sm font-semibold">
                    {isZh ? "确认执行外部扩展" : "Confirm Extension Action"}
                  </h4>
                </div>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: "var(--as-ink-secondary)" }}
                >
                  {isZh
                    ? `「${pendingConfirmExt.name}」权限为「写入前确认」，确定执行以下命令吗？`
                    : `Allow "${pendingConfirmExt.name}" to run now?`}
                </p>
                <div
                  className="truncate rounded-lg px-2.5 py-1.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: "var(--as-surface-subtle)",
                    color: "var(--as-ink-muted)",
                  }}
                >
                  {pendingConfirmExt.command}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingConfirmExt(null)}
                    className="as-btn-ghost rounded-xl px-3 py-1.5 text-xs"
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = pendingConfirmExt;
                      setPendingConfirmExt(null);
                      void executeExtension(target);
                    }}
                    className="as-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium"
                  >
                    {isZh ? "允许执行" : "Allow"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: 同步与备份 */}
      {activeTab === "sync_data" && (
        <div className="space-y-5">
          <section className="as-card rounded-2xl p-5">
            <h3 className="text-sm font-semibold">{t("syncStrategyTitle")}</h3>
            <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {syncChannels.map(({ id, label, icon: Icon }) => {
                const active = syncCfg.channel === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`sync-channel-${id}`}
                    onClick={() =>
                      store.updateSettings({
                        sync: { ...syncCfg, channel: id },
                      })
                    }
                    style={
                      active
                        ? {
                            borderColor: "var(--as-accent)",
                            backgroundColor: "var(--as-accent-soft)",
                            color: "var(--as-accent)",
                          }
                        : { borderColor: "var(--as-border)" }
                    }
                    className="flex flex-col items-center gap-1.5 rounded-xl border p-3 text-xs font-medium transition"
                  >
                    <Icon className="h-4 w-4" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {syncCfg.channel === "webdav" && (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <input
                  value={syncCfg.endpoint}
                  onChange={(e) =>
                    store.updateSettings({
                      sync: { ...syncCfg, endpoint: e.target.value },
                    })
                  }
                  placeholder="https://dav.jianguoyun.com/dav/all-set"
                  className="as-input rounded-xl px-3 py-2 text-xs"
                />
                <input
                  value={syncCfg.username}
                  onChange={(e) =>
                    store.updateSettings({
                      sync: { ...syncCfg, username: e.target.value },
                    })
                  }
                  placeholder={isZh ? "账号" : "Username"}
                  className="as-input rounded-xl px-3 py-2 text-xs"
                />
                <input
                  type="password"
                  value={webdavPassword}
                  onChange={(e) => {
                    const v = e.target.value;
                    setWebdavPassword(v);
                    void setLocalSecret("webdav_password", v).then(setLocalSecrets);
                  }}
                  placeholder={isZh ? "应用密码（仅存本机）" : "App Password (local only)"}
                  className="as-input rounded-xl px-3 py-2 text-xs"
                />
              </div>
            )}

            {syncCfg.channel === "cloud" && (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  value={syncCfg.endpoint}
                  onChange={(e) =>
                    store.updateSettings({
                      sync: { ...syncCfg, endpoint: e.target.value },
                    })
                  }
                  placeholder="https://your-sync-worker.workers.dev"
                  className="as-input rounded-xl px-3 py-2 text-xs"
                />
                <input
                  type="password"
                  value={cloudToken}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCloudToken(v);
                    void setLocalSecret("cloud_token", v).then(setLocalSecrets);
                  }}
                  placeholder={isZh ? "同步令牌（仅存本机）" : "Sync Token (local only)"}
                  className="as-input rounded-xl px-3 py-2 text-xs"
                />
              </div>
            )}

            {syncCfg.channel === "folder" && (
              <div className="mt-3">
                <input
                  value={syncCfg.folderPath}
                  onChange={(e) =>
                    store.updateSettings({
                      sync: { ...syncCfg, folderPath: e.target.value },
                    })
                  }
                  placeholder={isZh ? "选择或填入本地同步文件夹路径" : "Sync folder path"}
                  className="as-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <span style={{ color: "var(--as-ink-muted)" }}>
                  {t("syncConflictLabel")}
                </span>
                <SelectMenu<SyncConflictPolicy>
                  value={syncCfg.conflictPolicy}
                  onChange={(conflictPolicy) =>
                    store.updateSettings({
                      sync: { ...syncCfg, conflictPolicy },
                    })
                  }
                  options={[
                    { value: "keep_copy", label: t("syncConflictKeepCopy") },
                    { value: "lww", label: t("syncConflictLww") },
                  ]}
                />
              </div>

              <button
                type="button"
                disabled={syncing}
                onClick={async () => {
                  setSyncing(true);
                  try {
                    const keepCopy = syncCfg.conflictPolicy === "keep_copy";
                    let res;
                    if (syncCfg.channel === "webdav") {
                      res = await runWebdavSync({
                        snapshot: workspace,
                        endpoint: syncCfg.endpoint,
                        username: syncCfg.username,
                        password: webdavPassword,
                        keepCopy,
                      });
                    } else if (syncCfg.channel === "folder") {
                      res = await runFolderSync({
                        snapshot: workspace,
                        folderPath: syncCfg.folderPath,
                        keepCopy,
                      });
                    } else if (syncCfg.channel === "cloud") {
                      res = await runCloudSync({
                        snapshot: workspace,
                        endpoint: syncCfg.endpoint,
                        token: cloudToken,
                      });
                    } else {
                      res = { ok: true, message: isZh ? "已保存" : "Saved" };
                    }
                    if (res.merged) {
                      store.replaceWorkspace(res.merged);
                    }
                    if (res.ok) {
                      store.updateSettings({
                        sync: {
                          ...syncCfg,
                          lastSyncedAt: new Date().toLocaleTimeString(),
                        },
                      });
                    }
                    flash(res.message);
                  } finally {
                    setSyncing(false);
                  }
                }}
                className="as-btn-primary flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                <span>
                  {syncCfg.channel === "local"
                    ? t("syncTestBtn")
                    : isZh
                      ? "立即同步"
                      : "Sync Now"}
                </span>
              </button>
            </div>
          </section>

          <section className="as-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">{t("dataUpdateTitle")}</h3>
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={settings.autoCheckUpdate ?? true}
                  onChange={(e) =>
                    store.updateSettings({ autoCheckUpdate: e.target.checked })
                  }
                  className="accent-[var(--as-accent)]"
                />
                <span>{t("autoUpdateLabel")}</span>
              </label>
            </div>

            <input
              ref={jsonFileRef}
              type="file"
              accept=".json"
              onChange={handleImportJson}
              className="hidden"
            />
            <input
              ref={icsFileRef}
              type="file"
              accept=".ics"
              onChange={handleImportIcs}
              className="hidden"
            />
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => icsFileRef.current?.click()}
                  className="as-btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{isZh ? "导入日历 (.ics)" : "Import .ics"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportIcs}
                  className="as-btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                >
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{t("exportIcsBtn")}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="as-btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t("exportJsonBtn")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => jsonFileRef.current?.click()}
                  className="as-btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{t("importJsonBtn")}</span>
                </button>
                <button
                  type="button"
                  data-testid="settings-check-update-btn"
                  disabled={checkingUpdate}
                  onClick={() => void handleCheckUpdateNow()}
                  className="as-btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
                  <span>{isZh ? "检查更新" : "Check Updates"}</span>
                </button>
              </div>

              {confirmReset ? (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="as-btn-ghost rounded-xl px-3 py-1.5 text-xs"
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      store.resetDemoWorkspace();
                      setConfirmReset(false);
                      flash(isZh ? "已恢复" : "Reset done");
                    }}
                    style={{ backgroundColor: "var(--as-warm)", color: "#fff" }}
                    className="rounded-xl px-3 py-1.5 text-xs font-medium"
                  >
                    {isZh ? "确认重置" : "Confirm"}
                  </button>
                </div>
              ) : (
                <MoreMenu
                  testId="settings-data-more"
                  title={isZh ? "更多操作" : "More"}
                  items={[
                    {
                      id: "reset-demo",
                      label: t("resetDemoBtn"),
                      icon: RotateCcw,
                      danger: true,
                      onClick: () => setConfirmReset(true),
                    },
                  ]}
                />
              )}
            </div>

            <div
              className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-[11px]"
              style={{ borderColor: "var(--as-border)", color: "var(--as-ink-muted)" }}
            >
              <span>
                All Set v{appInfo?.version ?? "0.2.0"} · MITNC-1.0 (MIT + NO CLAUDE)
              </span>
              {updateResult?.hasUpdate && (
                <a
                  href={updateResult.releaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold hover:underline"
                  style={{ color: "var(--as-accent)" }}
                >
                  {isZh
                    ? `下载新版本 v${updateResult.latestVersion} ↗`
                    : `Download v${updateResult.latestVersion} ↗`}
                </a>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
