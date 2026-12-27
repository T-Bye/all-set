import { type ComponentType, useEffect, useRef, useState } from "react";
import {
  ArrowCircleUp, ArrowCounterClockwise, ArrowsClockwise, ArrowSquareOut, Bell, BookmarkSimple, Check, Cloud, Copy, DownloadSimple, FolderOpen,
  Globe, HardDrive, HardDrives, Key, Leaf, Moon, Notebook, Palette, Play, Plus, ShieldCheck, SpeakerHigh, Sun,
  Terminal, Translate, Trash, UploadSimple,
} from "@phosphor-icons/react";
import { DEFAULT_REMINDER_SETTINGS } from "@shared/api/seed";
import {
  checkAppUpdate, copyTextNative, downloadAndInstallUpdate, getAutostartEnabled, getLocalMcpServerConfig, getLocalSecrets, isTauriRuntime, listExtensionPlugins, openExternalUrl, openLocalPath, parseEnvMap,
  pickSyncFolder, probeMcpTools, requestWebNotificationPermission, runCliSkillSync, runCloudSync,
  runFolderSync, runWebdavSync, scaffoldExtensionPlugin, setAutostartEnabled, setCloseToTray, setLocalSecret,
  type AppUpdateInfo, type ExtensionTemplateId, type LocalMcpServerInfo, type UpdateDownloadProgress,
} from "@shared/api/tauriBridge";
import { MoreMenu } from "@shared/components/MoreMenu";
import { AiSpriteIcon, ModalShell, pillStyle, SegmentGroup } from "@shared/components/UiPrimitives";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { DiscoveredPlugin, ExtensionKind, ExtensionPermission, Locale, McpServerConfig, SyncChannel, WorkspaceSnapshot } from "@shared/types/workspace";
import { createId } from "@shared/utils/date";

type SettingsTab = "appearance" | "reminders" | "ai_mcp" | "sync_data" | "about";
interface EnvFieldSpec { key: string; label: string; placeholder: string; required?: boolean; secret?: boolean; defaultValue?: string; }
interface ExtTemplateSpec {
  id: ExtensionTemplateId; label: string; name: string; kind: ExtensionKind; command: string;
  description: string; permission: ExtensionPermission; defaultEnabled: boolean; instantReady?: boolean;
  matchKeys: string[]; envFields: EnvFieldSpec[];
}

function getExtensionTemplates(isZh: boolean): ExtTemplateSpec[] {
  return [
    { id: "filesystem", label: isZh ? "本地文件夹" : "Local Folder", name: isZh ? "本地文件夹 (MCP)" : "Local Folder (MCP)", kind: "mcp", command: "npx -y @modelcontextprotocol/server-filesystem .", description: isZh ? "免密钥即刻可用：连接官方 Filesystem MCP 读写本地文档目录" : "Zero-config official Filesystem MCP", permission: "readonly", defaultEnabled: true, instantReady: true, matchKeys: ["server-filesystem"], envFields: [] },
    { id: "custom", label: isZh ? "本地 CLI 示例" : "Local CLI", name: isZh ? "本地 CLI 示例" : "Local CLI Sample", kind: "cli_skill", command: "node -e \"console.log(JSON.stringify({tasks:[{id:'demo-1',title:'来自本地 CLI 的同步任务',priority:'medium',external:{provider:'custom-cli',externalId:'CLI-1',label:'CLI-1'}}]}))\"", description: isZh ? "免密钥即刻可用：运行任意命令输出标准 JSON 自动导入任务/日程/笔记" : "Zero-config local CLI returning {tasks, events, notes}", permission: "readonly", defaultEnabled: true, instantReady: true, matchKeys: ["custom-cli"], envFields: [] },
    { id: "jira", label: "Jira", name: "Jira (MCP)", kind: "mcp", command: "npx -y @aashari/mcp-server-atlassian-jira", description: isZh ? "使用已验证的 @aashari/mcp-server-atlassian-jira 拉取个人 Jira Issue" : "Verified Jira Cloud MCP", permission: "ask_write", defaultEnabled: false, matchKeys: ["jira", "atlassian"], envFields: [
      { key: "ATLASSIAN_SITE_NAME", label: isZh ? "Jira 站点子域名" : "Jira Site Name", placeholder: "mycompany（来自 mycompany.atlassian.net）", required: true },
      { key: "ATLASSIAN_USER_EMAIL", label: isZh ? "Atlassian 账号邮箱" : "Atlassian Email", placeholder: "you@company.com", required: true },
      { key: "ATLASSIAN_API_TOKEN", label: "Atlassian API Token", placeholder: "ATATT3x...", required: true, secret: true },
    ] },
    { id: "feishu", label: isZh ? "飞书" : "Feishu", name: isZh ? "飞书 (MCP)" : "Feishu (MCP)", kind: "mcp", command: "npx -y @larksuiteoapi/lark-mcp mcp -a ${FEISHU_APP_ID} -s ${FEISHU_APP_SECRET}", description: isZh ? "飞书官方 OpenAPI MCP，同步今日会议日程与待办任务" : "Official Feishu/Lark MCP", permission: "readonly", defaultEnabled: false, matchKeys: ["飞书", "feishu", "lark-mcp"], envFields: [
      { key: "FEISHU_APP_ID", label: "Feishu App ID", placeholder: "cli_a1b2c3...", required: true },
      { key: "FEISHU_APP_SECRET", label: "Feishu App Secret", placeholder: "应用凭证 App Secret", required: true, secret: true },
    ] },
    { id: "github", label: "GitHub", name: "GitHub (MCP)", kind: "mcp", command: "npx -y @modelcontextprotocol/server-github", description: isZh ? "官方 GitHub MCP，拉取指派的 Issue 与待审 PR" : "Official GitHub MCP", permission: "ask_write", defaultEnabled: false, matchKeys: ["github", "server-github"], envFields: [
      { key: "GITHUB_PERSONAL_ACCESS_TOKEN", label: "GitHub Personal Access Token", placeholder: "ghp_... / github_pat_...", required: true, secret: true },
    ] },
    { id: "gitlab", label: "GitLab", name: "GitLab (MCP)", kind: "mcp", command: "npx -y @modelcontextprotocol/server-gitlab", description: isZh ? "官方 GitLab MCP，支持官方与公司自建实例" : "Official GitLab MCP", permission: "ask_write", defaultEnabled: false, matchKeys: ["gitlab", "server-gitlab"], envFields: [
      { key: "GITLAB_PERSONAL_ACCESS_TOKEN", label: "GitLab Access Token", placeholder: "glpat-...", required: true, secret: true },
      { key: "GITLAB_API_URL", label: isZh ? "GitLab API 地址（自建必填）" : "GitLab API URL", placeholder: "https://gitlab.com/api/v4", defaultValue: "https://gitlab.com/api/v4" },
    ] },
    { id: "linear", label: "Linear", name: "Linear (HTTP MCP)", kind: "mcp", command: "https://mcp.linear.app/mcp", description: isZh ? "直连官方 Streamable HTTP MCP，无需本地 npx" : "Official Linear HTTP MCP", permission: "ask_write", defaultEnabled: false, matchKeys: ["linear", "linear.app"], envFields: [
      { key: "LINEAR_API_KEY", label: "Linear Personal API Key", placeholder: "lin_api_...", required: true, secret: true },
    ] },
    { id: "notion", label: "Notion", name: "Notion (MCP)", kind: "mcp", command: "npx -y @notionhq/notion-mcp-server", description: isZh ? "官方 Notion MCP v2，检索知识库与数据库待办" : "Official Notion MCP v2", permission: "readonly", defaultEnabled: false, matchKeys: ["notion", "notion-mcp"], envFields: [
      { key: "NOTION_TOKEN", label: "Notion Integration Token", placeholder: "ntn_... 或 secret_...", required: true, secret: true },
    ] },
    { id: "dingtalk", label: isZh ? "钉钉" : "DingTalk", name: isZh ? "钉钉 (MCP)" : "DingTalk (MCP)", kind: "mcp", command: "npx -y dingtalk-mcp", description: isZh ? "钉钉官方 MCP，同步会议日程、通讯录与任务" : "Official DingTalk MCP", permission: "readonly", defaultEnabled: false, matchKeys: ["钉钉", "dingtalk"], envFields: [
      { key: "DINGTALK_Client_ID", label: "DingTalk Client ID (AppKey)", placeholder: "ding...", required: true },
      { key: "DINGTALK_Client_Secret", label: "DingTalk Client Secret (AppSecret)", placeholder: "应用 AppSecret", required: true, secret: true },
      { key: "ACTIVE_PROFILES", label: isZh ? "启用模块（逗号分隔）" : "Active Profiles", placeholder: "dingtalk-calendar,dingtalk-tasks", defaultValue: "dingtalk-calendar,dingtalk-tasks" },
    ] },
    { id: "slack", label: "Slack", name: "Slack (MCP)", kind: "mcp", command: "npx -y @modelcontextprotocol/server-slack", description: isZh ? "官方 Slack MCP，将收藏与重要消息同步为待办" : "Official Slack MCP", permission: "readonly", defaultEnabled: false, matchKeys: ["slack", "server-slack"], envFields: [
      { key: "SLACK_BOT_TOKEN", label: "Slack Bot Token", placeholder: "xoxb-...", required: true, secret: true },
      { key: "SLACK_TEAM_ID", label: "Slack Workspace Team ID", placeholder: "T01234567", required: true },
    ] },
    { id: "gcal", label: isZh ? "Google 日历" : "Google Cal", name: isZh ? "Google 日历 (MCP)" : "Google Calendar (MCP)", kind: "mcp", command: "npx -y @cocal/google-calendar-mcp", description: isZh ? "拉取 Google Calendar 日程与 Meet 会议链接" : "Google Calendar MCP", permission: "readonly", defaultEnabled: false, matchKeys: ["google", "google-calendar-mcp"], envFields: [
      { key: "GOOGLE_OAUTH_CREDENTIALS", label: isZh ? "OAuth 凭证文件本地路径" : "OAuth Credentials JSON Path", placeholder: "C:\\path\\to\\gcp-oauth.keys.json", required: true },
    ] },
  ];
}

