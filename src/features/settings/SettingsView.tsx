import { useRef, useState } from "react";
import {
  Bot,
  Calendar,
  Check,
  Cloud,
  Download,
  FolderSync,
  Globe,
  HardDrive,
  Languages,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import {
  exportEventsToICS,
  runCloudSync,
  runFolderSync,
  runWebdavSync,
} from "@shared/api/tauriBridge";
import { COLOR_PALETTES } from "@shared/theme/palettes";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type {
  Locale,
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
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [webdavPassword, setWebdavPassword] = useState("");
  const [cloudToken, setCloudToken] = useState("");
  const [syncing, setSyncing] = useState(false);
  const jsonFileRef = useRef<HTMLInputElement | null>(null);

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
          id: createId("mcp"),
          name: mcpName.trim(),
          command: mcpCmd.trim(),
          enabled: true,
        },
      ],
    });
    setMcpName("");
    setMcpCmd("");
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
    const blob = new Blob([JSON.stringify(workspace, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "all-set-backup.json";
    a.click();
    URL.revokeObjectURL(url);
    flash(isZh ? "已导出备份" : "Backup exported");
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
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
              <h3 className="text-sm font-semibold">MCP</h3>
            </div>
            <div className="mt-3 space-y-2">
              {settings.mcpServers.map((srv) => (
                <div
                  key={srv.id}
                  className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2"
                  style={{ borderColor: "var(--as-border)" }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{srv.name}</div>
                    <div
                      className="truncate font-mono text-[11px]"
                      style={{ color: "var(--as-ink-muted)" }}
                    >
                      {srv.command}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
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
                      className="rounded-lg px-2.5 py-1 text-[11px] font-medium"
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
              ))}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <input
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
                placeholder={isZh ? "名称" : "Name"}
                className="as-input w-36 rounded-xl px-3 py-1.5 text-xs"
              />
              <input
                value={mcpCmd}
                onChange={(e) => setMcpCmd(e.target.value)}
                placeholder={isZh ? "启动命令" : "Command"}
                className="as-input flex-1 rounded-xl px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleAddMcp}
                className="as-btn-primary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t("add")}</span>
              </button>
            </div>
          </section>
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
                  onChange={(e) => setWebdavPassword(e.target.value)}
                  placeholder={isZh ? "应用密码" : "App Password"}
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
                  onChange={(e) => setCloudToken(e.target.value)}
                  placeholder={isZh ? "同步令牌" : "Sync Token"}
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
                <select
                  value={syncCfg.conflictPolicy}
                  onChange={(e) =>
                    store.updateSettings({
                      sync: {
                        ...syncCfg,
                        conflictPolicy: e.target.value as SyncConflictPolicy,
                      },
                    })
                  }
                  className="as-input rounded-lg px-2.5 py-1 text-xs"
                >
                  <option value="keep_copy">{t("syncConflictKeepCopy")}</option>
                  <option value="lww">{t("syncConflictLww")}</option>
                </select>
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
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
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
                    {isZh ? "确认" : "Confirm"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="as-btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t("resetDemoBtn")}</span>
                </button>
              )}
            </div>

            <div
              className="mt-4 border-t pt-3 text-[11px]"
              style={{ borderColor: "var(--as-border)", color: "var(--as-ink-muted)" }}
            >
              All Set v{appInfo?.version ?? "0.2.0"} · MITNC-1.0 (MIT + NO CLAUDE)
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
