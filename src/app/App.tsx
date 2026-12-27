import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ArrowCircleUp, ArrowCounterClockwise, CheckCircle, CornersIn, List, Minus, Moon, Plus, Square, Sun, X } from "@phosphor-icons/react";
import { AiSpriteIcon } from "@shared/components/UiPrimitives";
import { Sidebar } from "@app/components/Sidebar";
import { ReminderToastStack } from "@app/components/ReminderToastStack";
import { FocusCompleteCard, FocusHeaderPill } from "@app/components/FocusControls";
import { WelcomeModal } from "@app/components/WelcomeModal";
import { TodayView } from "@features/today/TodayView";
import { useWorkspace } from "@shared/stores/useWorkspace";
import { useReminders } from "@shared/reminders/useReminders";
import { formatFocusClock, useFocusTimer } from "@shared/focus/useFocusTimer";
import {
  checkAppUpdate, clipWebpageUrl, closeWindow, consumePendingDeepLink, getLocalSecrets, isTauriRuntime, isWindowMaximized,
  listenDeepLink, listenOpenUpdates, listenQuickCapture, listenTrayNavigate, listenTrayStartFocus,
  minimizeWindow, runCloudSync, runFolderSync, runWebdavSync, setCloseToTray,
  toggleMaximizeWindow, updateTrayStatus, type AppUpdateInfo,
} from "@shared/api/tauriBridge";
import type { I18nKey } from "@shared/i18n";
import type { NavTab, NoteBlock } from "@shared/types/workspace";
import type { VaultTab } from "@features/vault/VaultView";
import { createId, getTodayISO } from "@shared/utils/date";
import { parseNaturalInput } from "@shared/utils/naturalInput";
import { eventOccursOnDate, selectTodayTasks } from "@shared/utils/recurrence";

// Code-split secondary views for faster initial startup & smaller main chunk
const CalendarView = lazy(() => import("@features/calendar/CalendarView").then((m) => ({ default: m.CalendarView })));
const TasksView = lazy(() => import("@features/tasks/TasksView").then((m) => ({ default: m.TasksView })));
const HabitsView = lazy(() => import("@features/habits/HabitsView").then((m) => ({ default: m.HabitsView })));
const NotesView = lazy(() => import("@features/notes/NotesView").then((m) => ({ default: m.NotesView })));
const VaultView = lazy(() => import("@features/vault/VaultView").then((m) => ({ default: m.VaultView })));
const SettingsView = lazy(() => import("@features/settings/SettingsView").then((m) => ({ default: m.SettingsView })));
const QuickLauncher = lazy(() => import("@features/quick-launcher/QuickLauncher").then((m) => ({ default: m.QuickLauncher })));
const AiDrawer = lazy(() => import("@features/ai-assistant/AiDrawer").then((m) => ({ default: m.AiDrawer })));

const TAB_TITLE_KEYS: Record<NavTab, I18nKey> = {
  today: "navToday", calendar: "navCalendar", tasks: "navTasks", habits: "navHabits",
  notes: "navNotes", rss: "navRss", vault: "navVault", settings: "navSettings",
};