export function SettingsView({
  store,
  onTriggerTestReminder,
  initialTab = "appearance",
  latestUpdate = null,
  onUpdateFound,
}: {
  store: WorkspaceStore;
  onTriggerTestReminder?: () => void;
  initialTab?: SettingsTab;
  latestUpdate?: AppUpdateInfo | null;
  onUpdateFound?: (info: AppUpdateInfo) => void;
}) {
  const { settings, workspace, appInfo, locale, t } = store;
  const isZh = locale === "zh-CN";
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  useEffect(() => { setActiveTab(initialTab); }, [initialTab]);
  const [mcpName, setMcpName] = useState("");
  const [mcpCmd, setMcpCmd] = useState("");
  const [extKind, setExtKind] = useState<ExtensionKind>("mcp");
  const [extPerm, setExtPerm] = useState<ExtensionPermission>("readonly");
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
  const [updateResult, setUpdateResult] = useState<AppUpdateInfo | null>(latestUpdate);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);
  useEffect(() => { if (latestUpdate) setUpdateResult(latestUpdate); }, [latestUpdate]);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmBlankReset, setConfirmBlankReset] = useState(false);
  const [copiedClipKind, setCopiedClipKind] = useState<"note" | "bookmark" | null>(null);
  const [webdavPassword, setWebdavPassword] = useState("");
  const [cloudToken, setCloudToken] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [localMcpInfo, setLocalMcpInfo] = useState<LocalMcpServerInfo | null>(null);
  const [copiedMcpCfg, setCopiedMcpCfg] = useState(false);
  const [autostartOn, setAutostartOn] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const jsonFileRef = useRef<HTMLInputElement | null>(null);
  const skillImportRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void getLocalSecrets().then((s) => { setLocalSecrets(s); if (s.webdav_password) setWebdavPassword(s.webdav_password); if (s.cloud_token) setCloudToken(s.cloud_token); });
    if (isTauriRuntime()) {
      void getAutostartEnabled().then(setAutostartOn);
    }
  }, []);

  const refreshDiskPlugins = async () => {
    const res = await listExtensionPlugins();
    setPluginsDir(res.pluginsDir);
    setDiskPlugins(res.plugins);
  };
  useEffect(() => {
    if (activeTab === "ai_mcp") {
      void refreshDiskPlugins();
      void getLocalMcpServerConfig().then(setLocalMcpInfo);
    }
  }, [activeTab]);

  const syncCfg = settings.sync ?? { channel: "local" as SyncChannel, endpoint: "", username: "", folderPath: "", conflictPolicy: "lww" as const, autoSyncMinutes: 5 };
  const remCfg = { ...DEFAULT_REMINDER_SETTINGS, ...(settings.reminders ?? {}) };
  const updateReminders = (patch: Partial<typeof remCfg>) => store.updateSettings({ reminders: { ...remCfg, ...patch } });
  const flash = (msg: string) => { setNotice(msg); window.setTimeout(() => setNotice(null), 2200); };
  const templates = getExtensionTemplates(isZh);

  const findTemplate = (srv: McpServerConfig) => {
    const cmd = srv.command.toLowerCase(), nm = srv.name.toLowerCase();
    return templates.find((x) => x.name.toLowerCase() === nm || (cmd && x.command.toLowerCase() === cmd) || x.matchKeys.some((k) => nm.includes(k) || cmd.includes(k)));
  };

  const getMissingKeys = (srv: McpServerConfig) => {
    const tpl = findTemplate(srv);
    if (!tpl) return [];
    const saved = parseEnvMap(localSecrets[`ext_env:${srv.id}`] ?? "");
    return tpl.envFields.filter((f) => f.required && !(saved[f.key] ?? "").trim()).map((f) => f.key);
  };

  const openEnvModalFor = (srv: McpServerConfig) => {
    const parsed = parseEnvMap(localSecrets[`ext_env:${srv.id}`] ?? "");
    const tpl = findTemplate(srv);
    const known = new Set((tpl?.envFields ?? []).map((f) => f.key));
    const structured: Record<string, string> = {};
    for (const f of tpl?.envFields ?? []) structured[f.key] = parsed[f.key] ?? f.defaultValue ?? "";
    setEnvDraftMap(structured);
    setEnvExtraText(Object.entries(parsed).filter(([k]) => !known.has(k)).map(([k, v]) => `${k}=${v}`).join("\n"));
    setEnvModalExt(srv);
  };

  const executeExtension = async (srv: McpServerConfig) => {
    setRunningExtId(srv.id);
    const envVars = parseEnvMap(localSecrets[`ext_env:${srv.id}`] ?? "");
    try {
      if ((srv.kind ?? "mcp") === "cli_skill") {
        const res = await runCliSkillSync({ provider: srv.name, command: srv.command, envVars });
        if (res.ok) {
          store.mergeExternalEntities(res);
          store.updateSettings({ mcpServers: settings.mcpServers.map((m) => (m.id === srv.id ? { ...m, lastSyncedAt: new Date().toLocaleTimeString() } : m)) });
        }
        flash(res.message);
      } else {
        const res = await probeMcpTools({ serverName: srv.name, commandOrUrl: srv.command, envVars });
        if (res.ok) {
          store.updateSettings({ mcpServers: settings.mcpServers.map((m) => (m.id === srv.id ? { ...m, toolsCount: res.tools.length, toolsPreview: res.tools.slice(0, 6).map((x) => x.name), lastSyncedAt: new Date().toLocaleTimeString() } : m)) });
        }
        flash(res.message);
      }
    } finally { setRunningExtId(null); }
  };

  const handleRunExt = (srv: McpServerConfig) => {
    const missing = getMissingKeys(srv);
    if (missing.length) { openEnvModalFor(srv); flash(isZh ? `请先填写必填密钥：${missing.join("、")}` : `Fill required keys: ${missing.join(", ")}`); return; }
    if (!srv.enabled) store.updateSettings({ mcpServers: settings.mcpServers.map((m) => (m.id === srv.id ? { ...m, enabled: true } : m)) });
    if ((srv.permission ?? "readonly") === "ask_write") { setPendingConfirmExt(srv); return; }
    void executeExtension(srv);
  };

  const handleAddMcp = () => {
    if (!mcpName.trim() || !mcpCmd.trim()) return;
    store.updateSettings({ mcpServers: [...settings.mcpServers, { id: createId("ext"), name: mcpName.trim(), command: mcpCmd.trim(), kind: extKind, permission: extPerm, enabled: extPerm === "readonly" }] });
    setMcpName(""); setMcpCmd("");
    flash(extPerm === "ask_write" ? (isZh ? "已添加（涉及写入，默认关闭，确认后再开启）" : "Added (disabled by default)") : (isZh ? "已添加到已连接工具" : "Added"));
  };

  const handleScaffoldTemplate = async (tpl: ExtensionTemplateId) => {
    const meta = templates.find((x) => x.id === tpl);
    if (!meta) return;
    const exists = settings.mcpServers.some((m) => m.name === meta.name);
    if (!exists) {
      store.updateSettings({ mcpServers: [...settings.mcpServers, { id: createId("ext"), name: meta.name, kind: meta.kind, command: meta.command, description: meta.description, permission: meta.permission, enabled: meta.defaultEnabled }] });
    }
    if (isTauriRuntime()) {
      const res = await scaffoldExtensionPlugin(tpl);
      if (res.ok && res.plugin) await refreshDiskPlugins();
      flash(res.message);
    } else {
      flash(exists ? (isZh ? `「${meta.name}」已在已连接工具中` : `${meta.name} already connected`) : (isZh ? `已添加「${meta.name}」` : `Added ${meta.name}`));
    }
  };

  const handleImportSkillOrPlugin = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      const raw = String(r.result ?? "").trim();
      if (file.name.endsWith(".json")) {
        try {
          const p = JSON.parse(raw) as { name?: string; displayName?: string; description?: string; permission?: ExtensionPermission; cliCommand?: string; mcpServers?: Record<string, { command?: string; args?: string[]; url?: string }> };
          if (p.mcpServers) {
            const added: McpServerConfig[] = Object.entries(p.mcpServers).map(([name, c]) => ({ id: createId("ext"), name, kind: "mcp", command: c.url ?? [c.command ?? "", ...(c.args ?? [])].join(" ").trim(), permission: "readonly", enabled: false }));
            store.updateSettings({ mcpServers: [...settings.mcpServers, ...added] });
            flash(isZh ? `已导入 ${added.length} 个外部工具` : `Imported ${added.length} tools`);
            return;
          }
          if (p.name) {
            store.updateSettings({ mcpServers: [...settings.mcpServers, { id: createId("ext"), name: p.displayName ?? p.name, description: p.description, kind: p.cliCommand ? "cli_skill" : "mcp", command: p.cliCommand ?? "", permission: p.permission ?? "readonly", enabled: false }] });
            flash(isZh ? `已导入插件「${p.name}」` : `Imported ${p.name}`);
          }
        } catch { flash(isZh ? "JSON 格式无效" : "Invalid JSON"); }
      } else {
        const name = raw.match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "") ?? file.name.replace(/\.md$/i, "");
        const desc = raw.match(/^description:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "") ?? "";
        store.updateSettings({ mcpServers: [...settings.mcpServers, { id: createId("ext"), name, description: desc, kind: "cli_skill", command: "", permission: "readonly", enabled: false }] });
        flash(isZh ? `已导入 Skill「${name}」` : `Imported Skill "${name}"`);
      }
    };
    r.readAsText(file); e.target.value = "";
  };

  const handleExportJson = () => {
    const sanitized: WorkspaceSnapshot = { ...workspace, settings: workspace.settings ? { ...workspace.settings, ai: { ...workspace.settings.ai, apiKey: "" } } : undefined };
    const blob = new Blob([JSON.stringify(sanitized, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "all-set-backup.json"; a.click(); URL.revokeObjectURL(url);
    flash(isZh ? "已导出备份文件（不含私密密钥）" : "Backup exported (keys stripped)");
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const parsed = JSON.parse(String(r.result)) as WorkspaceSnapshot;
        if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.events) || !Array.isArray(parsed.notes)) throw new Error();
        store.replaceWorkspace(parsed);
        flash(isZh ? "已恢复备份" : "Backup restored");
      } catch { flash(isZh ? "文件格式不对" : "Invalid file"); }
    };
    r.readAsText(file); e.target.value = "";
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = syncCfg.channel === "webdav"
        ? await runWebdavSync({ snapshot: workspace, endpoint: syncCfg.endpoint, username: syncCfg.username, password: webdavPassword, keepCopy: false })
        : syncCfg.channel === "folder"
          ? await runFolderSync({ snapshot: workspace, folderPath: syncCfg.folderPath, keepCopy: false })
          : syncCfg.channel === "cloud"
            ? await runCloudSync({ snapshot: workspace, endpoint: syncCfg.endpoint, token: cloudToken })
            : { ok: true, message: isZh ? "已保存" : "Saved" };
      if (res.merged) store.replaceWorkspace(res.merged);
      if (res.ok) store.updateSettings({ sync: { ...syncCfg, conflictPolicy: "lww", lastSyncedAt: new Date().toLocaleTimeString() } });
      flash(res.message);
    } finally { setSyncing(false); }
  };

  const tabs: { id: SettingsTab; label: string; icon: ComponentType<{ className?: string }> }[] = [
    { id: "appearance", label: t("tabAppearance"), icon: Palette },
    { id: "reminders", label: isZh ? "提醒" : "Reminders", icon: Bell },
    { id: "ai_mcp", label: t("tabAiMcp"), icon: AiSpriteIcon },
    { id: "sync_data", label: t("tabSyncData"), icon: ArrowsClockwise },
    { id: "about", label: isZh ? "关于与更新" : "About & Updates", icon: ArrowCircleUp },
  ];
  const permOpts: { value: ExtensionPermission; label: string; dot: string }[] = [
    { value: "readonly", label: isZh ? "仅只读" : "Read-only", dot: "var(--as-sage)" },
    { value: "ask_write", label: isZh ? "写入前确认" : "Ask on write", dot: "var(--as-warm)" },
  ];
  const onOffStyle = (on: boolean) => on ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" } : { backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-muted)" };

  return (
    <div className="space-y-5">
      <div className="as-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-2">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" data-testid={`settings-tab-${id}`} onClick={() => setActiveTab(id)} style={activeTab === id ? { backgroundColor: "var(--as-accent)", color: "var(--as-accent-fg)" } : { color: "var(--as-ink-secondary)" }} className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition ${activeTab === id ? "shadow-xs" : "hover:bg-[var(--as-surface-subtle)]"}`}>
              <Icon className="h-3.5 w-3.5" /><span>{label}</span>
            </button>
          ))}
        </div>
        {notice && <span className="rounded-lg px-2.5 py-1 text-xs font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" }}>{notice}</span>}
      </div>

      {/* Appearance */}
      {activeTab === "appearance" && (
        <div className="space-y-5">
          <section className="as-card rounded-2xl p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">{t("themeSectionTitle")}</h3>
              <span className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "朱砂玄墨 · 浅色与深色双模视觉" : "Crimson Noir · Light & Dark modes"}</span>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {([
                {
                  id: "light" as const,
                  label: t("themeLightTitle"),
                  desc: isZh ? "暖宣纸底 · 朱砂印红，日间清晰舒朗" : "Warm parchment & cinnabar red for daytime",
                  Icon: Sun,
                  bg: "#f8f6f3",
                  card: "#ffffff",
                  accent: "#c92a2a",
                  ink: "#151414",
                },
                {
                  id: "dark" as const,
                  label: t("themeDarkTitle"),
                  desc: isZh ? "玄墨炭黑 · 柔光红点缀，夜间沉静专注" : "Obsidian charcoal & soft crimson for night focus",
                  Icon: Moon,
                  bg: "#0b0b0d",
                  card: "#16161c",
                  accent: "#d6363c",
                  ink: "#f4f2ee",
                },
              ]).map(({ id, label, desc, Icon, bg, card, accent, ink }) => {
                const active = settings.theme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`settings-theme-${id}`}
                    onClick={() => store.updateSettings({ theme: id })}
                    style={active ? { borderColor: "var(--as-accent)", backgroundColor: "var(--as-accent-soft)", boxShadow: "0 0 0 1px var(--as-accent-border)" } : { borderColor: "var(--as-border)", backgroundColor: "var(--as-surface)" }}
                    className="group flex flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition hover:border-[var(--as-border-strong)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <Icon className="h-4 w-4" weight={active ? "fill" : "duotone"} style={{ color: active ? "var(--as-accent)" : "var(--as-ink-secondary)" }} />
                          <span className="text-[13.5px] font-semibold">{label}</span>
                          {active && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: "var(--as-accent)", color: "var(--as-accent-fg)" }}><Check className="h-2.5 w-2.5" weight="bold" /></span>}
                        </div>
                        <p className="mt-1 text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{desc}</p>
                      </div>
                      <div className="flex h-10 w-16 shrink-0 flex-col justify-between rounded-lg border border-black/15 p-1.5 shadow-xs" style={{ backgroundColor: bg }}>
                        <div className="flex items-center gap-1">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} />
                          <span className="h-1 w-6 rounded-full opacity-55" style={{ backgroundColor: ink }} />
                        </div>
                        <div className="h-4 rounded-[4px]" style={{ backgroundColor: card }} />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="as-card rounded-2xl p-5">
            <div className="flex items-center gap-1.5"><Translate className="h-4 w-4" weight="duotone" style={{ color: "var(--as-accent)" }} /><h3 className="text-sm font-semibold">{t("languageSectionTitle")}</h3></div>
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:max-w-md">
              {([{ id: "zh-CN", label: "简体中文" }, { id: "en-US", label: "English" }] as { id: Locale; label: string }[]).map((opt) => (
                <button key={opt.id} type="button" data-testid={`settings-locale-${opt.id}`} onClick={() => store.updateSettings({ locale: opt.id })} style={pillStyle(locale === opt.id)} className="rounded-xl border py-2.5 text-xs font-medium">{opt.label}</button>
              ))}
            </div>
          </section>

          <section data-testid="settings-desktop-section" className="as-card space-y-4 rounded-2xl p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">{isZh ? "桌面端体验" : "Desktop Behavior"}</h3>
              <span className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "右下角托盘常驻 · 窗口尺寸自动记忆 · Alt+Space 全局速记" : "System tray · Window state persistence · Alt+Space quick capture"}</span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3.5" style={{ borderColor: "var(--as-hairline)" }}>
              <div>
                <div className="text-xs font-medium">{isZh ? "开机自动启动" : "Launch at login"}</div>
                <div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "登录系统后自动启动 All Set，后台托盘随时响应提醒与 Alt+Space" : "Start All Set automatically when you sign in"}</div>
              </div>
              <button
                type="button"
                data-testid="settings-autostart-toggle"
                disabled={autostartBusy || !isTauriRuntime()}
                onClick={async () => {
                  setAutostartBusy(true);
                  try {
                    const res = await setAutostartEnabled(!autostartOn);
                    if (res.ok) {
                      setAutostartOn(res.enabled);
                      flash(res.enabled ? (isZh ? "已开启开机自启动" : "Autostart enabled") : (isZh ? "已关闭开机自启动" : "Autostart disabled"));
                    } else if (res.error) {
                      flash(res.error);
                    }
                  } finally {
                    setAutostartBusy(false);
                  }
                }}
                style={onOffStyle(autostartOn)}
                className="rounded-xl px-3 py-1 text-xs font-semibold disabled:opacity-45"
              >
                {autostartOn ? "ON" : "OFF"}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3.5" style={{ borderColor: "var(--as-hairline)" }}>
              <div>
                <div className="text-xs font-medium">{isZh ? "关闭窗口时最小化到右下角托盘" : "Minimize to system tray on close"}</div>
                <div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "开启后点击右上角 × 会驻留系统托盘不中断提醒与专注；关闭则直接退出应用" : "Keep reminders and focus running in the tray when closing the window"}</div>
              </div>
              <button
                type="button"
                data-testid="settings-close-to-tray-toggle"
                onClick={() => {
                  const next = !(settings.closeToTray ?? true);
                  store.updateSettings({ closeToTray: next });
                  void setCloseToTray(next);
                  flash(next ? (isZh ? "关闭窗口将最小化到托盘" : "Minimize to tray enabled") : (isZh ? "关闭窗口将直接退出应用" : "Close button will quit app"));
                }}
                style={onOffStyle(settings.closeToTray ?? true)}
                className="rounded-xl px-3 py-1 text-xs font-semibold"
              >
                {(settings.closeToTray ?? true) ? "ON" : "OFF"}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Reminders */}
      {activeTab === "reminders" && (
        <section className="as-card space-y-5 rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
              <div>
                <h3 className="text-sm font-semibold">{isZh ? "日程、任务与习惯提醒" : "Smart Reminders"}</h3>
                <p className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "应用内提醒卡片与系统桌面通知双通道触达，安静但不漏事" : "In-app cards and native OS notifications"}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {onTriggerTestReminder && <button type="button" data-testid="settings-test-reminder-btn" onClick={onTriggerTestReminder} className="as-btn-ghost inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"><Play className="h-3 w-3" /><span>{isZh ? "发送测试提醒" : "Send Test"}</span></button>}
              <button type="button" data-testid="settings-reminders-master-toggle" onClick={() => updateReminders({ enabled: !remCfg.enabled })} style={remCfg.enabled ? { backgroundColor: "var(--as-accent)", color: "var(--as-accent-fg)" } : onOffStyle(false)} className="rounded-xl px-3.5 py-1.5 text-xs font-semibold transition">
                {remCfg.enabled ? (isZh ? "已开启" : "Enabled") : (isZh ? "已关闭" : "Paused")}
              </button>
            </div>
          </div>

          <div className={`space-y-4 border-t pt-4 transition ${remCfg.enabled ? "" : "pointer-events-none opacity-45"}`} style={{ borderColor: "var(--as-hairline)" }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><div className="text-xs font-medium">{isZh ? "日程默认提前提醒" : "Default event alert"}</div><div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "单个日程也可在新建或编辑时单独调整" : "Customizable per event"}</div></div>
              <div className="flex flex-wrap gap-1.5">
                {([{ v: 0, l: isZh ? "准时" : "At time" }, { v: 5, l: isZh ? "提前 5 分" : "5m before" }, { v: 10, l: isZh ? "提前 10 分" : "10m before" }, { v: 30, l: isZh ? "提前 30 分" : "30m before" }] as const).map((o) => (
                  <button key={o.v} type="button" onClick={() => updateReminders({ eventMinutesBefore: o.v })} style={pillStyle(remCfg.eventMinutesBefore === o.v, true)} className="rounded-full border px-3 py-1 text-xs font-medium transition">{o.l}</button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><div className="text-xs font-medium">{isZh ? "排期任务到点提醒" : "Scheduled task alerts"}</div><div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "设置了开始时间的未完成待办到点温和提示" : "Alert when a scheduled task arrives"}</div></div>
              <button type="button" onClick={() => updateReminders({ taskTimeReminders: !remCfg.taskTimeReminders })} style={onOffStyle(remCfg.taskTimeReminders)} className="rounded-xl px-3 py-1 text-xs font-semibold">{remCfg.taskTimeReminders ? "ON" : "OFF"}</button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><div className="text-xs font-medium">{isZh ? "习惯每日轻提醒" : "Daily habit nudge"}</div><div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "当天已全部打卡时自动静音，不打扰" : "Silent once all habits are done"}</div></div>
              <div className="flex items-center gap-2">
                {remCfg.habitReminderTime && <input type="time" value={remCfg.habitReminderTime} onChange={(e) => updateReminders({ habitReminderTime: e.target.value })} className="as-input tabular-nums rounded-xl px-2.5 py-1 text-xs" />}
                <button type="button" onClick={() => updateReminders({ habitReminderTime: remCfg.habitReminderTime ? "" : "21:00" })} style={onOffStyle(Boolean(remCfg.habitReminderTime))} className="rounded-xl px-3 py-1 text-xs font-semibold">{remCfg.habitReminderTime ? "ON" : "OFF"}</button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 border-t pt-4 sm:grid-cols-2" style={{ borderColor: "var(--as-hairline)" }}>
              <div className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5" style={{ borderColor: "var(--as-hairline)" }}>
                <div className="flex items-center gap-2 text-xs font-medium"><SpeakerHigh className="h-3.5 w-3.5" weight="duotone" style={{ color: "var(--as-accent)" }} /><span>{isZh ? "轻柔提示音" : "Gentle Chime"}</span></div>
                <button type="button" onClick={() => updateReminders({ sound: !remCfg.sound })} style={onOffStyle(remCfg.sound)} className="rounded-lg px-2.5 py-1 text-[11px] font-semibold">{remCfg.sound ? "ON" : "OFF"}</button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5" style={{ borderColor: "var(--as-hairline)" }}>
                <div className="flex items-center gap-2 text-xs font-medium"><Bell className="h-3.5 w-3.5" style={{ color: "var(--as-accent)" }} /><span>{isZh ? "系统桌面通知" : "Native OS Notification"}</span></div>
                <div className="flex items-center gap-1.5">
                  {!isTauriRuntime() && typeof Notification !== "undefined" && Notification.permission === "default" && (
                    <button type="button" onClick={async () => { const p = await requestWebNotificationPermission(); flash(p === "granted" ? (isZh ? "已授权浏览器系统通知" : "Granted") : (isZh ? "未授予权限" : "Denied")); }} className="as-btn-ghost rounded-lg px-2 py-1 text-[11px]">{isZh ? "授权" : "Allow"}</button>
                  )}
                  <button type="button" onClick={() => updateReminders({ nativeNotification: !remCfg.nativeNotification })} style={onOffStyle(remCfg.nativeNotification)} className="rounded-lg px-2.5 py-1 text-[11px] font-semibold">{remCfg.nativeNotification ? "ON" : "OFF"}</button>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* AI & External Tools */}
      {activeTab === "ai_mcp" && (
        <div className="space-y-5">
          <section className="as-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{isZh ? "AI 模型" : "AI Model"}</h3>
              <div className="flex gap-1.5">
                {[{ name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" }, { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" }, { name: "Ollama", baseUrl: "http://localhost:11434/v1", model: "qwen2.5:14b" }].map((p) => (
                  <button key={p.name} type="button" onClick={() => store.updateSettings({ ai: { ...settings.ai, providerName: p.name, baseUrl: p.baseUrl, model: p.model } })} className="as-btn-ghost rounded-lg px-2.5 py-1 text-xs">{p.name}</button>
                ))}
              </div>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs"><span style={{ color: "var(--as-ink-muted)" }}>API URL</span><input value={settings.ai.baseUrl} onChange={(e) => store.updateSettings({ ai: { ...settings.ai, baseUrl: e.target.value } })} className="as-input mt-1 w-full rounded-xl px-3 py-2 text-xs" /></label>
              <label className="block text-xs"><span style={{ color: "var(--as-ink-muted)" }}>{isZh ? "模型名称" : "Model"}</span><input value={settings.ai.model} onChange={(e) => store.updateSettings({ ai: { ...settings.ai, model: e.target.value } })} className="as-input mt-1 w-full rounded-xl px-3 py-2 text-xs" /></label>
              <label className="block text-xs sm:col-span-2"><span style={{ color: "var(--as-ink-muted)" }}>API Key</span><input type="password" value={settings.ai.apiKey} onChange={(e) => store.updateSettings({ ai: { ...settings.ai, apiKey: e.target.value } })} placeholder="sk-..." className="as-input mt-1 w-full rounded-xl px-3 py-2 text-xs" /></label>
            </div>
          </section>

          {/* Built-in All Set MCP Server Card */}
          <section data-testid="settings-builtin-mcp-card" className="as-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
                <div>
                  <h3 className="text-sm font-semibold">{isZh ? "内置 MCP Server（供外部 AI 读写 All Set）" : "Built-in MCP Server (Share Memory with External AI)"}</h3>
                  <p className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "将下方配置贴入 Antigravity / Claude Code / Cursor / Codex，即可直接检索你的 FTS5 知识库与读写日程任务" : "Paste into Antigravity, Claude Code, Cursor, or Codex to query your FTS5 memory & tasks"}</p>
                </div>
              </div>
              <button
                type="button"
                data-testid="copy-mcp-server-cfg-btn"
                onClick={() => {
                  if (!localMcpInfo) return;
                  void copyTextNative(localMcpInfo.configJson);
                  setCopiedMcpCfg(true);
                  flash(isZh ? "已复制 All Set MCP 配置" : "MCP config copied");
                  window.setTimeout(() => setCopiedMcpCfg(false), 2000);
                }}
                className="as-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
              >
                {copiedMcpCfg ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedMcpCfg ? (isZh ? "已复制" : "Copied") : (isZh ? "复制 MCP 配置" : "Copy MCP JSON")}</span>
              </button>
            </div>
            {localMcpInfo && (
              <div className="mt-3 space-y-2.5">
                <pre className="overflow-x-auto rounded-xl border p-3 font-mono text-[11px] leading-relaxed" style={{ backgroundColor: "var(--as-surface-subtle)", borderColor: "var(--as-hairline)", color: "var(--as-ink-secondary)" }}>
                  {localMcpInfo.configJson}
                </pre>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "已暴露 8 个本地工具：" : "8 exposed tools:"}</span>
                  {localMcpInfo.tools.map((tn) => (
                    <span key={tn} className="rounded-md px-1.5 py-0.5 font-mono text-[10.5px]" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{tn}</span>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="as-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrives className="h-4 w-4" weight="duotone" style={{ color: "var(--as-accent)" }} />
                <h3 className="text-sm font-semibold">{isZh ? "外部工具连接" : "Connected Tools"}</h3>
                <span className="rounded-full px-2 py-0.5 text-[10.5px] font-medium" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-muted)" }}>{settings.mcpServers.filter((m) => m.enabled).length}/{settings.mcpServers.length}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input ref={skillImportRef} type="file" accept=".json,.md" onChange={handleImportSkillOrPlugin} className="hidden" />
                <button
                  type="button"
                  data-testid="settings-open-plugins-dir-btn"
                  onClick={async () => {
                    const res = await openLocalPath(pluginsDir || "plugins");
                    if (!res.ok) flash(res.error ?? (isZh ? "无法打开插件目录" : "Unable to open plugins folder"));
                  }}
                  className="as-btn-ghost flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{isZh ? "打开插件目录" : "Open Plugins Dir"}</span>
                </button>
                <button type="button" data-testid="ext-toggle-add-btn" onClick={() => setShowAddExt((v) => !v)} className="as-btn-primary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"><Plus className="h-3.5 w-3.5" weight="bold" /><span>{isZh ? "连接工具" : "Add Tool"}</span></button>
                <MoreMenu testId="ext-more-menu" title={isZh ? "更多操作" : "More"} items={[{ id: "import-skill", label: isZh ? "导入工具配置 (.md / .json)" : "Import SKILL / JSON", icon: UploadSimple, onClick: () => skillImportRef.current?.click() }, { id: "rescan", label: isZh ? "刷新本地工具目录" : "Rescan plugins/", icon: ArrowsClockwise, onClick: () => void refreshDiskPlugins() }]} />
              </div>
            </div>

            <div className="mt-3 space-y-2">
              {settings.mcpServers.length === 0 ? (
                <div className="rounded-xl border border-dashed px-4 py-5 text-center text-xs" style={{ borderColor: "var(--as-border-strong)", color: "var(--as-ink-muted)" }}>{isZh ? "还没有连接外部工具，所有数据仅保存在本地，需要时再按需添加即可" : "No external tools connected yet."}</div>
              ) : settings.mcpServers.map((srv) => {
                const isCli = (srv.kind ?? "mcp") === "cli_skill", missing = getMissingKeys(srv);
                return (
                  <div key={srv.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3 py-2.5" style={{ borderColor: "var(--as-hairline)" }}>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold" style={{ backgroundColor: isCli ? "var(--as-ochre-soft)" : "var(--as-accent-soft)", color: isCli ? "var(--as-ochre)" : "var(--as-accent)" }}>
                          {isCli ? <Terminal className="h-2.5 w-2.5" weight="duotone" /> : <HardDrives className="h-2.5 w-2.5" weight="duotone" />}{isCli ? "CLI" : "MCP"}
                        </span>
                        <span className="truncate text-xs font-semibold">{srv.name}</span>
                        {missing.length > 0 ? (
                          <button type="button" onClick={() => openEnvModalFor(srv)} className="rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--as-ochre-soft)", color: "var(--as-ochre)" }}>{isZh ? "需先填密钥" : "Keys needed"}</button>
                        ) : typeof srv.toolsCount === "number" ? (
                          <span className="tabular-nums rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--as-sage-soft)", color: "var(--as-sage)" }}>{isZh ? `已连通 · ${srv.toolsCount} 工具` : `${srv.toolsCount} tools`}</span>
                        ) : null}
                        {srv.lastSyncedAt && <span className="tabular-nums text-[10.5px]" style={{ color: "var(--as-ink-muted)" }}>· {srv.lastSyncedAt}</span>}
                      </div>
                      {srv.description && <div className="mt-0.5 truncate text-[11px]" style={{ color: "var(--as-ink-secondary)" }}>{srv.description}</div>}
                      <div title={srv.command || undefined} className="mt-0.5 max-w-full truncate font-mono text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{srv.command || (isZh ? "未填命令" : "No command")}</div>
                      {srv.toolsPreview && srv.toolsPreview.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">{srv.toolsPreview.map((tn) => <span key={tn} className="rounded-md px-1.5 py-0.5 font-mono text-[10px]" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{tn}</span>)}</div>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <SegmentGroup<ExtensionPermission> value={srv.permission ?? "readonly"} onChange={(p) => store.updateSettings({ mcpServers: settings.mcpServers.map((m) => (m.id === srv.id ? { ...m, permission: p } : m)) })} options={permOpts} />
                      <button type="button" onClick={() => openEnvModalFor(srv)} className="as-btn-ghost flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"><Key className="h-3 w-3" weight="duotone" /><span>{isZh ? "密钥" : "Env"}</span></button>
                      <button type="button" disabled={runningExtId === srv.id} onClick={() => handleRunExt(srv)} className="as-btn-ghost flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-45"><Play className="h-3 w-3" weight="fill" /><span>{isCli ? (isZh ? "同步" : "Sync") : (isZh ? "测试连接" : "Test")}</span></button>
                      <button type="button" onClick={() => store.updateSettings({ mcpServers: settings.mcpServers.map((m) => (m.id === srv.id ? { ...m, enabled: !m.enabled } : m)) })} style={onOffStyle(srv.enabled)} className="rounded-lg px-2.5 py-1 text-[11px] font-semibold">{srv.enabled ? "ON" : "OFF"}</button>
                      <button type="button" onClick={() => store.updateSettings({ mcpServers: settings.mcpServers.filter((m) => m.id !== srv.id) })} className="rounded-lg p-1 hover:bg-[var(--as-warm-soft)]" style={{ color: "var(--as-warm)" }}><Trash className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                );
              })}
            </div>

            {showAddExt && (
              <div className="mt-4 space-y-4 rounded-xl border p-4" style={{ borderColor: "var(--as-hairline)", backgroundColor: "var(--as-surface-subtle)" }}>
                <div className="space-y-2.5">
                  <div className="text-[11px] font-semibold" style={{ color: "var(--as-ink-secondary)" }}>{isZh ? "自定义连接（MCP 或 CLI Skill）" : "Add Custom Tool"}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <SegmentGroup<ExtensionKind> value={extKind} onChange={setExtKind} options={[{ value: "mcp", label: "MCP" }, { value: "cli_skill", label: "CLI Skill" }]} />
                    <input data-testid="ext-name-input" value={mcpName} onChange={(e) => setMcpName(e.target.value)} placeholder={isZh ? "名称（如 jira / feishu）" : "Name"} className="as-input w-44 rounded-xl px-3 py-1.5 text-xs" />
                    <SegmentGroup<ExtensionPermission> value={extPerm} onChange={setExtPerm} options={permOpts} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input data-testid="ext-cmd-input" value={mcpCmd} onChange={(e) => setMcpCmd(e.target.value)} placeholder={extKind === "mcp" ? (isZh ? "MCP 启动命令或 HTTP 地址 (npx ... / https://...)" : "MCP command or HTTP URL") : (isZh ? "CLI 命令（标准输出 {tasks, events, notes} JSON）" : "CLI command")} className="as-input flex-1 rounded-xl px-3 py-1.5 font-mono text-xs" />
                    <button type="button" data-testid="ext-add-btn" onClick={handleAddMcp} className="as-btn-primary flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-medium"><Plus className="h-3.5 w-3.5" /><span>{t("add")}</span></button>
                  </div>
                </div>
                <div className="border-t pt-3" style={{ borderColor: "var(--as-hairline)" }}>
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: "var(--as-ink-secondary)" }}><FolderOpen className="h-3.5 w-3.5" style={{ color: "var(--as-ink-muted)" }} /><span>{isZh ? "常用工具模板（点击快速添加）" : "Popular Templates"}</span></div>
                  <div className="flex flex-wrap gap-1.5">
                    {templates.map((tpl) => (
                      <button key={tpl.id} type="button" data-testid={`ext-tpl-${tpl.id}`} onClick={() => void handleScaffoldTemplate(tpl.id)} style={tpl.instantReady ? { borderColor: "var(--as-accent-border)", backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" } : undefined} className="as-btn-ghost rounded-lg px-2.5 py-1 text-[11px]">
                        + {tpl.label}{tpl.instantReady ? (isZh ? " · 免密钥" : " · Ready") : ""}
                      </button>
                    ))}
                  </div>
                  {pluginsDir && <div className="mt-2 truncate font-mono text-[10.5px]" style={{ color: "var(--as-ink-muted)" }}>{pluginsDir}</div>}
                  {diskPlugins.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {diskPlugins.map((pl) => (
                        <div key={pl.dir} className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs" style={{ borderColor: "var(--as-hairline)", backgroundColor: "var(--as-surface)" }}>
                          <div className="min-w-0"><div className="truncate font-semibold">{pl.displayName}</div><div className="truncate text-[10.5px]" style={{ color: "var(--as-ink-muted)" }}>{pl.skillSummary ?? pl.description}</div></div>
                          <button type="button" onClick={() => { if (settings.mcpServers.some((m) => m.name === pl.displayName)) { flash(isZh ? "已在已连接工具中" : "Already connected"); return; } store.updateSettings({ mcpServers: [...settings.mcpServers, { id: createId("ext"), name: pl.displayName, description: pl.skillSummary ?? pl.description, kind: pl.cliCommand ? "cli_skill" : "mcp", command: pl.cliCommand || pl.mcpCommand || "", permission: pl.permission === "ask_write" ? "ask_write" : "readonly", enabled: !pl.defaultDisabled }] }); flash(isZh ? `已载入 ${pl.displayName}` : `Loaded ${pl.displayName}`); }} className="as-btn-ghost shrink-0 rounded-lg px-2 py-1 text-[11px]">{isZh ? "载入" : "Load"}</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {envModalExt && (() => {
            const fields = findTemplate(envModalExt)?.envFields ?? [];
            return (
              <ModalShell onClose={() => setEnvModalExt(null)} maxWidth="max-w-md">
                <div className="space-y-3.5 p-5">
                  <div className="flex items-center gap-2"><Key className="h-4 w-4" weight="duotone" style={{ color: "var(--as-accent)" }} /><h4 className="text-sm font-semibold">{envModalExt.name} · {isZh ? "连接密钥与配置" : "Connection Secrets"}</h4></div>
                  {fields.map((f) => (
                    <label key={f.key} className="block space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2"><span className="font-medium">{f.label}{f.required && <span className="ml-1" style={{ color: "var(--as-accent)" }}>*</span>}</span><span className="font-mono text-[10px]" style={{ color: "var(--as-ink-muted)" }}>{f.key}</span></div>
                      <input type={f.secret ? "password" : "text"} value={envDraftMap[f.key] ?? ""} onChange={(e) => setEnvDraftMap((prev) => ({ ...prev, [f.key]: e.target.value }))} placeholder={f.placeholder} className="as-input w-full rounded-xl px-3 py-2 font-mono text-xs" />
                    </label>
                  ))}
                  <label className="block space-y-1 text-xs">
                    <span className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{fields.length ? (isZh ? "其他环境变量（可选，KEY=VALUE）" : "Extra env vars") : (isZh ? "环境变量（每行 KEY=VALUE）" : "Environment variables")}</span>
                    <textarea rows={fields.length ? 2 : 5} value={envExtraText} onChange={(e) => setEnvExtraText(e.target.value)} placeholder={"API_KEY=xxx\nBASE_URL=https://..."} className="as-input w-full resize-none rounded-xl p-2.5 font-mono text-xs" />
                  </label>
                  <div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "仅存在这台设备，绝不会同步或随备份导出。保存后将自动启用该工具。" : "Stored locally only."}</div>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setEnvModalExt(null)} className="as-btn-ghost rounded-xl px-3 py-1.5 text-xs">{t("cancel")}</button>
                    <button type="button" data-testid="ext-env-save-btn" onClick={async () => {
                      const lines = fields.map((f) => ((envDraftMap[f.key] ?? "").trim() ? `${f.key}=${envDraftMap[f.key].trim()}` : "")).filter(Boolean);
                      if (envExtraText.trim()) lines.push(envExtraText.trim());
                      const updated = await setLocalSecret(`ext_env:${envModalExt.id}`, lines.join("\n"));
                      setLocalSecrets(updated);
                      if (!envModalExt.enabled) store.updateSettings({ mcpServers: settings.mcpServers.map((m) => (m.id === envModalExt.id ? { ...m, enabled: true } : m)) });
                      setEnvModalExt(null); flash(isZh ? "已保存并启用该工具" : "Saved and enabled");
                    }} className="as-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium">{isZh ? "保存" : "Save"}</button>
                  </div>
                </div>
              </ModalShell>
            );
          })()}

          {pendingConfirmExt && (
            <ModalShell onClose={() => setPendingConfirmExt(null)} maxWidth="max-w-sm">
              <div className="space-y-3 p-5">
                <div className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" style={{ color: "var(--as-warm)" }} /><h4 className="text-sm font-semibold">{isZh ? "确认运行外部工具" : "Confirm Tool Action"}</h4></div>
                <p className="text-xs leading-relaxed" style={{ color: "var(--as-ink-secondary)" }}>{isZh ? `「${pendingConfirmExt.name}」权限为「写入前确认」，确定运行吗？` : `Allow "${pendingConfirmExt.name}" to run?`}</p>
                <div className="truncate rounded-lg px-2.5 py-1.5 font-mono text-[11px]" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-muted)" }}>{pendingConfirmExt.command}</div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setPendingConfirmExt(null)} className="as-btn-ghost rounded-xl px-3 py-1.5 text-xs">{t("cancel")}</button>
                  <button type="button" onClick={() => { const tgt = pendingConfirmExt; setPendingConfirmExt(null); void executeExtension(tgt); }} className="as-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium">{isZh ? "允许运行" : "Allow"}</button>
                </div>
              </div>
            </ModalShell>
          )}
        </div>
      )}

      {/* Sync & Data */}
      {activeTab === "sync_data" && (
        <div className="space-y-5">
          <section className="as-card rounded-2xl p-5">
            <h3 className="text-sm font-semibold">{t("syncStrategyTitle")}</h3>
            <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {([{ id: "local", label: t("syncChannelLocal"), Icon: HardDrive }, { id: "webdav", label: t("syncChannelWebdav"), Icon: Globe }, { id: "folder", label: t("syncChannelFolder"), Icon: ArrowsClockwise }, { id: "cloud", label: t("syncChannelCloud"), Icon: Cloud }] as const).map(({ id, label, Icon }) => (
                <button key={id} type="button" data-testid={`sync-channel-${id}`} onClick={() => store.updateSettings({ sync: { ...syncCfg, channel: id } })} style={pillStyle(syncCfg.channel === id)} className="flex flex-col items-center gap-1.5 rounded-xl border p-3 text-xs font-medium transition"><Icon className="h-4 w-4" weight="duotone" /><span>{label}</span></button>
              ))}
            </div>
            {syncCfg.channel === "webdav" && (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <input value={syncCfg.endpoint} onChange={(e) => store.updateSettings({ sync: { ...syncCfg, endpoint: e.target.value } })} placeholder="https://dav.jianguoyun.com/dav/all-set" className="as-input rounded-xl px-3 py-2 text-xs" />
                <input value={syncCfg.username} onChange={(e) => store.updateSettings({ sync: { ...syncCfg, username: e.target.value } })} placeholder={isZh ? "账号" : "Username"} className="as-input rounded-xl px-3 py-2 text-xs" />
                <input type="password" value={webdavPassword} onChange={(e) => { setWebdavPassword(e.target.value); void setLocalSecret("webdav_password", e.target.value).then(setLocalSecrets); }} placeholder={isZh ? "应用密码（仅存在这台设备）" : "App Password"} className="as-input rounded-xl px-3 py-2 text-xs" />
              </div>
            )}
            {syncCfg.channel === "cloud" && (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input value={syncCfg.endpoint} onChange={(e) => store.updateSettings({ sync: { ...syncCfg, endpoint: e.target.value } })} placeholder="https://your-sync-worker.workers.dev" className="as-input rounded-xl px-3 py-2 text-xs" />
                <input type="password" value={cloudToken} onChange={(e) => { setCloudToken(e.target.value); void setLocalSecret("cloud_token", e.target.value).then(setLocalSecrets); }} placeholder={isZh ? "同步令牌（仅存在这台设备）" : "Sync Token"} className="as-input rounded-xl px-3 py-2 text-xs" />
              </div>
            )}
            {syncCfg.channel === "folder" && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input value={syncCfg.folderPath} onChange={(e) => store.updateSettings({ sync: { ...syncCfg, folderPath: e.target.value } })} placeholder={isZh ? "选择或填入本地同步文件夹路径" : "Sync folder path"} className="as-input min-w-0 flex-1 rounded-xl px-3 py-2 text-xs" />
                <button
                  type="button"
                  data-testid="sync-pick-folder-btn"
                  onClick={async () => {
                    if (!isTauriRuntime()) {
                      flash(isZh ? "仅桌面端支持原生文件夹选择框" : "Native folder picker requires desktop app");
                      return;
                    }
                    const picked = await pickSyncFolder(syncCfg.folderPath || undefined);
                    if (picked) {
                      store.updateSettings({ sync: { ...syncCfg, folderPath: picked } });
                      flash(isZh ? "已选择同步文件夹" : "Sync folder selected");
                    }
                  }}
                  className="as-btn-ghost inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{isZh ? "选择文件夹" : "Choose Folder"}</span>
                </button>
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-xs" style={{ color: "var(--as-ink-muted)" }}><ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--as-sage)" }} /><span>{isZh ? "多端改动将按最新时间自动合并，无需手动处理" : "Changes merge automatically by latest edit."}</span></div>
              <button type="button" disabled={syncing} onClick={() => void handleSyncNow()} className="as-btn-primary flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"><ArrowsClockwise className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} weight="bold" /><span>{syncCfg.channel === "local" ? t("syncTestBtn") : (isZh ? "立即同步" : "Sync Now")}</span></button>
            </div>
          </section>

          <section className="as-card rounded-2xl p-5">
            <h3 className="text-sm font-semibold">{isZh ? "本地备份与恢复" : "Backup & Restore"}</h3>
            <input ref={jsonFileRef} type="file" accept=".json" onChange={handleImportJson} className="hidden" />
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={handleExportJson} className="as-btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"><DownloadSimple className="h-3.5 w-3.5" weight="bold" /><span>{t("exportJsonBtn")}</span></button>
                <button type="button" onClick={() => jsonFileRef.current?.click()} className="as-btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"><UploadSimple className="h-3.5 w-3.5" weight="bold" /><span>{t("importJsonBtn")}</span></button>
                <button
                  type="button"
                  data-testid="settings-open-data-dir-btn"
                  onClick={async () => {
                    const res = await openLocalPath("data");
                    if (!res.ok) flash(res.error ?? (isZh ? "无法打开数据目录" : "Unable to open data folder"));
                  }}
                  className="as-btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{isZh ? "打开数据目录" : "Open Data Dir"}</span>
                </button>
              </div>
              {confirmReset ? (
                <div className="flex gap-1.5">
                  <button type="button" onClick={() => setConfirmReset(false)} className="as-btn-ghost rounded-xl px-3 py-1.5 text-xs">{t("cancel")}</button>
                  <button type="button" onClick={() => { store.resetDemoWorkspace(); setConfirmReset(false); flash(isZh ? "已恢复示例数据" : "Sample data restored"); }} style={{ backgroundColor: "var(--as-warm)", color: "#fff" }} className="rounded-xl px-3 py-1.5 text-xs font-medium">{isZh ? "确认恢复示例" : "Confirm Reset"}</button>
                </div>
              ) : confirmBlankReset ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "将清空任务、日程、习惯与笔记（保留设置与订阅源）" : "Clears tasks, events, habits & notes (keeps settings & feeds)"}</span>
                  <button type="button" onClick={() => setConfirmBlankReset(false)} className="as-btn-ghost rounded-xl px-3 py-1.5 text-xs">{t("cancel")}</button>
                  <button
                    type="button"
                    data-testid="settings-confirm-blank-btn"
                    onClick={() => {
                      store.resetToBlankWorkspace();
                      setConfirmBlankReset(false);
                      flash(isZh ? "已清空示例数据，开始空白空间" : "Cleared to a blank space");
                    }}
                    style={{ backgroundColor: "var(--as-warm)", color: "#fff" }}
                    className="rounded-xl px-3 py-1.5 text-xs font-medium"
                  >
                    {isZh ? "确认清空" : "Confirm Clear"}
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="settings-reset-blank-btn"
                    onClick={() => setConfirmBlankReset(true)}
                    className="as-btn-ghost inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                  >
                    <Leaf className="h-3.5 w-3.5" weight="duotone" style={{ color: "var(--as-sage)" }} />
                    <span>{isZh ? "清空示例数据 / 从空白空间开始" : "Clear Sample Data / Start Blank"}</span>
                  </button>
                  <MoreMenu testId="settings-data-more" title={isZh ? "更多操作" : "More"} items={[{ id: "reset-demo", label: t("resetDemoBtn"), icon: ArrowCounterClockwise, danger: true, onClick: () => setConfirmReset(true) }]} />
                </div>
              )}
            </div>
          </section>

          {/* Browser One-Click Web Clipper Bookmarklets */}
          {(() => {
            const noteBookmarklet =
              "javascript:(function(){window.location.href='allset://clip?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)+'&target=note';})();";
            const bookmarkBookmarklet =
              "javascript:(function(){window.location.href='allset://clip?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)+'&target=bookmark';})();";
            return (
              <section data-testid="settings-web-clipper-card" className="as-card rounded-2xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookmarkSimple className="h-4 w-4" weight="duotone" style={{ color: "var(--as-accent)" }} />
                    <div>
                      <h3 className="text-sm font-semibold">{isZh ? "浏览器一键剪藏" : "Browser One-Click Clipper"}</h3>
                      <p className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>
                        {isZh ? "无需安装浏览器扩展，通过书签按钮一键将任意网页存为笔记或收藏网站" : "No extension needed — drag to your bookmarks bar to save any webpage into All Set"}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {([
                    {
                      kind: "note" as const,
                      label: isZh ? "剪藏到 All Set 笔记" : "Clip to All Set Notes",
                      desc: isZh ? "抓取网页正文并自动生成笔记" : "Save page content as a note",
                      code: noteBookmarklet,
                      Icon: Notebook,
                    },
                    {
                      kind: "bookmark" as const,
                      label: isZh ? "收藏到 All Set 网站" : "Save to All Set Sites",
                      desc: isZh ? "将当前网页加入「收藏 → 网站」" : "Bookmark into Saved → Sites",
                      code: bookmarkBookmarklet,
                      Icon: Globe,
                    },
                  ]).map(({ kind, label, desc, code, Icon }) => {
                    const copied = copiedClipKind === kind;
                    return (
                      <div key={kind} className="flex items-center justify-between gap-2.5 rounded-xl border p-3" style={{ borderColor: "var(--as-hairline)", backgroundColor: "var(--as-surface-subtle)" }}>
                        <div className="min-w-0 flex-1">
                          <a
                            ref={(el) => { if (el) el.setAttribute("href", code); }}
                            draggable
                            onClick={(e) => {
                              e.preventDefault();
                              flash(isZh ? "请将按钮直接拖到浏览器书签栏，或点击右侧复制" : "Drag this button to your browser bookmarks bar, or click Copy");
                            }}
                            className="as-btn-primary inline-flex cursor-grab items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium active:cursor-grabbing"
                          >
                            <Icon className="h-3.5 w-3.5" weight="duotone" />
                            <span>{label}</span>
                          </a>
                          <p className="mt-1.5 text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{desc}</p>
                        </div>
                        <button
                          type="button"
                          data-testid={`settings-copy-clip-${kind}`}
                          onClick={() => {
                            void copyTextNative(code);
                            setCopiedClipKind(kind);
                            flash(isZh ? "已复制书签代码" : "Bookmarklet copied");
                            window.setTimeout(() => setCopiedClipKind((cur) => (cur === kind ? null : cur)), 2000);
                          }}
                          className="as-btn-ghost inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                        >
                          {copied ? <Check className="h-3.5 w-3.5" weight="bold" style={{ color: "var(--as-sage)" }} /> : <Copy className="h-3.5 w-3.5" />}
                          <span>{copied ? (isZh ? "已复制" : "Copied") : (isZh ? "复制" : "Copy")}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>

                <ol className="mt-3.5 space-y-1 text-[11.5px] leading-relaxed" style={{ color: "var(--as-ink-secondary)" }}>
                  <li>{isZh ? "1. 把上方按钮拖进浏览器书签栏（或点「复制」，在浏览器新建书签并把代码贴入网址栏）。" : "1. Drag either button to your browser bookmarks bar (or click Copy and paste into a new bookmark URL)."}</li>
                  <li>{isZh ? "2. 逛到好文章或常用网站时点一下书签，All Set 会自动接住并收好。" : "2. Click the bookmark on any page to send it straight into All Set."}</li>
                </ol>
              </section>
            );
          })()}
        </div>
      )}

      {/* About & Updates */}
      {activeTab === "about" && (
        <div className="space-y-5">
          <section className="as-card rounded-2xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <img src="/app-icon.png" alt="All Set" className="h-12 w-12 shrink-0 rounded-2xl object-cover shadow-sm" />
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold tracking-tight">All Set</h3>
                    <span className="tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}>
                      v{appInfo?.version ?? "0.2.0"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs" style={{ color: "var(--as-ink-muted)" }}>
                    {isZh ? "本地优先的个人日程、任务、习惯与知识空间 · MITNC-1.0" : "Local-first planner, habits, notes & feeds · MITNC-1.0"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                data-testid="settings-check-update-btn"
                disabled={checkingUpdate}
                onClick={async () => {
                  setCheckingUpdate(true);
                  try {
                    const info = await checkAppUpdate();
                    setUpdateResult(info);
                    onUpdateFound?.(info);
                    flash(
                      info.error
                        ? (isZh ? `检查失败：${info.error}` : `Check failed: ${info.error}`)
                        : info.hasUpdate
                          ? (isZh ? `发现新版本 v${info.latestVersion}` : `Update available: v${info.latestVersion}`)
                          : (isZh ? `当前已是最新版本 (v${info.currentVersion})` : `Up to date (v${info.currentVersion})`)
                    );
                  } finally {
                    setCheckingUpdate(false);
                  }
                }}
                className="as-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium disabled:opacity-50"
              >
                <ArrowsClockwise className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} weight="bold" />
                <span>{checkingUpdate ? (isZh ? "正在检查..." : "Checking...") : (isZh ? "检查更新" : "Check for Updates")}</span>
              </button>
            </div>

            {updateResult && (
              <div
                data-testid="settings-update-status"
                className="mt-4 rounded-xl border p-4 text-xs"
                style={
                  updateResult.error
                    ? { backgroundColor: "var(--as-warm-soft)", borderColor: "var(--as-warm-border)", color: "var(--as-warm)" }
                    : updateResult.hasUpdate
                      ? { backgroundColor: "var(--as-accent-soft)", borderColor: "var(--as-accent-border)", color: "var(--as-ink)" }
                      : { backgroundColor: "var(--as-sage-soft)", borderColor: "color-mix(in oklab, var(--as-sage) 32%, transparent)", color: "var(--as-ink)" }
                }
              >
                {updateResult.error ? (
                  <div>{isZh ? `无法连接 GitHub Releases：${updateResult.error}` : `Could not reach GitHub Releases: ${updateResult.error}`}</div>
                ) : updateResult.hasUpdate ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold" style={{ color: "var(--as-accent-text, var(--as-accent))" }}>
                          {isZh ? `发现新版本 v${updateResult.latestVersion}（当前 v${updateResult.currentVersion}）` : `New version v${updateResult.latestVersion} available`}
                        </div>
                        {updateResult.notes && <p className="mt-1 whitespace-pre-wrap text-[11.5px]" style={{ color: "var(--as-ink-secondary)" }}>{updateResult.notes}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {updateResult.canAutoInstall && (
                          <button
                            type="button"
                            data-testid="settings-install-update-btn"
                            disabled={installingUpdate}
                            onClick={async () => {
                              setInstallingUpdate(true);
                              setDownloadProgress({ phase: "started", downloadedBytes: 0, percent: 0 });
                              const res = await downloadAndInstallUpdate(setDownloadProgress);
                              if (!res.ok) {
                                setInstallingUpdate(false);
                                setDownloadProgress(null);
                                flash(isZh ? `自动更新失败：${res.error}` : `Update failed: ${res.error}`);
                              }
                            }}
                            className="as-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium disabled:opacity-55"
                          >
                            <DownloadSimple className="h-3.5 w-3.5" weight="bold" />
                            <span>
                              {installingUpdate
                                ? (downloadProgress?.phase === "installing" || downloadProgress?.phase === "relaunching"
                                    ? (isZh ? "正在安装并重启..." : "Installing & restarting...")
                                    : downloadProgress?.percent !== undefined
                                      ? (isZh ? `下载中 ${downloadProgress.percent}%` : `Downloading ${downloadProgress.percent}%`)
                                      : (isZh ? "正在下载..." : "Downloading..."))
                                : (isZh ? "立即更新并重启" : "Update & Restart")}
                            </span>
                          </button>
                        )}
                        <a
                          href={updateResult.releaseUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => {
                            if (isTauriRuntime()) {
                              e.preventDefault();
                              void openExternalUrl(updateResult.releaseUrl);
                            }
                          }}
                          className={`${updateResult.canAutoInstall ? "as-btn-ghost" : "as-btn-primary"} inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium`}
                        >
                          <ArrowSquareOut className="h-3.5 w-3.5" weight="bold" />
                          <span>{updateResult.canAutoInstall ? (isZh ? "手动下载" : "Manual") : (isZh ? "下载新版本" : "Download Update")}</span>
                        </a>
                      </div>
                    </div>
                    {installingUpdate && downloadProgress && (
                      <div className="space-y-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--as-surface-subtle)" }}>
                          <div
                            className="h-full rounded-full transition-all duration-150"
                            style={{ width: `${downloadProgress.percent ?? 15}%`, backgroundColor: "var(--as-accent)" }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] tabular-nums" style={{ color: "var(--as-ink-muted)" }}>
                          <span>
                            {downloadProgress.phase === "relaunching"
                              ? (isZh ? "校验签名通过，正在重启应用…" : "Signature verified, relaunching…")
                              : downloadProgress.phase === "installing"
                                ? (isZh ? "下载完成，正在安装更新…" : "Installing update…")
                                : (isZh ? "正在下载已签名更新包…" : "Downloading signed update…")}
                          </span>
                          {downloadProgress.percent !== undefined && <span>{downloadProgress.percent}%</span>}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 font-medium" style={{ color: "var(--as-sage)" }}>
                    <Check className="h-4 w-4 shrink-0" weight="bold" />
                    <span>{isZh ? `当前已是最新版本 (v${updateResult.currentVersion})` : `You're up to date (v${updateResult.currentVersion})`}</span>
                  </div>
                )}
              </div>
            )}

            <div className="mt-5 space-y-3 border-t pt-4" style={{ borderColor: "var(--as-hairline)" }}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium">{t("autoUpdateLabel")}</div>
                  <div className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "应用启动时自动检查 GitHub Releases（Ed25519 签名校验），有新版可直接应用内下载并重启升级" : "Auto-check signed GitHub Releases on launch with one-click in-app update"}</div>
                </div>
                <button
                  type="button"
                  onClick={() => store.updateSettings({ autoCheckUpdate: !(settings.autoCheckUpdate ?? true) })}
                  style={onOffStyle(settings.autoCheckUpdate ?? true)}
                  className="rounded-xl px-3 py-1 text-xs font-semibold"
                >
                  {(settings.autoCheckUpdate ?? true) ? "ON" : "OFF"}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs" style={{ borderColor: "var(--as-hairline)" }}>
                <span style={{ color: "var(--as-ink-muted)" }}>{isZh ? "发行版与源码仓库" : "Releases & Source Repository"}</span>
                <a
                  href="https://github.com/T-Bye/all-set/releases"
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => {
                    if (isTauriRuntime()) {
                      e.preventDefault();
                      void openExternalUrl("https://github.com/T-Bye/all-set/releases");
                    }
                  }}
                  className="inline-flex items-center gap-1 font-medium hover:underline"
                  style={{ color: "var(--as-accent-text, var(--as-accent))" }}
                >
                  <span>github.com/T-Bye/all-set/releases</span>
                  <ArrowSquareOut className="h-3.5 w-3.5" weight="bold" />
                </a>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
