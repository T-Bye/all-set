import { useEffect, useState } from "react";
import { Moon, Plus, Sparkles, Sun } from "lucide-react";
import { Sidebar } from "@app/components/Sidebar";
import { MiniTrayPanel } from "@app/components/MiniTrayPanel";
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
import { listenQuickCapture } from "@shared/api/tauriBridge";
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
  const { t } = store;
  const [activeTab, setActiveTab] = useState<NavTab>("today");
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [quickTaskInput, setQuickTaskInput] = useState("");
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [miniTrayOpen, setMiniTrayOpen] = useState(false);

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
    const isZh = store.locale === "zh-CN";
    if (activeTab === "today") {
      document.title = isZh
        ? `${tabLabel} (${openCount} 待办) · All Set — 日程、任务与笔记工作台`
        : `${tabLabel} (${openCount} open) · All Set — Local-First Workspace`;
    } else {
      document.title = isZh
        ? `${tabLabel} · All Set — 本地优先效率工作台`
        : `${tabLabel} · All Set — Local-First Workspace`;
    }
  }, [activeTab, store.workspace.tasks, store.locale, t]);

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
        onToggleMiniTray={() => setMiniTrayOpen((v) => !v)}
        miniTrayOpen={miniTrayOpen}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Feather-light floating top bar */}
        <header
          className="flex h-[52px] shrink-0 items-center justify-between gap-4 border-b px-7"
          style={{
            backgroundColor:
              "color-mix(in oklab, var(--as-bg) 86%, var(--as-surface))",
            borderColor: "var(--as-hairline)",
          }}
        >
          <h2 className="truncate text-[14px] font-semibold tracking-[-0.015em]">
            {t(TAB_TITLE_KEYS[activeTab])}
          </h2>

          <div className="flex items-center gap-2">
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
          {activeTab === "today" && (
            <TodayView
              store={store}
              onNavigate={setActiveTab}
              onOpenNote={handleOpenNote}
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
            <TasksView store={store} onOpenNote={handleOpenNote} />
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
          {activeTab === "settings" && <SettingsView store={store} />}
        </main>
      </div>

      <QuickLauncher
        open={launcherOpen}
        onClose={() => setLauncherOpen(false)}
        store={store}
        onNavigate={setActiveTab}
        onOpenNote={handleOpenNote}
        onOpenAi={() => setAiOpen(true)}
        onToggleMiniTray={() => setMiniTrayOpen((v) => !v)}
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

      <MiniTrayPanel
        open={miniTrayOpen}
        onClose={() => setMiniTrayOpen(false)}
        store={store}
      />
    </div>
  );
}
