import { useEffect, useState } from "react";
import { ArrowUpCircle, Moon, Plus, RotateCcw, Sparkles, Sun, X } from "lucide-react";
import { Sidebar } from "@app/components/Sidebar";
import { ReminderToastStack } from "@app/components/ReminderToastStack";
import { FocusCompleteCard, FocusHeaderPill } from "@app/components/FocusControls";
import { TodayView } from "@features/today/TodayView";
import { CalendarView } from "@features/calendar/CalendarView";
import { TasksView } from "@features/tasks/TasksView";
import { HabitsView } from "@features/habits/HabitsView";
import { NotesView } from "@features/notes/NotesView";
import { RssView } from "@features/rss/RssView";
import { VaultView } from "@features/vault/VaultView";
import { QuickLauncher } from "@features/quick-launcher/QuickLauncher";
import { AiDrawer } from "@features/ai-assistant/AiDrawer";
import { SettingsView } from "@features/settings/SettingsView";
import { useWorkspace } from "@shared/stores/useWorkspace";
import { useReminders } from "@shared/reminders/useReminders";
import { useFocusTimer } from "@shared/focus/useFocusTimer";
import {
  checkAppUpdate,
  getLocalSecrets,
  listenQuickCapture,
  runCloudSync,
  runFolderSync,
  runWebdavSync,
  type AppUpdateInfo,
} from "@shared/api/tauriBridge";
import type { I18nKey } from "@shared/i18n";
import type { NavTab } from "@shared/types/workspace";

const TAB_TITLE_KEYS: Record<NavTab, I18nKey> = {
  today: "navToday",
  calendar: "navCalendar",
  tasks: "navTasks",
  habits: "navHabits",
  notes: "navNotes",
  rss: "navRss",
  vault: "navVault",
  settings: "navSettings",
};

