import { useEffect, useRef, useState } from "react";
import {
  Bell,
  Bot,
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
  Volume2,
} from "lucide-react";
import { DEFAULT_REMINDER_SETTINGS } from "@shared/api/seed";
import {
  checkAppUpdate,
  getLocalSecrets,
  isTauriRuntime,
  listExtensionPlugins,
  probeMcpTools,
  requestWebNotificationPermission,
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
import { MoreMenu } from "@shared/components/MoreMenu";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type {
  DiscoveredPlugin,
  ExtensionKind,
  ExtensionPermission,
  Locale,
  McpServerConfig,
  SyncChannel,
  WorkspaceSnapshot,
} from "@shared/types/workspace";
import { createId } from "@shared/utils/date";

interface SettingsViewProps {
  store: WorkspaceStore;
  onTriggerTestReminder?: () => void;
}

type SettingsTab = "appearance" | "reminders" | "ai_mcp" | "sync_data";

export function SettingsView({ store, onTriggerTestReminder }: SettingsViewProps) {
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
  const [envDraftMap, setEnvDraftMap] = useState<Record<string, string>>({});
  const [envExtraText, setEnvExtraText] = useState("");
  const [localSecrets, setLocalSecrets] = useState<Record<string, string>>({});
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<AppUpdateInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [webdavPassword, setWebdavPassword] = useState("");
  const [cloudToken, setCloudToken] = useState("");
  const [syncing, setSyncing] = useState(false);
  const jsonFileRef = useRef<HTMLInputElement | null>(null);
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
    conflictPolicy: "lww" as const,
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
          ? "已添加（涉及写入，默认关闭，确认后再开启）"
          : "Added (disabled by default for write safety)"
        : isZh
          ? "已添加到已连接工具"
          : "Added to connected tools"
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
              m.id === srv.id
                ? {
                    ...m,
                    toolsCount: res.tools.length,
                    toolsPreview: res.tools.slice(0, 6).map((tl) => tl.name),
                    lastSyncedAt: new Date().toLocaleTimeString(),
                  }
                : m
            ),
          });
        }
        flash(res.message);
      }
    } finally {
      setRunningExtId(null);
    }
  };

  const openEnvModalFor = (srv: McpServerConfig) => {
    const parsed = parseEnvMap(localSecrets[`ext_env:${srv.id}`] ?? "");
    const tpl = findTemplateForServer(srv);
    const knownKeys = new Set((tpl?.envFields ?? []).map((f) => f.key));
    const structured: Record<string, string> = {};
    for (const f of tpl?.envFields ?? []) {
      structured[f.key] = parsed[f.key] ?? f.defaultValue ?? "";
    }
    const extraLines = Object.entries(parsed)
      .filter(([k]) => !knownKeys.has(k))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    setEnvDraftMap(structured);
    setEnvExtraText(extraLines);
    setEnvModalExt(srv);
  };

  const getMissingRequiredKeys = (srv: McpServerConfig): string[] => {
    const tpl = findTemplateForServer(srv);
    if (!tpl) return [];
    const saved = parseEnvMap(localSecrets[`ext_env:${srv.id}`] ?? "");
    return tpl.envFields
      .filter((f) => f.required && !(saved[f.key] ?? "").trim())
      .map((f) => f.key);
  };

  const handleRunExtensionClick = (srv: McpServerConfig) => {
    const missing = getMissingRequiredKeys(srv);
    if (missing.length > 0) {
      openEnvModalFor(srv);
      flash(
        isZh
          ? `请先填写必填密钥：${missing.join("、")}`
          : `Fill required keys first: ${missing.join(", ")}`
      );
      return;
    }
    if (!srv.enabled) {
      store.updateSettings({
        mcpServers: settings.mcpServers.map((m) =>
          m.id === srv.id ? { ...m, enabled: true } : m
        ),
      });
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
                ? `已导入 ${added.length} 个外部工具（默认关闭，核对后再开启）`
                : `Imported ${added.length} tools (disabled by default)`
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

  interface EnvFieldSpec {
    key: string;
    label: string;
    placeholder: string;
    required?: boolean;
    secret?: boolean;
    defaultValue?: string;
  }

  const extensionTemplates: {
    id: ExtensionTemplateId;
    label: string;
    name: string;
    kind: ExtensionKind;
    command: string;
    description: string;
    permission: ExtensionPermission;
    defaultEnabled: boolean;
    instantReady?: boolean;
    envFields: EnvFieldSpec[];
  }[] = [
    {
      id: "filesystem",
      label: isZh ? "本地文件夹" : "Local Folder",
      name: isZh ? "本地文件夹 (MCP)" : "Local Folder (MCP)",
      kind: "mcp",
      command: "npx -y @modelcontextprotocol/server-filesystem .",
      description: isZh
        ? "免密钥即刻可用：连接官方 Filesystem MCP 读写本地文档目录"
        : "Zero-config official Filesystem MCP for local files",
      permission: "readonly",
      defaultEnabled: true,
      instantReady: true,
      envFields: [],
    },
    {
      id: "custom",
      label: isZh ? "本地 CLI 示例" : "Local CLI",
      name: isZh ? "本地 CLI 示例" : "Local CLI Sample",
      kind: "cli_skill",
      command:
        "node -e \"console.log(JSON.stringify({tasks:[{id:'demo-1',title:'来自本地 CLI 的同步任务',priority:'medium',external:{provider:'custom-cli',externalId:'CLI-1',label:'CLI-1'}}]}))\"",
      description: isZh
        ? "免密钥即刻可用：运行任意命令输出标准 JSON 自动导入任务/日程/笔记"
        : "Zero-config local CLI returning {tasks, events, notes} JSON",
      permission: "readonly",
      defaultEnabled: true,
      instantReady: true,
      envFields: [],
    },
    {
      id: "jira",
      label: "Jira",
      name: "Jira (MCP)",
      kind: "mcp",
      command: "npx -y @aashari/mcp-server-atlassian-jira",
      description: isZh
        ? "使用已验证的 @aashari/mcp-server-atlassian-jira 拉取个人 Jira Issue"
        : "Verified Jira Cloud MCP (@aashari/mcp-server-atlassian-jira)",
      permission: "ask_write",
      defaultEnabled: false,
      envFields: [
        {
          key: "ATLASSIAN_SITE_NAME",
          label: isZh ? "Jira 站点子域名" : "Jira Site Name",
          placeholder: "mycompany（来自 mycompany.atlassian.net）",
          required: true,
        },
        {
          key: "ATLASSIAN_USER_EMAIL",
          label: isZh ? "Atlassian 账号邮箱" : "Atlassian Email",
          placeholder: "you@company.com",
          required: true,
        },
        {
          key: "ATLASSIAN_API_TOKEN",
          label: "Atlassian API Token",
          placeholder: "ATATT3x...",
          required: true,
          secret: true,
        },
      ],
    },
    {
      id: "feishu",
      label: isZh ? "飞书" : "Feishu",
      name: isZh ? "飞书 (MCP)" : "Feishu (MCP)",
      kind: "mcp",
      command:
        "npx -y @larksuiteoapi/lark-mcp mcp -a ${FEISHU_APP_ID} -s ${FEISHU_APP_SECRET}",
      description: isZh
        ? "飞书官方 OpenAPI MCP，同步今日会议日程与待办任务"
        : "Official Feishu/Lark OpenAPI MCP",
      permission: "readonly",
      defaultEnabled: false,
      envFields: [
        {
          key: "FEISHU_APP_ID",
          label: "Feishu App ID",
          placeholder: "cli_a1b2c3...",
          required: true,
        },
        {
          key: "FEISHU_APP_SECRET",
          label: "Feishu App Secret",
          placeholder: "应用凭证 App Secret",
          required: true,
          secret: true,
        },
      ],
    },
    {
      id: "github",
      label: "GitHub",
      name: "GitHub (MCP)",
      kind: "mcp",
      command: "npx -y @modelcontextprotocol/server-github",
      description: isZh
        ? "官方 GitHub MCP，拉取指派的 Issue 与待审 PR"
        : "Official GitHub MCP for Issues and PR reviews",
      permission: "ask_write",
      defaultEnabled: false,
      envFields: [
        {
          key: "GITHUB_PERSONAL_ACCESS_TOKEN",
          label: "GitHub Personal Access Token",
          placeholder: "ghp_... / github_pat_...",
          required: true,
          secret: true,
        },
      ],
    },
    {
      id: "gitlab",
      label: "GitLab",
      name: "GitLab (MCP)",
      kind: "mcp",
      command: "npx -y @modelcontextprotocol/server-gitlab",
      description: isZh
        ? "官方 GitLab MCP，支持官方与公司自建实例"
        : "Official GitLab MCP for Issues & MRs",
      permission: "ask_write",
      defaultEnabled: false,
      envFields: [
        {
          key: "GITLAB_PERSONAL_ACCESS_TOKEN",
          label: "GitLab Access Token",
          placeholder: "glpat-...",
          required: true,
          secret: true,
        },
        {
          key: "GITLAB_API_URL",
          label: isZh ? "GitLab API 地址（自建必填）" : "GitLab API URL",
          placeholder: "https://gitlab.com/api/v4",
          defaultValue: "https://gitlab.com/api/v4",
        },
      ],
    },
    {
      id: "linear",
      label: "Linear",
      name: "Linear (HTTP MCP)",
      kind: "mcp",
      command: "https://mcp.linear.app/mcp",
      description: isZh
        ? "直连官方 Streamable HTTP MCP，无需本地 npx"
        : "Official Linear Streamable HTTP MCP endpoint",
      permission: "ask_write",
      defaultEnabled: false,
      envFields: [
        {
          key: "LINEAR_API_KEY",
          label: "Linear Personal API Key",
          placeholder: "lin_api_...",
          required: true,
          secret: true,
        },
      ],
    },
    {
      id: "notion",
      label: "Notion",
      name: "Notion (MCP)",
      kind: "mcp",
      command: "npx -y @notionhq/notion-mcp-server",
      description: isZh
        ? "官方 Notion MCP v2，检索知识库与数据库待办"
        : "Official Notion MCP server v2",
      permission: "readonly",
      defaultEnabled: false,
      envFields: [
        {
          key: "NOTION_TOKEN",
          label: "Notion Integration Token",
          placeholder: "ntn_... 或 secret_...",
          required: true,
          secret: true,
        },
      ],
    },
    {
      id: "dingtalk",
      label: isZh ? "钉钉" : "DingTalk",
      name: isZh ? "钉钉 (MCP)" : "DingTalk (MCP)",
      kind: "mcp",
      command: "npx -y dingtalk-mcp",
      description: isZh
        ? "钉钉官方 MCP，同步会议日程、通讯录与任务"
        : "Official DingTalk MCP server",
      permission: "readonly",
      defaultEnabled: false,
      envFields: [
        {
          key: "DINGTALK_Client_ID",
          label: "DingTalk Client ID (AppKey)",
          placeholder: "ding...",
          required: true,
        },
        {
          key: "DINGTALK_Client_Secret",
          label: "DingTalk Client Secret (AppSecret)",
          placeholder: "应用 AppSecret",
          required: true,
          secret: true,
        },
        {
          key: "ACTIVE_PROFILES",
          label: isZh ? "启用模块（逗号分隔）" : "Active Profiles",
          placeholder: "dingtalk-calendar,dingtalk-tasks",
          defaultValue: "dingtalk-calendar,dingtalk-tasks",
        },
      ],
    },
    {
      id: "slack",
      label: "Slack",
      name: "Slack (MCP)",
      kind: "mcp",
      command: "npx -y @modelcontextprotocol/server-slack",
      description: isZh
        ? "官方 Slack MCP，将收藏与重要消息同步为待办"
        : "Official Slack MCP server",
      permission: "readonly",
      defaultEnabled: false,
      envFields: [
        {
          key: "SLACK_BOT_TOKEN",
          label: "Slack Bot Token",
          placeholder: "xoxb-...",
          required: true,
          secret: true,
        },
        {
          key: "SLACK_TEAM_ID",
          label: "Slack Workspace Team ID",
          placeholder: "T01234567",
          required: true,
        },
      ],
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
      envFields: [
        {
          key: "GOOGLE_OAUTH_CREDENTIALS",
          label: isZh ? "OAuth 凭证文件本地路径" : "OAuth Credentials JSON Path",
          placeholder: "C:\\path\\to\\gcp-oauth.keys.json",
          required: true,
        },
      ],
    },
  ];

  const findTemplateForServer = (srv: McpServerConfig) => {
    const cmd = srv.command.toLowerCase();
    const nm = srv.name.toLowerCase();
    return extensionTemplates.find(
      (t) =>
        t.name.toLowerCase() === nm ||
        (cmd && t.command.toLowerCase() === cmd) ||
        (t.id === "jira" && (nm.includes("jira") || cmd.includes("atlassian"))) ||
        (t.id === "feishu" && (nm.includes("飞书") || nm.includes("feishu") || cmd.includes("lark-mcp"))) ||
        (t.id === "github" && (nm.includes("github") || cmd.includes("server-github"))) ||
        (t.id === "gitlab" && (nm.includes("gitlab") || cmd.includes("server-gitlab"))) ||
        (t.id === "linear" && (nm.includes("linear") || cmd.includes("linear.app"))) ||
        (t.id === "notion" && (nm.includes("notion") || cmd.includes("notion-mcp"))) ||
        (t.id === "dingtalk" && (nm.includes("钉钉") || nm.includes("dingtalk"))) ||
        (t.id === "slack" && (nm.includes("slack") || cmd.includes("server-slack"))) ||
        (t.id === "gcal" && (nm.includes("google") || cmd.includes("google-calendar-mcp"))) ||
        (t.id === "filesystem" && cmd.includes("server-filesystem"))
    );
  };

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
            ? `「${meta.name}」已在已连接工具中`
            : `${meta.name} is already connected`
          : isZh
            ? `已添加「${meta.name}」到已连接工具（${meta.defaultEnabled ? "已启用" : "默认关闭，确认后再开启"}）`
            : `Added ${meta.name} (${meta.defaultEnabled ? "enabled" : "disabled by default"})`
      );
    }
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
    flash(isZh ? "已导出备份文件（不含私密密钥）" : "Backup exported (keys stripped)");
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
    { id: "reminders", label: isZh ? "提醒" : "Reminders", icon: Bell },
    { id: "ai_mcp", label: t("tabAiMcp"), icon: Bot },
    { id: "sync_data", label: t("tabSyncData"), icon: FolderSync },
  ];

  const remCfg = {
    ...DEFAULT_REMINDER_SETTINGS,
    ...(settings.reminders ?? {}),
  };

  const updateReminders = (patch: Partial<typeof remCfg>) => {
    store.updateSettings({
      reminders: { ...remCfg, ...patch },
    });
  };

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
    <div className="space-y-5">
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
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">
                {isZh ? "主题色" : "Color Theme"}
              </h3>
              <span
                className="text-[11px]"
                style={{ color: "var(--as-ink-muted)" }}
              >
                {isZh
                  ? "5 套精选质感配色，浅色与深色皆可独立搭配"
                  : "5 curated palettes crafted for both light & dark modes"}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {COLOR_PALETTES.map((pal) => {
                const isHero = pal.id === "crimson";
                const active = (settings.palette ?? "crimson") === pal.id;
                const swatches =
                  settings.theme === "dark" ? pal.swatchesDark : pal.swatchesLight;
                const subtitle = isZh ? pal.taglineZh : pal.taglineEn;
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
                            boxShadow: "0 0 0 1px var(--as-accent-border)",
                          }
                        : {
                            borderColor: "var(--as-border)",
                            backgroundColor: "var(--as-surface)",
                          }
                    }
                    className={`group relative flex flex-col justify-between gap-3 rounded-2xl border p-3.5 text-left transition duration-150 hover:border-[var(--as-border-strong)] ${
                      isHero ? "sm:col-span-2" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold tracking-tight">
                            {isZh ? pal.nameZh : pal.nameEn}
                          </span>
                          {isHero && (
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: "var(--as-accent-soft)",
                                color: "var(--as-accent)",
                              }}
                            >
                              {isZh ? "推荐默认" : "Default"}
                            </span>
                          )}
                          {active && (
                            <span
                              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                              style={{
                                backgroundColor: "var(--as-accent)",
                                color: "var(--as-accent-fg)",
                              }}
                            >
                              <Check className="h-2.5 w-2.5 stroke-[2.75]" />
                            </span>
                          )}
                        </div>
                        <p
                          className="mt-1 line-clamp-1 text-[11px] leading-relaxed"
                          style={{ color: "var(--as-ink-muted)" }}
                        >
                          {subtitle}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center -space-x-1">
                        {swatches.map((hex, i) => (
                          <span
                            key={i}
                            className="h-4 w-4 rounded-full border border-black/15 shadow-xs transition-transform group-hover:scale-105"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                      <span
                        className="h-1.5 w-10 rounded-full opacity-80"
                        style={{
                          background: `linear-gradient(90deg, ${swatches[1]} 0%, ${swatches[2]} 100%)`,
                        }}
                      />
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

      {/* Tab 2: 提醒与通知 */}
      {activeTab === "reminders" && (
        <div className="space-y-5">
          <section className="as-card space-y-5 rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
                <div>
                  <h3 className="text-sm font-semibold">
                    {isZh ? "日程、任务与习惯提醒" : "Smart Reminders"}
                  </h3>
                  <p className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>
                    {isZh
                      ? "应用内提醒卡片与系统桌面通知双通道触达，安静但不漏事"
                      : "Dual-channel in-app cards and native desktop notifications"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {onTriggerTestReminder && (
                  <button
                    type="button"
                    data-testid="settings-test-reminder-btn"
                    onClick={onTriggerTestReminder}
                    className="as-btn-ghost inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                  >
                    <Play className="h-3 w-3" />
                    <span>{isZh ? "发送测试提醒" : "Send Test"}</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="settings-reminders-master-toggle"
                  onClick={() => updateReminders({ enabled: !remCfg.enabled })}
                  style={
                    remCfg.enabled
                      ? {
                          backgroundColor: "var(--as-accent)",
                          color: "var(--as-accent-fg)",
                        }
                      : {
                          backgroundColor: "var(--as-surface-subtle)",
                          color: "var(--as-ink-muted)",
                        }
                  }
                  className="rounded-xl px-3.5 py-1.5 text-xs font-semibold transition"
                >
                  {remCfg.enabled
                    ? isZh
                      ? "已开启"
                      : "Enabled"
                    : isZh
                      ? "已关闭"
                      : "Paused"}
                </button>
              </div>
            </div>

            <div
              className={`space-y-4 border-t pt-4 transition ${
                remCfg.enabled ? "opacity-100" : "pointer-events-none opacity-45"
              }`}
              style={{ borderColor: "var(--as-hairline)" }}
            >
              {/* 默认日程提前量 */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium">
                    {isZh ? "日程默认提前提醒" : "Default event alert"}
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>
                    {isZh
                      ? "单个日程也可在新建或编辑时单独调整"
                      : "Can also be customized per event"}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { v: 0, label: isZh ? "准时" : "At time" },
                      { v: 5, label: isZh ? "提前 5 分" : "5m before" },
                      { v: 10, label: isZh ? "提前 10 分" : "10m before" },
                      { v: 30, label: isZh ? "提前 30 分" : "30m before" },
                    ] as const
                  ).map((opt) => {
                    const active = remCfg.eventMinutesBefore === opt.v;
                    return (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() =>
                          updateReminders({ eventMinutesBefore: opt.v })
                        }
                        style={
                          active
                            ? {
                                backgroundColor: "var(--as-accent-soft)",
                                borderColor: "var(--as-accent-border)",
                                color: "var(--as-accent)",
                              }
                            : {
                                backgroundColor: "var(--as-surface-subtle)",
                                borderColor: "transparent",
                                color: "var(--as-ink-secondary)",
                              }
                        }
                        className="rounded-full border px-3 py-1 text-xs font-medium transition"
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 排期任务到点提醒 */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium">
                    {isZh ? "排期任务到点提醒" : "Scheduled task alerts"}
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>
                    {isZh
                      ? "设置了开始时间的未完成待办到点温和提示"
                      : "Alert when a scheduled task time arrives"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateReminders({ taskTimeReminders: !remCfg.taskTimeReminders })
                  }
                  style={
                    remCfg.taskTimeReminders
                      ? {
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent)",
                        }
                      : {
                          backgroundColor: "var(--as-surface-subtle)",
                          color: "var(--as-ink-muted)",
                        }
                  }
                  className="rounded-xl px-3 py-1 text-xs font-semibold"
                >
                  {remCfg.taskTimeReminders ? "ON" : "OFF"}
                </button>
              </div>

              {/* 习惯每日轻提醒 */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium">
                    {isZh ? "习惯每日轻提醒" : "Daily habit nudge"}
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>
                    {isZh
                      ? "当天已全部打卡时自动静音，不打扰"
                      : "Stays silent if all habits are already checked in"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {remCfg.habitReminderTime && (
                    <input
                      type="time"
                      value={remCfg.habitReminderTime}
                      onChange={(e) =>
                        updateReminders({ habitReminderTime: e.target.value })
                      }
                      className="as-input tabular-nums rounded-xl px-2.5 py-1 text-xs"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      updateReminders({
                        habitReminderTime: remCfg.habitReminderTime ? "" : "21:00",
                      })
                    }
                    style={
                      remCfg.habitReminderTime
                        ? {
                            backgroundColor: "var(--as-accent-soft)",
                            color: "var(--as-accent)",
                          }
                        : {
                            backgroundColor: "var(--as-surface-subtle)",
                            color: "var(--as-ink-muted)",
                          }
                    }
                    className="rounded-xl px-3 py-1 text-xs font-semibold"
                  >
                    {remCfg.habitReminderTime ? "ON" : "OFF"}
                  </button>
                </div>
              </div>

              {/* 声音 + 系统桌面通知 */}
              <div
                className="grid grid-cols-1 gap-3 border-t pt-4 sm:grid-cols-2"
                style={{ borderColor: "var(--as-hairline)" }}
              >
                <div
                  className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5"
                  style={{ borderColor: "var(--as-hairline)" }}
                >
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <Volume2 className="h-3.5 w-3.5" style={{ color: "var(--as-accent)" }} />
                    <span>{isZh ? "轻柔提示音" : "Gentle Chime"}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateReminders({ sound: !remCfg.sound })}
                    style={
                      remCfg.sound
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
                    {remCfg.sound ? "ON" : "OFF"}
                  </button>
                </div>

                <div
                  className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5"
                  style={{ borderColor: "var(--as-hairline)" }}
                >
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <Bell className="h-3.5 w-3.5" style={{ color: "var(--as-accent)" }} />
                    <span>{isZh ? "系统桌面通知" : "Native OS Notification"}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {!isTauriRuntime() &&
                      typeof Notification !== "undefined" &&
                      Notification.permission === "default" && (
                        <button
                          type="button"
                          onClick={async () => {
                            const perm = await requestWebNotificationPermission();
                            flash(
                              perm === "granted"
                                ? isZh
                                  ? "已授权浏览器系统通知"
                                  : "Browser notifications granted"
                                : isZh
                                  ? "未授予浏览器通知权限"
                                  : "Permission not granted"
                            );
                          }}
                          className="as-btn-ghost rounded-lg px-2 py-1 text-[11px]"
                        >
                          {isZh ? "授权" : "Allow"}
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() =>
                        updateReminders({
                          nativeNotification: !remCfg.nativeNotification,
                        })
                      }
                      style={
                        remCfg.nativeNotification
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
                      {remCfg.nativeNotification ? "ON" : "OFF"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Tab 3: AI 与工具 */}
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
                  {isZh ? "外部工具连接" : "Connected Tools"}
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
                  <span>{isZh ? "连接工具" : "Add Tool"}</span>
                </button>
                <MoreMenu
                  testId="ext-more-menu"
                  title={isZh ? "更多操作" : "More"}
                  items={[
                    {
                      id: "import-skill",
                      label: isZh ? "导入工具配置 (.md / .json)" : "Import SKILL / JSON",
                      icon: Upload,
                      onClick: () => skillImportRef.current?.click(),
                    },
                    {
                      id: "rescan-plugins",
                      label: isZh ? "刷新本地工具目录" : "Rescan plugins/",
                      icon: RefreshCw,
                      onClick: () => void refreshDiskPlugins(),
                    },
                  ]}
                />
              </div>
            </div>

            {/* 已连接工具列表 */}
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
                    ? "还没有连接外部工具，所有数据仅保存在本地，需要时再按需添加即可"
                    : "No external tools connected yet. Everything stays local until you add one."}
                </div>
              ) : (
                settings.mcpServers.map((srv) => {
                  const isCli = (srv.kind ?? "mcp") === "cli_skill";
                  const perm = srv.permission ?? "readonly";
                  const missingKeys = getMissingRequiredKeys(srv);
                  return (
                    <div
                      key={srv.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3 py-2.5"
                      style={{ borderColor: "var(--as-hairline)" }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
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
                          {missingKeys.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => openEnvModalFor(srv)}
                              className="rounded-full px-2 py-0.5 text-[10px] font-medium transition hover:opacity-85"
                              style={{
                                backgroundColor: "var(--as-ochre-soft)",
                                color: "var(--as-ochre)",
                              }}
                            >
                              {isZh ? "需先填密钥" : "Keys needed"}
                            </button>
                          ) : typeof srv.toolsCount === "number" ? (
                            <span
                              className="tabular-nums rounded-full px-2 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: "var(--as-sage-soft)",
                                color: "var(--as-sage)",
                              }}
                            >
                              {isZh ? `已连通 · ${srv.toolsCount} 工具` : `${srv.toolsCount} tools`}
                            </span>
                          ) : null}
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
                          title={srv.command || undefined}
                          className="mt-0.5 max-w-full truncate font-mono text-[11px]"
                          style={{ color: "var(--as-ink-muted)" }}
                        >
                          {srv.command || (isZh ? "未填命令" : "No command")}
                        </div>
                        {srv.toolsPreview && srv.toolsPreview.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {srv.toolsPreview.map((toolName) => (
                              <span
                                key={toolName}
                                className="rounded-md px-1.5 py-0.5 font-mono text-[10px]"
                                style={{
                                  backgroundColor: "var(--as-surface-subtle)",
                                  color: "var(--as-ink-secondary)",
                                }}
                              >
                                {toolName}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <div
                          role="group"
                          aria-label={isZh ? "权限" : "Permission"}
                          className="inline-flex items-center rounded-lg border p-0.5"
                          style={{
                            borderColor: "var(--as-hairline)",
                            backgroundColor: "var(--as-surface-subtle)",
                          }}
                        >
                          {(
                            [
                              {
                                value: "readonly" as ExtensionPermission,
                                label: isZh ? "仅只读" : "Read-only",
                                dot: "var(--as-sage)",
                              },
                              {
                                value: "ask_write" as ExtensionPermission,
                                label: isZh ? "写入前确认" : "Ask on write",
                                dot: "var(--as-warm)",
                              },
                            ] as const
                          ).map((opt) => {
                            const active = perm === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() =>
                                  store.updateSettings({
                                    mcpServers: settings.mcpServers.map((m) =>
                                      m.id === srv.id
                                        ? { ...m, permission: opt.value }
                                        : m
                                    ),
                                  })
                                }
                                style={
                                  active
                                    ? {
                                        backgroundColor: "var(--as-surface)",
                                        color: "var(--as-ink)",
                                        boxShadow: "0 1px 2px rgba(0, 0, 0, 0.08)",
                                      }
                                    : { color: "var(--as-ink-muted)" }
                                }
                                className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition"
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: opt.dot }}
                                />
                                <span>{opt.label}</span>
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() => openEnvModalFor(srv)}
                          title={
                            isZh
                              ? "设置连接密钥（仅存在这台设备）"
                              : "Local connection secrets"
                          }
                          className="as-btn-ghost flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                        >
                          <KeyRound className="h-3 w-3" />
                          <span>{isZh ? "密钥" : "Env"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={runningExtId === srv.id}
                          onClick={() => handleRunExtensionClick(srv)}
                          title={
                            isCli
                              ? isZh
                                ? "运行同步"
                                : "Run sync"
                              : isZh
                                ? "测试连接并查看可用工具"
                                : "Test connection"
                          }
                          className="as-btn-ghost flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-45"
                        >
                          <Play className="h-3 w-3" />
                          <span>
                            {isCli
                              ? isZh
                                ? "同步"
                                : "Sync"
                              : isZh
                                ? "测试连接"
                                : "Test"}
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

            {/* 按需展开：自定义工具表单 + 常用模板库 + 本地工具目录 */}
            {showAddExt && (
              <div
                className="mt-4 space-y-4 rounded-xl border p-4"
                style={{
                  borderColor: "var(--as-hairline)",
                  backgroundColor: "var(--as-surface-subtle)",
                }}
              >
                <div className="space-y-2.5">
                  <div
                    className="text-[11px] font-semibold"
                    style={{ color: "var(--as-ink-secondary)" }}
                  >
                    {isZh ? "自定义连接（MCP 或 CLI Skill）" : "Add Custom Tool"}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label={isZh ? "协议类型" : "Protocol"}
                      className="inline-flex items-center rounded-xl border p-0.5"
                      style={{
                        borderColor: "var(--as-border)",
                        backgroundColor: "var(--as-surface)",
                      }}
                    >
                      {(
                        [
                          { value: "mcp" as ExtensionKind, label: "MCP" },
                          { value: "cli_skill" as ExtensionKind, label: "CLI Skill" },
                        ] as const
                      ).map((opt) => {
                        const active = extKind === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setExtKind(opt.value)}
                            style={
                              active
                                ? {
                                    backgroundColor: "var(--as-accent)",
                                    color: "var(--as-accent-fg)",
                                  }
                                : { color: "var(--as-ink-secondary)" }
                            }
                            className="rounded-lg px-2.5 py-1 text-xs font-medium transition"
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <input
                      data-testid="ext-name-input"
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder={isZh ? "名称（如 jira / feishu）" : "Name (e.g. jira)"}
                      className="as-input w-44 rounded-xl px-3 py-1.5 text-xs"
                    />

                    <div
                      role="group"
                      aria-label={isZh ? "权限" : "Permission"}
                      className="inline-flex items-center rounded-xl border p-0.5"
                      style={{
                        borderColor: "var(--as-border)",
                        backgroundColor: "var(--as-surface)",
                      }}
                    >
                      {(
                        [
                          {
                            value: "readonly" as ExtensionPermission,
                            label: isZh ? "仅只读" : "Read-only",
                            dot: "var(--as-sage)",
                          },
                          {
                            value: "ask_write" as ExtensionPermission,
                            label: isZh ? "写入前确认" : "Ask on write",
                            dot: "var(--as-warm)",
                          },
                        ] as const
                      ).map((opt) => {
                        const active = extPerm === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setExtPerm(opt.value)}
                            style={
                              active
                                ? {
                                    backgroundColor: "var(--as-accent-soft)",
                                    color: "var(--as-accent)",
                                  }
                                : { color: "var(--as-ink-secondary)" }
                            }
                            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition"
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: opt.dot }}
                            />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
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
                  <div
                    className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold"
                    style={{ color: "var(--as-ink-secondary)" }}
                  >
                    <FolderOpen
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--as-ink-muted)" }}
                    />
                    <span>
                      {isZh ? "常用工具模板（点击快速添加）" : "Popular Tool Templates"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {extensionTemplates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        data-testid={`ext-tpl-${tpl.id}`}
                        onClick={() => void handleScaffoldTemplate(tpl.id)}
                        style={
                          tpl.instantReady
                            ? {
                                borderColor: "var(--as-accent-border)",
                                backgroundColor: "var(--as-accent-soft)",
                                color: "var(--as-accent)",
                              }
                            : undefined
                        }
                        className="as-btn-ghost rounded-lg px-2.5 py-1 text-[11px]"
                      >
                        + {tpl.label}
                        {tpl.instantReady ? (isZh ? " · 免密钥" : " · Ready") : ""}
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
                                flash(isZh ? "已在已连接工具中" : "Already connected");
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
                                    command: pl.cliCommand || pl.mcpCommand || "",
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

          {/* 工具连接密钥本机配置弹窗（按工具结构化表单） */}
          {envModalExt && (() => {
            const tpl = findTemplateForServer(envModalExt);
            const fields = tpl?.envFields ?? [];
            return (
              <div
                onClick={() => setEnvModalExt(null)}
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="as-sheet w-full max-w-md space-y-3.5 rounded-2xl p-5"
                  style={{ boxShadow: "var(--as-shadow-float)" }}
                >
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
                    <h4 className="text-sm font-semibold">
                      {envModalExt.name} · {isZh ? "连接密钥与配置" : "Connection Secrets"}
                    </h4>
                  </div>

                  {fields.length > 0 && (
                    <div className="space-y-2.5">
                      {fields.map((f) => (
                        <label key={f.key} className="block space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">
                              {f.label}
                              {f.required && (
                                <span
                                  className="ml-1"
                                  style={{ color: "var(--as-accent)" }}
                                >
                                  *
                                </span>
                              )}
                            </span>
                            <span
                              className="font-mono text-[10px]"
                              style={{ color: "var(--as-ink-muted)" }}
                            >
                              {f.key}
                            </span>
                          </div>
                          <input
                            type={f.secret ? "password" : "text"}
                            value={envDraftMap[f.key] ?? ""}
                            onChange={(e) =>
                              setEnvDraftMap((prev) => ({
                                ...prev,
                                [f.key]: e.target.value,
                              }))
                            }
                            placeholder={f.placeholder}
                            className="as-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                          />
                        </label>
                      ))}
                    </div>
                  )}

                  <label className="block space-y-1 text-xs">
                    <span
                      className="text-[11px]"
                      style={{ color: "var(--as-ink-muted)" }}
                    >
                      {fields.length > 0
                        ? isZh
                          ? "其他环境变量（可选，每行 KEY=VALUE）"
                          : "Extra env vars (optional, KEY=VALUE)"
                        : isZh
                          ? "环境变量（每行 KEY=VALUE）"
                          : "Environment variables (KEY=VALUE)"}
                    </span>
                    <textarea
                      rows={fields.length > 0 ? 2 : 5}
                      value={envExtraText}
                      onChange={(e) => setEnvExtraText(e.target.value)}
                      placeholder={"API_KEY=xxx\nBASE_URL=https://..."}
                      className="as-input w-full resize-none rounded-xl p-2.5 font-mono text-xs"
                    />
                  </label>

                  <div
                    className="text-[11px]"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    {isZh
                      ? "仅存在这台设备，绝不会同步或随备份导出。保存后将自动启用该工具。"
                      : "Stored on this device only. Never synced or exported."}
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
                      data-testid="ext-env-save-btn"
                      onClick={async () => {
                        const lines: string[] = [];
                        for (const f of fields) {
                          const v = (envDraftMap[f.key] ?? "").trim();
                          if (v) lines.push(`${f.key}=${v}`);
                        }
                        if (envExtraText.trim()) {
                          lines.push(envExtraText.trim());
                        }
                        const updated = await setLocalSecret(
                          `ext_env:${envModalExt.id}`,
                          lines.join("\n")
                        );
                        setLocalSecrets(updated);
                        if (!envModalExt.enabled) {
                          store.updateSettings({
                            mcpServers: settings.mcpServers.map((m) =>
                              m.id === envModalExt.id ? { ...m, enabled: true } : m
                            ),
                          });
                        }
                        setEnvModalExt(null);
                        flash(isZh ? "已保存并启用该工具" : "Saved and enabled");
                      }}
                      className="as-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium"
                    >
                      {isZh ? "保存" : "Save"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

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
                    {isZh ? "确认运行外部工具" : "Confirm Tool Action"}
                  </h4>
                </div>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: "var(--as-ink-secondary)" }}
                >
                  {isZh
                    ? `「${pendingConfirmExt.name}」权限为「写入前确认」，确定运行吗？`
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
                    {isZh ? "允许运行" : "Allow"}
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
                  placeholder={
                    isZh ? "应用密码（仅存在这台设备）" : "App Password (this device only)"
                  }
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
                  placeholder={
                    isZh ? "同步令牌（仅存在这台设备）" : "Sync Token (this device only)"
                  }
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
              <div
                className="flex items-center gap-1.5 text-xs"
                style={{ color: "var(--as-ink-muted)" }}
              >
                <ShieldCheck
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: "var(--as-sage)" }}
                />
                <span>
                  {isZh
                    ? "多端改动将按最新时间自动合并，无需手动处理"
                    : "Changes across devices merge automatically by latest edit."}
                </span>
              </div>

              <button
                type="button"
                disabled={syncing}
                onClick={async () => {
                  setSyncing(true);
                  try {
                    let res;
                    if (syncCfg.channel === "webdav") {
                      res = await runWebdavSync({
                        snapshot: workspace,
                        endpoint: syncCfg.endpoint,
                        username: syncCfg.username,
                        password: webdavPassword,
                        keepCopy: false,
                      });
                    } else if (syncCfg.channel === "folder") {
                      res = await runFolderSync({
                        snapshot: workspace,
                        folderPath: syncCfg.folderPath,
                        keepCopy: false,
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
                          conflictPolicy: "lww",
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
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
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