export default function App() {
  const store = useWorkspace();
  const reminders = useReminders(store);
  const focus = useFocusTimer(store);
  const { t } = store;
  const [activeTab, setActiveTab] = useState<NavTab>("today");
  const [vaultInitialTab, setVaultInitialTab] = useState<VaultTab>("bookmarks");
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [quickTaskInput, setQuickTaskInput] = useState("");
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [updateBanner, setUpdateBanner] = useState<AppUpdateInfo | null>(null);
  const [settingsTab, setSettingsTab] = useState<"appearance" | "reminders" | "ai_mcp" | "sync_data" | "about">("appearance");
  const [maximized, setMaximized] = useState(false);
  const [appToast, setAppToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastDeepLinkRef = useRef<{ url: string; at: number }>({ url: "", at: 0 });
  const isDesktop = isTauriRuntime();

  const showAppToast = useCallback((msg: string) => {
    setAppToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setAppToast(null);
    }, 3400);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    void isWindowMaximized().then(setMaximized);
    const onResize = () => void isWindowMaximized().then(setMaximized);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [isDesktop]);

  useEffect(() => {
    if (!store.ready || store.settings.autoCheckUpdate === false) return;
    let cancelled = false;
    void checkAppUpdate().then((info) => { if (!cancelled && info.hasUpdate) setUpdateBanner(info); });
    return () => { cancelled = true; };
  }, [store.ready, store.settings.autoCheckUpdate]);

  useEffect(() => {
    const syncCfg = store.settings.sync;
    if (!store.ready || !syncCfg || syncCfg.channel === "local") return;
    const interval = window.setInterval(async () => {
      const secrets = await getLocalSecrets();
      let res;
      if (syncCfg.channel === "webdav" && syncCfg.endpoint) {
        res = await runWebdavSync({ snapshot: store.workspace, endpoint: syncCfg.endpoint, username: syncCfg.username, password: secrets.webdav_password ?? "", keepCopy: false });
      } else if (syncCfg.channel === "folder" && syncCfg.folderPath) {
        res = await runFolderSync({ snapshot: store.workspace, folderPath: syncCfg.folderPath, keepCopy: false });
      } else if (syncCfg.channel === "cloud" && syncCfg.endpoint) {
        res = await runCloudSync({ snapshot: store.workspace, endpoint: syncCfg.endpoint, token: secrets.cloud_token ?? "" });
      }
      if (res?.merged) store.replaceWorkspace(res.merged);
      if (res?.ok) store.updateSettings({ sync: { ...syncCfg, lastSyncedAt: new Date().toLocaleTimeString() } });
    }, Math.max(1, syncCfg.autoSyncMinutes || 5) * 60_000);
    return () => window.clearInterval(interval);
  }, [store.ready, store.settings.sync]);

  useEffect(() => {
    let cleanupQuick: (() => void) | undefined;
    let cleanupUpdate: (() => void) | undefined;
    let cleanupNav: (() => void) | undefined;
    let cleanupFocus: (() => void) | undefined;
    void listenQuickCapture(() => setLauncherOpen(true)).then((fn) => { cleanupQuick = fn; });
    void listenOpenUpdates(() => { setSettingsTab("about"); setActiveTab("settings"); }).then((fn) => { cleanupUpdate = fn; });
    void listenTrayNavigate((tab) => {
      if (tab === "rss") {
        setVaultInitialTab("rss");
        setActiveTab("vault");
      } else {
        if (tab === "vault") setVaultInitialTab("bookmarks");
        setActiveTab(tab);
      }
    }).then((fn) => { cleanupNav = fn; });
    void listenTrayStartFocus((mins) => {
      focus.startFocus({ taskTitle: store.locale === "zh-CN" ? "深度专注" : "Deep Focus", mode: "countdown", minutes: mins });
    }).then((fn) => { cleanupFocus = fn; });
    return () => { cleanupQuick?.(); cleanupUpdate?.(); cleanupNav?.(); cleanupFocus?.(); };
  }, [focus.startFocus, store.locale]);

  useEffect(() => {
    if (!store.ready) return;
    void setCloseToTray(store.settings.closeToTray ?? true);
  }, [store.ready, store.settings.closeToTray]);

  useEffect(() => {
    const today = getTodayISO();
    const openCount = selectTodayTasks(store.workspace.tasks, today).filter((x) => !x.completed).length;
    const todayEventCount = store.workspace.events.filter((ev) => eventOccursOnDate(ev, today)).length;
    const tabLabel = t(TAB_TITLE_KEYS[activeTab]);
    document.title = activeTab === "today" && openCount > 0 ? `${tabLabel} (${openCount}) · All Set` : `${tabLabel} · All Set`;

    if (isDesktop) {
      const isZh = store.locale === "zh-CN";
      const trayTip = focus.session
        ? isZh
          ? `All Set · ${focus.session.mode === "break" ? "小憩" : "专注中"} ${formatFocusClock(focus.session.seconds)} — ${focus.session.taskTitle}`
          : `All Set · ${focus.session.mode === "break" ? "Break" : "Focus"} ${formatFocusClock(focus.session.seconds)} — ${focus.session.taskTitle}`
        : isZh
          ? `All Set · 今日剩余 ${openCount} 项待办 · ${todayEventCount} 个日程`
          : `All Set · ${openCount} tasks left · ${todayEventCount} events`;
      void updateTrayStatus(trayTip);
    }
  }, [activeTab, store.workspace.tasks, store.workspace.events, store.locale, t, isDesktop, focus.session?.seconds, focus.session?.mode, focus.session?.taskTitle]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") || (e.altKey && e.code === "Space")) {
        e.preventDefault();
        setLauncherOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setLauncherOpen(false);
        setAiOpen(false);
        setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleNavigate = (tab: NavTab) => {
    if (tab === "rss") {
      setVaultInitialTab("rss");
      setActiveTab("vault");
      return;
    }
    if (tab === "settings" && activeTab !== "settings") {
      setSettingsTab("appearance");
    }
    if (tab === "vault" && activeTab !== "vault") {
      setVaultInitialTab("bookmarks");
    }
    setActiveTab(tab);
  };

  const handleDeepLink = useCallback(async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    const nowMs = Date.now();
    if (lastDeepLinkRef.current.url === trimmed && nowMs - lastDeepLinkRef.current.at < 2000) return;
    lastDeepLinkRef.current = { url: trimmed, at: nowMs };

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return;
    }
    if (parsed.protocol.toLowerCase() !== "allset:") return;

    const isZh = store.locale === "zh-CN";
    const action = (parsed.hostname || parsed.pathname.replace(/^\/+/, "")).toLowerCase();
    const params = parsed.searchParams;

    if (action === "clip") {
      const targetUrl = (params.get("url") ?? "").trim();
      if (!targetUrl) return;
      const titleParam = (params.get("title") ?? "").trim();
      const target = (params.get("target") ?? "note").trim().toLowerCase();
      if (target === "bookmark") {
        const bm = store.addBookmark({
          title: titleParam,
          url: targetUrl,
          category: isZh ? "浏览器剪藏" : "Web Clips",
          pinned: false,
        });
        setVaultInitialTab("bookmarks");
        setActiveTab("vault");
        showAppToast(isZh ? `已收藏网站「${bm.title}」` : `Saved bookmark "${bm.title}"`);
        return;
      }
      let pageUrl = targetUrl;
      let finalTitle = titleParam || targetUrl;
      let description = "";
      let paragraphs: string[] = [];
      try {
        const clipped = await clipWebpageUrl(targetUrl);
        pageUrl = clipped.page.url || targetUrl;
        finalTitle = titleParam || clipped.page.title || pageUrl;
        description = clipped.page.description ?? "";
        paragraphs = clipped.page.paragraphs ?? [];
      } catch {
        // Fallback to clean link-only note when fetching fails
      }
      const blocks: NoteBlock[] = [
        { id: createId("b"), blockType: "h1", content: finalTitle },
        { id: createId("b"), blockType: "callout", content: `${isZh ? "网页来源" : "Source"}：[${pageUrl}](${pageUrl}) · ${getTodayISO()}` },
        ...(description ? [{ id: createId("b"), blockType: "quote" as const, content: description }] : []),
        ...paragraphs.map((p) => ({ id: createId("b"), blockType: "paragraph" as const, content: p })),
        { id: createId("b"), blockType: "todo", content: isZh ? "整理网页重点并跟进下一步行动" : "Review clipped highlights", checked: false },
      ];
      const created = store.createNoteWithBlocks(finalTitle, "🌐", blocks, pageUrl);
      setActiveNoteId(created.id);
      setActiveTab("notes");
      showAppToast(isZh ? `已剪藏为笔记「${created.title}」` : `Clipped to note "${created.title}"`);
      return;
    }

    if (action === "task") {
      const rawTitle = (params.get("title") ?? params.get("text") ?? params.get("q") ?? "").trim();
      if (!rawTitle) {
        setLauncherOpen(true);
        return;
      }
      const parsedNl = parseNaturalInput(rawTitle);
      if (parsedNl.suggestedKind === "event" && parsedNl.startTime && parsedNl.endTime) {
        store.addEvent({
          title: parsedNl.title,
          date: parsedNl.dueDate ?? getTodayISO(),
          startTime: parsedNl.startTime,
          endTime: parsedNl.endTime,
          color: parsedNl.priority === "high" ? "rose" : "indigo",
          linkedTaskIds: [],
          linkedNoteIds: [],
        });
        setActiveTab("today");
        showAppToast(isZh ? `已排入日程「${parsedNl.title}」(${parsedNl.startTime})` : `Scheduled "${parsedNl.title}" (${parsedNl.startTime})`);
      } else {
        store.addTask({
          title: parsedNl.title,
          dueDate: parsedNl.dueDate ?? getTodayISO(),
          scheduledTime: parsedNl.startTime,
          priority: parsedNl.priority ?? "medium",
          tags: parsedNl.tags.length > 0 ? parsedNl.tags : undefined,
        });
        setActiveTab("today");
        showAppToast(isZh ? `已记下待办「${parsedNl.title}」` : `Added task "${parsedNl.title}"`);
      }
      return;
    }

    if (action === "quick") {
      setLauncherOpen(true);
      return;
    }

    const viewCandidate = (action === "open" ? (params.get("view") ?? params.get("tab") ?? "") : action).trim().toLowerCase();
    const validTabs: NavTab[] = ["today", "calendar", "tasks", "habits", "notes", "rss", "vault", "settings"];
    if (validTabs.includes(viewCandidate as NavTab)) {
      const targetTab = viewCandidate as NavTab;
      if (targetTab === "rss") {
        setVaultInitialTab("rss");
        setActiveTab("vault");
      } else {
        if (targetTab === "vault") setVaultInitialTab("bookmarks");
        setActiveTab(targetTab);
      }
    }
  }, [store, showAppToast]);

  const deepLinkHandlerRef = useRef(handleDeepLink);
  deepLinkHandlerRef.current = handleDeepLink;

  useEffect(() => {
    if (!store.ready) return;
    let unlisten: (() => void) | undefined;
    void consumePendingDeepLink().then((url) => {
      if (url) void deepLinkHandlerRef.current(url);
    });
    void listenDeepLink((url) => {
      void deepLinkHandlerRef.current(url);
    }).then((fn) => { unlisten = fn; });
    return () => { unlisten?.(); };
  }, [store.ready]);

  const syncSubsRef = useRef(store.syncAllCalendarSubscriptions);
  syncSubsRef.current = store.syncAllCalendarSubscriptions;

  useEffect(() => {
    if (!store.ready) return;
    const initialTimer = window.setTimeout(() => {
      void syncSubsRef.current();
    }, 5000);
    const interval = window.setInterval(() => {
      void syncSubsRef.current();
    }, 15 * 60_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [store.ready]);
  const handleOpenNote = (noteId: string) => { setActiveNoteId(noteId); setActiveTab("notes"); };
  const handleQuickAdd = () => {
    if (!quickTaskInput.trim()) return;
    store.addTask({ title: quickTaskInput.trim(), priority: "medium" });
    setQuickTaskInput("");
  };
  const startTaskFocus = (task: { id: string; title: string }) => focus.startFocus({ taskId: task.id, taskTitle: task.title });

  return (
    <div className="as-canvas flex h-screen w-screen overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={handleNavigate}
        store={store}
        onOpenLauncher={() => setLauncherOpen(true)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        hasUpdate={Boolean(updateBanner?.hasUpdate)}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header
          data-tauri-drag-region
          onDoubleClick={(e) => {
            if (isDesktop && (e.target as HTMLElement).hasAttribute("data-tauri-drag-region")) {
              void toggleMaximizeWindow().then(setMaximized);
            }
          }}
          className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b pl-3.5 pr-2 backdrop-blur-md select-none sm:pl-5 sm:pr-3 lg:pl-7 lg:pr-3"
          style={{ backgroundColor: "color-mix(in oklab, var(--as-bg) 84%, var(--as-surface))", borderColor: "var(--as-hairline)" }}
        >
          <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              data-testid="mobile-nav-btn"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Menu"
              className="as-icon-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg sm:hidden"
            >
              <List className="h-4 w-4" weight="bold" />
            </button>
            <h2 data-tauri-drag-region className="truncate text-[14px] font-semibold tracking-[-0.015em]">{t(TAB_TITLE_KEYS[activeTab])}</h2>
            <div data-tauri-drag-region className="h-8 flex-1" />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <FocusHeaderPill focus={focus} locale={store.locale} />
            {updateBanner && (
              <button
                type="button"
                onClick={() => { setSettingsTab("about"); setActiveTab("settings"); }}
                className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition hover:opacity-90"
                style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" }}
              >
                <ArrowCircleUp className="h-3.5 w-3.5" weight="duotone" />
                <span>v{updateBanner.latestVersion}</span>
              </button>
            )}
            {activeTab !== "today" && activeTab !== "tasks" && (
              <div
                className="hidden h-8 items-center gap-1.5 rounded-full border px-3 transition focus-within:border-[var(--as-accent)] md:flex"
                style={{ backgroundColor: "var(--as-surface)", borderColor: "var(--as-hairline)" }}
              >
                <Plus className="h-3.5 w-3.5 shrink-0" weight="bold" style={{ color: "var(--as-ink-muted)" }} />
                <input
                  data-testid="header-quick-task-input"
                  value={quickTaskInput}
                  onChange={(e) => setQuickTaskInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleQuickAdd()}
                  placeholder={t("quickAddPlaceholder")}
                  className="w-44 bg-transparent text-[12.5px] outline-none placeholder:text-[var(--as-ink-muted)]"
                />
                {quickTaskInput.trim() && (
                  <button type="button" data-testid="header-quick-task-btn" onClick={handleQuickAdd} className="as-btn-primary rounded-full px-2 py-0.5 text-[11px] font-medium">
                    {t("add")}
                  </button>
                )}
              </div>
            )}
            <button
              type="button" data-testid="header-theme-btn"
              onClick={() => store.updateSettings({ theme: store.settings.theme === "dark" ? "light" : "dark" })}
              title={t("switchThemeTitle")}
              className="as-icon-btn flex h-8 w-8 items-center justify-center rounded-full"
            >
              {store.settings.theme === "dark" ? <Sun className="h-[16px] w-[16px]" weight="duotone" /> : <Moon className="h-[16px] w-[16px]" weight="duotone" />}
            </button>
            <button
              type="button" data-testid="header-ai-btn" onClick={() => setAiOpen(true)}
              style={{ backgroundColor: "var(--as-surface)", borderColor: "var(--as-hairline)", color: "var(--as-ink)" }}
              className="flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium shadow-2xs transition hover:border-[var(--as-border-strong)] hover:bg-[var(--as-surface-subtle)]"
            >
              <AiSpriteIcon className="h-4 w-4" />
              <span>{t("aiAssistant")}</span>
            </button>

            {isDesktop && (
              <div className="ml-1 flex items-center gap-0.5 border-l pl-2" style={{ borderColor: "var(--as-hairline)" }}>
                <button
                  type="button"
                  data-testid="window-minimize-btn"
                  aria-label="Minimize"
                  onClick={() => void minimizeWindow()}
                  className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-lg"
                >
                  <Minus className="h-3.5 w-3.5" weight="bold" />
                </button>
                <button
                  type="button"
                  data-testid="window-maximize-btn"
                  aria-label={maximized ? "Restore" : "Maximize"}
                  onClick={() => void toggleMaximizeWindow().then(setMaximized)}
                  className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-lg"
                >
                  {maximized ? <CornersIn className="h-3.5 w-3.5" weight="bold" /> : <Square className="h-3 w-3" weight="bold" />}
                </button>
                <button
                  type="button"
                  data-testid="window-close-btn"
                  aria-label="Close"
                  onClick={() => void closeWindow()}
                  className="flex h-7 w-7 items-center justify-center rounded-lg transition hover:bg-[#d6363c] hover:text-white"
                  style={{ color: "var(--as-ink-secondary)" }}
                >
                  <X className="h-3.5 w-3.5" weight="bold" />
                </button>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-3.5 py-4 sm:px-5 sm:py-5 lg:px-7 lg:py-6">
          <div className="mx-auto h-full w-full max-w-[1440px]">
            <Suspense fallback={null}>
              {activeTab === "today" && (
                <TodayView store={store} onNavigate={handleNavigate} onOpenNote={handleOpenNote} onStartFocus={startTaskFocus} activeFocusTaskId={focus.session?.taskId} todayFocusMinutes={focus.todayFocusMinutes} />
              )}
              {activeTab === "calendar" && <CalendarView store={store} onOpenNote={handleOpenNote} onNavigate={handleNavigate} />}
              {activeTab === "tasks" && <TasksView store={store} onOpenNote={handleOpenNote} onStartFocus={startTaskFocus} activeFocusTaskId={focus.session?.taskId} />}
              {activeTab === "habits" && <HabitsView store={store} />}
              {activeTab === "notes" && <NotesView store={store} activeNoteId={activeNoteId} onSelectNote={setActiveNoteId} onNavigate={handleNavigate} />}
              {activeTab === "vault" && (
                <VaultView
                  store={store}
                  initialTab={vaultInitialTab}
                  onTabChange={setVaultInitialTab}
                  onOpenNote={handleOpenNote}
                />
              )}
              {activeTab === "settings" && (
                <SettingsView
                  store={store}
                  onTriggerTestReminder={reminders.triggerTestReminder}
                  initialTab={settingsTab}
                  latestUpdate={updateBanner}
                  onUpdateFound={(info) => { if (info.hasUpdate) setUpdateBanner(info); }}
                />
              )}
            </Suspense>
          </div>
        </main>
      </div>

      <ReminderToastStack
        reminders={reminders.activeReminders} locale={store.locale}
        onDismiss={reminders.dismissReminder} onSnooze={reminders.snoozeReminder}
        onCompleteTask={(taskId) => store.updateTask(taskId, { completed: true })}
        onNavigate={handleNavigate}
      />
      <FocusCompleteCard focus={focus} locale={store.locale} onCompleteTask={(taskId) => store.updateTask(taskId, { completed: true })} />

      {launcherOpen && (
        <Suspense fallback={null}>
          <QuickLauncher open={launcherOpen} onClose={() => setLauncherOpen(false)} store={store} onNavigate={handleNavigate} onOpenNote={handleOpenNote} onOpenAi={() => setAiOpen(true)} />
        </Suspense>
      )}
      {aiOpen && (
        <Suspense fallback={null}>
          <AiDrawer open={aiOpen} onClose={() => setAiOpen(false)} store={store} onOpenSettings={() => { setAiOpen(false); handleNavigate("settings"); }} onNavigate={handleNavigate} onOpenNote={handleOpenNote} />
        </Suspense>
      )}

      {store.ready && store.workspace.settings?.onboardingCompleted === false && (
        <WelcomeModal
          locale={store.locale}
          onStartWithSample={() => store.completeOnboarding("sample")}
          onStartBlank={() => store.completeOnboarding("blank")}
        />
      )}

      {appToast && !store.undoNotice && (
        <div data-testid="app-toast" className="as-sheet fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-xs font-medium" style={{ boxShadow: "var(--as-shadow-float)" }}>
          <CheckCircle className="h-3.5 w-3.5 shrink-0" weight="duotone" style={{ color: "var(--as-sage)" }} />
          <span style={{ color: "var(--as-ink)" }}>{appToast}</span>
          <button type="button" onClick={() => setAppToast(null)} className="as-icon-btn rounded-full p-0.5"><X className="h-3 w-3" /></button>
        </div>
      )}

      {store.undoNotice && (
        <div data-testid="undo-toast" className="as-sheet fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full px-4 py-2 text-xs" style={{ boxShadow: "var(--as-shadow-float)" }}>
          <span style={{ color: "var(--as-ink-secondary)" }}>
            {store.locale === "zh-CN" ? `已删除「${store.undoNotice.label}」` : `Deleted "${store.undoNotice.label}"`}
          </span>
          <button type="button" onClick={store.performUndo} className="inline-flex items-center gap-1 font-semibold hover:underline" style={{ color: "var(--as-accent)" }}>
            <ArrowCounterClockwise className="h-3 w-3" weight="bold" />
            <span>{store.locale === "zh-CN" ? "撤回" : "Undo"}</span>
          </button>
          <button type="button" onClick={store.dismissUndo} className="as-icon-btn rounded-full p-0.5"><X className="h-3 w-3" /></button>
        </div>
      )}
    </div>
  );
}