export default function App() {
  const store = useWorkspace();
  const reminders = useReminders(store);
  const focus = useFocusTimer(store);
  const { t } = store;
  const [activeTab, setActiveTab] = useState<NavTab>("today");
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [quickTaskInput, setQuickTaskInput] = useState("");
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [updateBanner, setUpdateBanner] = useState<AppUpdateInfo | null>(null);

  // Real startup update check when autoCheckUpdate is enabled
  useEffect(() => {
    if (!store.ready || store.settings.autoCheckUpdate === false) return;
    let cancelled = false;
    void checkAppUpdate().then((info) => {
      if (!cancelled && info.hasUpdate) {
        setUpdateBanner(info);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [store.ready, store.settings.autoCheckUpdate]);

  // Real periodic auto-sync scheduler (WebDAV / Sync Folder / Self-Hosted Cloud)
  useEffect(() => {
    const syncCfg = store.settings.sync;
    if (!store.ready || !syncCfg || syncCfg.channel === "local") return;
    const mins = Math.max(1, syncCfg.autoSyncMinutes || 5);
    const interval = window.setInterval(async () => {
      const secrets = await getLocalSecrets();
      const keepCopy = false;
      let res;
      if (syncCfg.channel === "webdav" && syncCfg.endpoint) {
        res = await runWebdavSync({
          snapshot: store.workspace,
          endpoint: syncCfg.endpoint,
          username: syncCfg.username,
          password: secrets.webdav_password ?? "",
          keepCopy,
        });
      } else if (syncCfg.channel === "folder" && syncCfg.folderPath) {
        res = await runFolderSync({
          snapshot: store.workspace,
          folderPath: syncCfg.folderPath,
          keepCopy,
        });
      } else if (syncCfg.channel === "cloud" && syncCfg.endpoint) {
        res = await runCloudSync({
          snapshot: store.workspace,
          endpoint: syncCfg.endpoint,
          token: secrets.cloud_token ?? "",
        });
      }
      if (res?.merged) {
        store.replaceWorkspace(res.merged);
      }
      if (res?.ok) {
        store.updateSettings({
          sync: { ...syncCfg, lastSyncedAt: new Date().toLocaleTimeString() },
        });
      }
    }, mins * 60_000);
    return () => window.clearInterval(interval);
  }, [store.ready, store.settings.sync]);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void listenQuickCapture(() => setLauncherOpen(true)).then((fn) => {
      cleanup = fn;
    });
    return () => cleanup?.();
  }, []);

  useEffect(() => {
    const openCount = store.workspace.tasks.filter((x) => !x.completed).length;
    const tabLabel = t(TAB_TITLE_KEYS[activeTab]);
    document.title =
      activeTab === "today" && openCount > 0
        ? `${tabLabel} (${openCount}) · All Set`
        : `${tabLabel} · All Set`;
  }, [activeTab, store.workspace.tasks, t]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") ||
        (e.altKey && e.code === "Space")
      ) {
        e.preventDefault();
        setLauncherOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setLauncherOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleOpenNote = (noteId: string) => {
    setActiveNoteId(noteId);
    setActiveTab("notes");
  };

  const handleQuickAdd = () => {
    if (!quickTaskInput.trim()) return;
    store.addTask({ title: quickTaskInput.trim(), priority: "medium" });
    setQuickTaskInput("");
  };

  const toggleTheme = () => {
    store.updateSettings({
      theme: store.settings.theme === "dark" ? "light" : "dark",
    });
  };

  return (
    <div className="as-canvas flex h-screen w-screen overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        store={store}
        onOpenLauncher={() => setLauncherOpen(true)}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Feather-light floating top bar */}
        <header
          className="flex h-[52px] shrink-0 items-center justify-between gap-4 border-b px-7 backdrop-blur-md"
          style={{
            backgroundColor:
              "color-mix(in oklab, var(--as-bg) 84%, var(--as-surface))",
            borderColor: "var(--as-hairline)",
          }}
        >
          <h2 className="truncate text-[14px] font-semibold tracking-[-0.015em]">
            {t(TAB_TITLE_KEYS[activeTab])}
          </h2>

          <div className="flex items-center gap-2">
            <FocusHeaderPill focus={focus} locale={store.locale} />
            {updateBanner && (
              <a
                href={updateBanner.releaseUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition hover:opacity-90"
                style={{
                  backgroundColor: "var(--as-accent-soft)",
                  color: "var(--as-accent)",
                }}
              >
                <ArrowUpCircle className="h-3.5 w-3.5" />
                <span>v{updateBanner.latestVersion}</span>
              </a>
            )}
            {/* Unified command-pill quick capture */}
            <div
              className="hidden h-8 items-center gap-1.5 rounded-full border px-3 transition focus-within:border-[var(--as-accent)] md:flex"
              style={{
                backgroundColor: "var(--as-surface)",
                borderColor: "var(--as-hairline)",
              }}
            >
              <Plus
                className="h-3.5 w-3.5 shrink-0"
                strokeWidth={1.8}
                style={{ color: "var(--as-ink-muted)" }}
              />
              <input
                data-testid="header-quick-task-input"
                value={quickTaskInput}
                onChange={(e) => setQuickTaskInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleQuickAdd()}
                placeholder={t("quickAddPlaceholder")}
                className="w-44 bg-transparent text-[12.5px] outline-none placeholder:text-[var(--as-ink-muted)]"
              />
              {quickTaskInput.trim() && (
                <button
                  type="button"
                  data-testid="header-quick-task-btn"
                  onClick={handleQuickAdd}
                  className="as-btn-primary rounded-full px-2 py-0.5 text-[11px] font-medium"
                >
                  {t("add")}
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="header-theme-btn"
              onClick={toggleTheme}
              title={t("switchThemeTitle")}
              className="as-icon-btn flex h-8 w-8 items-center justify-center rounded-full"
            >
              {store.settings.theme === "dark" ? (
                <Sun className="h-[15px] w-[15px]" strokeWidth={1.75} />
              ) : (
                <Moon className="h-[15px] w-[15px]" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              data-testid="header-ai-btn"
              onClick={() => setAiOpen(true)}
              style={{
                backgroundColor: "var(--as-surface)",
                borderColor: "var(--as-hairline)",
                color: "var(--as-ink)",
              }}
              className="flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium shadow-2xs transition hover:border-[var(--as-border-strong)] hover:bg-[var(--as-surface-subtle)]"
            >
              <Sparkles
                className="h-3.5 w-3.5"
                strokeWidth={1.8}
                style={{ color: "var(--as-accent)" }}
              />
              <span>{t("aiAssistant")}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-7 py-6">
          <div className="mx-auto h-full w-full max-w-[1440px]">
            {activeTab === "today" && (
              <TodayView
                store={store}
                onNavigate={setActiveTab}
                onOpenNote={handleOpenNote}
                onStartFocus={(task) =>
                  focus.startFocus({ taskId: task.id, taskTitle: task.title })
                }
                activeFocusTaskId={focus.session?.taskId}
                todayFocusMinutes={focus.todayFocusMinutes}
              />
            )}
            {activeTab === "calendar" && (
              <CalendarView
                store={store}
                onOpenNote={handleOpenNote}
                onNavigate={setActiveTab}
              />
            )}
            {activeTab === "tasks" && (
              <TasksView
                store={store}
                onOpenNote={handleOpenNote}
                onStartFocus={(task) =>
                  focus.startFocus({ taskId: task.id, taskTitle: task.title })
                }
                activeFocusTaskId={focus.session?.taskId}
              />
            )}
            {activeTab === "habits" && <HabitsView store={store} />}
            {activeTab === "notes" && (
              <NotesView
                store={store}
                activeNoteId={activeNoteId}
                onSelectNote={setActiveNoteId}
                onNavigate={setActiveTab}
              />
            )}
            {activeTab === "rss" && (
              <RssView store={store} onOpenNote={handleOpenNote} />
            )}
            {activeTab === "vault" && <VaultView store={store} />}
            {activeTab === "settings" && (
              <SettingsView
                store={store}
                onTriggerTestReminder={reminders.triggerTestReminder}
              />
            )}
          </div>
        </main>
      </div>

      <ReminderToastStack
        reminders={reminders.activeReminders}
        locale={store.locale}
        onDismiss={reminders.dismissReminder}
        onSnooze={reminders.snoozeReminder}
        onCompleteTask={(taskId) => store.updateTask(taskId, { completed: true })}
        onNavigate={setActiveTab}
      />

      <FocusCompleteCard
        focus={focus}
        locale={store.locale}
        onCompleteTask={(taskId) => store.updateTask(taskId, { completed: true })}
      />

      <QuickLauncher
        open={launcherOpen}
        onClose={() => setLauncherOpen(false)}
        store={store}
        onNavigate={setActiveTab}
        onOpenNote={handleOpenNote}
        onOpenAi={() => setAiOpen(true)}
      />

      <AiDrawer
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        store={store}
        onOpenSettings={() => {
          setAiOpen(false);
          setActiveTab("settings");
        }}
      />

      {/* Global Undo Delete Toast */}
      {store.undoNotice && (
        <div
          data-testid="undo-toast"
          className="as-sheet fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full px-4 py-2 text-xs"
          style={{ boxShadow: "var(--as-shadow-float)" }}
        >
          <span style={{ color: "var(--as-ink-secondary)" }}>
            {store.locale === "zh-CN"
              ? `已删除「${store.undoNotice.label}」`
              : `Deleted "${store.undoNotice.label}"`}
          </span>
          <button
            type="button"
            onClick={store.performUndo}
            className="inline-flex items-center gap-1 font-semibold hover:underline"
            style={{ color: "var(--as-accent)" }}
          >
            <RotateCcw className="h-3 w-3" />
            <span>{store.locale === "zh-CN" ? "撤回" : "Undo"}</span>
          </button>
          <button
            type="button"
            onClick={store.dismissUndo}
            className="as-icon-btn rounded-full p-0.5"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}
