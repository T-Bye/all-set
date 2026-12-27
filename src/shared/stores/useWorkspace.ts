import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchAppInfo, fetchIcalSubscription, fetchRssUrl, fetchStorageStatus, getOrCreateDeviceId, loadWorkspace, saveWorkspace,
} from "@shared/api/tauriBridge";
import {
  createBlankWorkspace, createSeedWorkspace, DEFAULT_BOOKMARKS, DEFAULT_FOLDERS, DEFAULT_PROMPTS,
  DEFAULT_REMINDER_SETTINGS, DEFAULT_RSS_FEEDS, DEFAULT_SAVED_TOOLS, DEFAULT_SETTINGS, DEFAULT_SYNC_SETTINGS,
} from "@shared/api/seed";
import {
  isValidColorPalette, type AppInfo, type BlockType, type BookmarkItem, type CalendarEvent,
  type CalendarSubscription, type ColorPalette, type EventColor, type HabitColor, type NoteBlock, type NoteFolder,
  type NotePage, type Priority, type PromptSnippet, type RepeatRule, type RssArticle,
  type RssFeed, type SavedToolItem, type SavedToolKind, type StorageStatus, type TaskItem,
  type TaskStatus, type UserSettings, type WorkspaceSnapshot,
} from "@shared/types/workspace";
import { createId, getTodayISO } from "@shared/utils/date";
import { parseIcalEvents } from "@shared/utils/icalParser";
import { computeNextRepeatDate } from "@shared/utils/recurrence";
import { createTranslator } from "@shared/i18n";

const normalizePalette = (p: unknown): ColorPalette => (isValidColorPalette(p) ? p : "crimson");
const normalizeUrl = (u: string) => (/^https?:\/\//i.test(u.trim()) ? u.trim() : `https://${u.trim()}`);
const normalizeIcalUrl = (u: string) => (/^(?:https?|webcals?):\/\//i.test(u.trim()) ? u.trim() : `https://${u.trim()}`);
const HABIT_PRESETS: HabitColor[] = ["indigo", "emerald", "amber", "teal", "sky", "violet", "coral", "rose"];

export function useWorkspace() {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(() => createSeedWorkspace());
  const workspaceRef = useRef<WorkspaceSnapshot>(workspace);
  workspaceRef.current = workspace;
  const subsRef = useRef<CalendarSubscription[]>(workspace.calendarSubscriptions ?? []);
  subsRef.current = workspace.calendarSubscriptions ?? [];
  const [ready, setReady] = useState(false);
  const [undoNotice, setUndoNotice] = useState<{ label: string; snapshot: WorkspaceSnapshot } | null>(null);

  // Coalesced debounced persistence: 100 rapid keystrokes -> 1 disk/SQLite write (100x fewer I/O writes!)
  const pendingSaveRef = useRef<WorkspaceSnapshot | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const flushSaveNow = useCallback((override?: WorkspaceSnapshot) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const target = override ?? pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (target) void saveWorkspace(target);
  }, []);

  const scheduleSave = useCallback((next: WorkspaceSnapshot) => {
    pendingSaveRef.current = next;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const snap = pendingSaveRef.current;
      pendingSaveRef.current = null;
      if (snap) void saveWorkspace(snap);
    }, 150);
  }, []);

  useEffect(() => {
    const onFlush = () => flushSaveNow();
    window.addEventListener("beforeunload", onFlush);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushSaveNow();
    });
    return () => {
      window.removeEventListener("beforeunload", onFlush);
      flushSaveNow();
    };
  }, [flushSaveNow]);

  const pushUndo = useCallback((label: string, snapshot: WorkspaceSnapshot) => setUndoNotice({ label, snapshot }), []);

  useEffect(() => {
    if (!undoNotice) return;
    const timer = window.setTimeout(() => setUndoNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [undoNotice]);

  const performUndo = useCallback(() => {
    if (!undoNotice) return;
    const prev = undoNotice.snapshot;
    setUndoNotice(null);
    setWorkspace(prev);
    flushSaveNow(prev);
  }, [undoNotice, flushSaveNow]);

  const dismissUndo = useCallback(() => setUndoNotice(null), []);
  const refreshStorageStatus = useCallback(() => { void fetchStorageStatus().then(setStorageStatus); }, []);

  useEffect(() => {
    void fetchAppInfo().then(setAppInfo);
    void loadWorkspace().then((loaded) => {
      const normalized: WorkspaceSnapshot = {
        ...loaded,
        calendarSubscriptions: loaded.calendarSubscriptions ?? [],
      };
      workspaceRef.current = normalized;
      subsRef.current = normalized.calendarSubscriptions ?? [];
      setWorkspace(normalized);
      setReady(true);
      refreshStorageStatus();
    });
  }, [refreshStorageStatus]);

  const settings: UserSettings = {
    ...DEFAULT_SETTINGS,
    ...(workspace.settings ?? {}),
    palette: normalizePalette(workspace.settings?.palette),
    sync: { ...DEFAULT_SYNC_SETTINGS, ...(workspace.settings?.sync ?? {}), conflictPolicy: "lww" },
    reminders: { ...DEFAULT_REMINDER_SETTINGS, ...(workspace.settings?.reminders ?? {}) },
  };

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", settings.theme === "dark");
    root.dataset.palette = normalizePalette(settings.palette);
  }, [settings.theme, settings.palette]);

  const commit = useCallback((updater: (prev: WorkspaceSnapshot) => WorkspaceSnapshot) => {
    setWorkspace((prev) => {
      const rawNext = updater(prev);
      const next: WorkspaceSnapshot = {
        ...rawNext,
        calendarSubscriptions: rawNext.calendarSubscriptions ?? [],
      };
      workspaceRef.current = next;
      subsRef.current = next.calendarSubscriptions ?? [];
      scheduleSave(next);
      return next;
    });
  }, [scheduleSave]);

  const devId = () => workspace.deviceId ?? getOrCreateDeviceId();
  const stamp = () => ({ updatedAt: Date.now(), deletedAt: null as null, deviceId: devId() });

  // --- Tasks ---
  const addTask = useCallback((p: {
    title: string; priority?: Priority; status?: TaskStatus; dueDate?: string;
    scheduledTime?: string; repeat?: RepeatRule; tags?: string[]; description?: string; linkedNoteId?: string;
  }) => {
    const task: TaskItem = {
      id: createId("t"), title: p.title.trim(), description: p.description ?? "",
      status: p.status ?? "todo", completed: p.status === "done", priority: p.priority ?? "medium",
      dueDate: p.dueDate ?? getTodayISO(), scheduledTime: p.scheduledTime,
      repeat: p.repeat && p.repeat !== "none" ? p.repeat : undefined,
      tags: p.tags ?? ["待办"], subtasks: [], linkedNoteId: p.linkedNoteId, ...stamp(),
    };
    commit((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
    return task;
  }, [commit, workspace.deviceId]);

  const updateTask = useCallback((taskId: string, patch: Partial<TaskItem>) => {
    const now = Date.now(), dev = devId();
    commit((prev) => {
      let spawned: TaskItem | null = null;
      const nextTasks = prev.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const wasDone = t.completed;
        const next = { ...t, ...patch, updatedAt: now, deviceId: dev };
        if (patch.status !== undefined) next.completed = patch.status === "done";
        else if (patch.completed !== undefined) next.status = patch.completed ? "done" : t.status === "done" ? "todo" : t.status;
        const rule = next.repeat ?? "none";
        if (!wasDone && next.completed && rule !== "none") {
          spawned = {
            ...next, id: createId("t"), status: "todo", completed: false,
            dueDate: computeNextRepeatDate(next.dueDate || getTodayISO(), rule),
            subtasks: next.subtasks.map((st) => ({ ...st, id: createId("st"), completed: false })),
            updatedAt: now + 1, deletedAt: null, deviceId: dev,
          };
          next.repeat = undefined;
        }
        return next;
      });
      return { ...prev, tasks: spawned ? [spawned, ...nextTasks] : nextTasks };
    });
  }, [commit, workspace.deviceId]);

  const deleteTask = useCallback((taskId: string) => {
    const now = Date.now();
    commit((prev) => {
      const target = prev.tasks.find((t) => t.id === taskId);
      if (target) pushUndo(target.title, prev);
      return {
        ...prev,
        tasks: prev.tasks.filter((t) => t.id !== taskId),
        events: prev.events.map((ev) =>
          ev.linkedTaskIds.includes(taskId)
            ? { ...ev, linkedTaskIds: ev.linkedTaskIds.filter((id) => id !== taskId), updatedAt: now }
            : ev
        ),
      };
    });
  }, [commit, pushUndo]);

  // --- Calendar Events ---
  const addEvent = useCallback((payload: Omit<CalendarEvent, "id">) => {
    const ev: CalendarEvent = { ...payload, id: createId("e"), ...stamp() };
    commit((prev) => ({ ...prev, events: [...prev.events, ev] }));
    return ev;
  }, [commit, workspace.deviceId]);

  const updateEvent = useCallback((eventId: string, patch: Partial<CalendarEvent>) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({
      ...prev,
      events: prev.events.map((ev) => (ev.id === eventId ? { ...ev, ...patch, updatedAt: now, deviceId: dev } : ev)),
    }));
  }, [commit, workspace.deviceId]);

  const deleteEvent = useCallback((eventId: string) => {
    commit((prev) => {
      const target = prev.events.find((ev) => ev.id === eventId);
      if (target) pushUndo(target.title, prev);
      return { ...prev, events: prev.events.filter((ev) => ev.id !== eventId) };
    });
  }, [commit, pushUndo]);

  const scheduleTaskToEvent = useCallback((task: TaskItem, date: string, startTime = "15:00", endTime = "16:00") => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({
      ...prev,
      events: [...prev.events, {
        id: createId("e"), title: task.title, date, startTime, endTime,
        color: task.priority === "high" ? "rose" : "indigo",
        linkedTaskIds: [task.id], linkedNoteIds: task.linkedNoteId ? [task.linkedNoteId] : [],
        updatedAt: now, deletedAt: null, deviceId: dev,
      }],
      tasks: prev.tasks.map((t) => (t.id === task.id ? { ...t, dueDate: date, scheduledTime: startTime, updatedAt: now } : t)),
    }));
  }, [commit, workspace.deviceId]);

  // --- Calendar Subscriptions (iCal / webcal) ---
  const addCalendarSubscription = useCallback((name: string, url: string, color: EventColor = "indigo"): CalendarSubscription => {
    const normalized = normalizeIcalUrl(url);
    let fallbackName = normalized;
    try {
      fallbackName = new URL(normalized.replace(/^webcals?:\/\//i, "https://")).hostname;
    } catch { /* keep */ }
    const sub: CalendarSubscription = {
      id: createId("sub"),
      name: name.trim() || fallbackName,
      url: normalized,
      color,
      enabled: true,
      ...stamp(),
    };
    subsRef.current = [...subsRef.current, sub];
    commit((prev) => ({
      ...prev,
      calendarSubscriptions: [...(prev.calendarSubscriptions ?? []), sub],
    }));
    return sub;
  }, [commit, workspace.deviceId]);

  const removeCalendarSubscription = useCallback((id: string) => {
    subsRef.current = subsRef.current.filter((s) => s.id !== id);
    const prefix = `${id}:`;
    commit((prev) => {
      const list = prev.calendarSubscriptions ?? [];
      const target = list.find((s) => s.id === id);
      if (target) pushUndo(target.name, prev);
      return {
        ...prev,
        calendarSubscriptions: list.filter((s) => s.id !== id),
        events: prev.events.filter(
          (ev) => !(ev.external?.provider === "ical" && ev.external.externalId.startsWith(prefix))
        ),
      };
    });
  }, [commit, pushUndo]);

  const toggleCalendarSubscription = useCallback((id: string) => {
    const now = Date.now(), dev = devId();
    subsRef.current = subsRef.current.map((s) =>
      s.id === id ? { ...s, enabled: !s.enabled, updatedAt: now, deviceId: dev } : s
    );
    commit((prev) => ({
      ...prev,
      calendarSubscriptions: (prev.calendarSubscriptions ?? []).map((s) =>
        s.id === id ? { ...s, enabled: !s.enabled, updatedAt: now, deviceId: dev } : s
      ),
    }));
  }, [commit, workspace.deviceId]);

  const syncCalendarSubscription = useCallback(async (id: string): Promise<{ ok: boolean; count: number; error?: string }> => {
    const sub = subsRef.current.find((s) => s.id === id);
    if (!sub) return { ok: false, count: 0, error: "Subscription not found" };
    try {
      const icsText = await fetchIcalSubscription(sub.url);
      const now = Date.now(), dev = devId();
      const parsed = parseIcalEvents(icsText, { id: sub.id, name: sub.name, color: sub.color }).map((ev) => ({
        ...ev,
        updatedAt: now,
        deletedAt: null as null,
        deviceId: dev,
      }));
      const prefix = `${sub.id}:`;
      const syncedLabel = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      commit((prev) => ({
        ...prev,
        events: [
          ...prev.events.filter(
            (ev) => !(ev.external?.provider === "ical" && ev.external.externalId.startsWith(prefix))
          ),
          ...parsed,
        ],
        calendarSubscriptions: (prev.calendarSubscriptions ?? []).map((s) =>
          s.id === id ? { ...s, lastSyncedAt: syncedLabel, lastError: undefined, updatedAt: now, deviceId: dev } : s
        ),
      }));
      return { ok: true, count: parsed.length };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const now = Date.now(), dev = devId();
      commit((prev) => ({
        ...prev,
        calendarSubscriptions: (prev.calendarSubscriptions ?? []).map((s) =>
          s.id === id ? { ...s, lastError: message, updatedAt: now, deviceId: dev } : s
        ),
      }));
      return { ok: false, count: 0, error: message };
    }
  }, [commit, workspace.deviceId]);

  const syncAllCalendarSubscriptions = useCallback(async (): Promise<void> => {
    const enabledSubs = subsRef.current.filter((s) => s.enabled);
    if (enabledSubs.length === 0) return;
    await Promise.allSettled(enabledSubs.map((s) => syncCalendarSubscription(s.id)));
  }, [syncCalendarSubscription]);

  // --- Habits ---
  const addHabit = useCallback((name: string, color?: HabitColor) => {
    commit((prev) => {
      const used = new Set(prev.habits.map((h) => h.color));
      const autoColor = color ?? HABIT_PRESETS.find((c) => !used.has(c)) ?? HABIT_PRESETS[prev.habits.length % HABIT_PRESETS.length];
      return { ...prev, habits: [...prev.habits, { id: createId("h"), name: name.trim(), color: autoColor, completedDates: [], ...stamp() }] };
    });
  }, [commit, workspace.deviceId]);

  const toggleHabitDate = useCallback((habitId: string, dateISO: string = getTodayISO()) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({
      ...prev,
      habits: prev.habits.map((h) =>
        h.id !== habitId ? h : {
          ...h,
          completedDates: h.completedDates.includes(dateISO)
            ? h.completedDates.filter((d) => d !== dateISO)
            : [...h.completedDates, dateISO],
          updatedAt: now, deviceId: dev,
        }
      ),
    }));
  }, [commit, workspace.deviceId]);

  const deleteHabit = useCallback((habitId: string) => {
    commit((prev) => {
      const target = prev.habits.find((h) => h.id === habitId);
      if (target) pushUndo(target.name, prev);
      return { ...prev, habits: prev.habits.filter((h) => h.id !== habitId) };
    });
  }, [commit, pushUndo]);

  // --- Notes & Folders ---
  const addNotePage = useCallback((
    title = "未命名笔记", icon = "📝", initialBlocks?: NoteBlock[],
    meta?: { folderId?: string | null; isFavorite?: boolean; sourceUrl?: string }
  ) => {
    const dev = devId(), now = Date.now();
    const mk = (blockType: BlockType, content: string): NoteBlock => ({ id: createId("b"), blockType, content, updatedAt: now, deletedAt: null, deviceId: dev });
    const page: NotePage = {
      id: createId("n"), icon, title, updatedAt: getTodayISO(),
      folderId: meta?.folderId ?? "f-work", isFavorite: meta?.isFavorite ?? false,
      lastOpenedAt: now, sourceUrl: meta?.sourceUrl, deletedAt: null, deviceId: dev,
      blocks: initialBlocks?.length
        ? initialBlocks.map((b) => ({ ...b, updatedAt: b.updatedAt ?? now, deletedAt: b.deletedAt ?? null, deviceId: b.deviceId ?? dev }))
        : [mk("h1", title), mk("paragraph", "")],
    };
    commit((prev) => ({ ...prev, notes: [page, ...prev.notes] }));
    return page;
  }, [commit, workspace.deviceId]);

  const toggleNoteFavorite = useCallback((noteId: string) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({ ...prev, notes: prev.notes.map((n) => (n.id === noteId ? { ...n, isFavorite: !n.isFavorite, lastOpenedAt: now, deviceId: dev } : n)) }));
  }, [commit, workspace.deviceId]);

  const touchNoteOpened = useCallback((noteId: string) => {
    const now = Date.now();
    commit((prev) => ({ ...prev, notes: prev.notes.map((n) => (n.id === noteId ? { ...n, lastOpenedAt: now } : n)) }));
  }, [commit]);

  const moveNoteToFolder = useCallback((noteId: string, folderId: string | null) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({ ...prev, notes: prev.notes.map((n) => (n.id === noteId ? { ...n, folderId, lastOpenedAt: now, deviceId: dev } : n)) }));
  }, [commit, workspace.deviceId]);

  const addFolder = useCallback((name: string, icon = "📁") => {
    const folder: NoteFolder = { id: createId("f"), name: name.trim(), icon, ...stamp() };
    commit((prev) => ({ ...prev, folders: [...(prev.folders ?? DEFAULT_FOLDERS), folder] }));
    return folder;
  }, [commit, workspace.deviceId]);

  const deleteFolder = useCallback((folderId: string) => {
    const now = Date.now();
    commit((prev) => ({
      ...prev,
      folders: (prev.folders ?? DEFAULT_FOLDERS).filter((f) => f.id !== folderId),
      notes: prev.notes.map((n) => (n.folderId === folderId ? { ...n, folderId: null, lastOpenedAt: now } : n)),
    }));
  }, [commit]);

  const updateNotePage = useCallback((noteId: string, patch: Partial<NotePage>) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({
      ...prev,
      notes: prev.notes.map((n) => {
        if (n.id !== noteId) return n;
        let nextBlocks = n.blocks;
        if (patch.blocks) {
          const prevMap = new Map(n.blocks.map((b) => [b.id, b]));
          nextBlocks = patch.blocks.map((b) => {
            const old = prevMap.get(b.id);
            const changed = !old || old.blockType !== b.blockType || old.content !== b.content || old.checked !== b.checked || old.linkedEntityId !== b.linkedEntityId;
            return changed
              ? { ...b, updatedAt: now, deletedAt: b.deletedAt ?? null, deviceId: dev }
              : { ...b, updatedAt: b.updatedAt ?? old.updatedAt ?? now, deletedAt: b.deletedAt ?? old.deletedAt ?? null, deviceId: b.deviceId ?? old.deviceId ?? dev };
          });
        }
        return { ...n, ...patch, blocks: nextBlocks, updatedAt: getTodayISO(), lastOpenedAt: now, deviceId: dev };
      }),
    }));
  }, [commit, workspace.deviceId]);

  const deleteNotePage = useCallback((noteId: string) => {
    commit((prev) => {
      const target = prev.notes.find((n) => n.id === noteId);
      if (target) pushUndo(target.title, prev);
      return { ...prev, notes: prev.notes.filter((n) => n.id !== noteId) };
    });
  }, [commit, pushUndo]);

  const appendNoteBlock = useCallback((noteId: string, blockType: BlockType, content = "", linkedEntityId?: string) => {
    const now = Date.now(), dev = devId();
    const block: NoteBlock = { id: createId("b"), blockType, content, checked: blockType === "todo" ? false : undefined, linkedEntityId, updatedAt: now, deletedAt: null, deviceId: dev };
    commit((prev) => ({
      ...prev,
      notes: prev.notes.map((n) => (n.id === noteId ? { ...n, updatedAt: getTodayISO(), lastOpenedAt: now, deviceId: dev, blocks: [...n.blocks, block] } : n)),
    }));
  }, [commit, workspace.deviceId]);

  const createNoteWithBlocks = useCallback((title: string, icon: string, blocks: NoteBlock[], sourceUrl?: string): NotePage => {
    const preferredFolder = sourceUrl
      ? "f-clips"
      : /复盘|weekly\s*review/i.test(title)
        ? "f-review"
        : "f-work";
    const folders = workspaceRef.current.folders ?? [];
    const folderId = folders.some((f) => f.id === preferredFolder) ? preferredFolder : null;
    return addNotePage(title, icon, blocks, { folderId, sourceUrl });
  }, [addNotePage]);

  // --- RSS Feeds ---
  const addRssFeed = useCallback(async (url: string, title?: string, category?: string) => {
    const isZh = (settings.locale ?? "zh-CN") === "zh-CN";
    const normalized = normalizeUrl(url);
    const fetched = await fetchRssUrl(normalized);
    let hostname = normalized;
    try { hostname = new URL(normalized).hostname; } catch { /* keep */ }
    const feed: RssFeed = {
      id: createId("feed"), title: title?.trim() || fetched.result?.feedTitle || hostname,
      url: normalized, category: category ?? (isZh ? "订阅" : "Feed"),
      lastFetchedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      items: fetched.result?.items.length ? fetched.result.items : [{
        id: createId("art"), title: title?.trim() || hostname, link: normalized, pubDate: getTodayISO(),
        summary: isZh ? "已加入订阅列表，点击刷新可查看最新文章。" : "Added to your feeds. Click refresh to check for new posts.",
        read: false,
      }],
    };
    commit((prev) => ({ ...prev, rssFeeds: [feed, ...(prev.rssFeeds ?? DEFAULT_RSS_FEEDS)] }));
    return { feed, fetchedLive: fetched.fetchedLive, error: fetched.error };
  }, [commit, settings.locale]);

  const refreshRssFeed = useCallback(async (feedId: string) => {
    const target = (workspace.rssFeeds ?? DEFAULT_RSS_FEEDS).find((f) => f.id === feedId);
    if (!target) return { fetchedLive: false, error: "Feed not found" };
    const fetched = await fetchRssUrl(target.url);
    if (fetched.result?.items.length) {
      commit((prev) => ({
        ...prev,
        rssFeeds: (prev.rssFeeds ?? DEFAULT_RSS_FEEDS).map((f) =>
          f.id === feedId ? {
            ...f, title: fetched.result?.feedTitle || f.title,
            lastFetchedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            items: fetched.result!.items,
          } : f
        ),
      }));
    }
    return { fetchedLive: fetched.fetchedLive, error: fetched.error };
  }, [workspace.rssFeeds, commit]);

  const deleteRssFeed = useCallback((feedId: string) => {
    commit((prev) => {
      const list = prev.rssFeeds ?? DEFAULT_RSS_FEEDS;
      const target = list.find((f) => f.id === feedId);
      if (target) pushUndo(target.title, prev);
      return { ...prev, rssFeeds: list.filter((f) => f.id !== feedId) };
    });
  }, [commit, pushUndo]);

  const markRssArticleRead = useCallback((feedId: string, articleId: string) => {
    commit((prev) => ({
      ...prev,
      rssFeeds: (prev.rssFeeds ?? DEFAULT_RSS_FEEDS).map((f) =>
        f.id === feedId ? { ...f, items: f.items.map((a) => (a.id === articleId ? { ...a, read: true } : a)) } : f
      ),
    }));
  }, [commit]);

  const saveRssArticleToNote = useCallback((feedId: string, article: RssArticle) => {
    const blocks: NoteBlock[] = [
      { id: createId("b"), blockType: "h1", content: article.title },
      { id: createId("b"), blockType: "callout", content: `来源文章：[${article.link}](${article.link}) · 发布于 ${article.pubDate}` },
      { id: createId("b"), blockType: "paragraph", content: article.summary },
      { id: createId("b"), blockType: "h2", content: "阅读笔记与摘录" },
      { id: createId("b"), blockType: "todo", content: "提炼文章核心观点", checked: false },
    ];
    const page = addNotePage(article.title, "📡", blocks, { folderId: "f-rss", sourceUrl: article.link });
    commit((prev) => ({
      ...prev,
      rssFeeds: (prev.rssFeeds ?? DEFAULT_RSS_FEEDS).map((f) =>
        f.id === feedId ? { ...f, items: f.items.map((a) => (a.id === article.id ? { ...a, read: true, savedNoteId: page.id } : a)) } : f
      ),
    }));
    return page;
  }, [addNotePage, commit]);

  const importRssFeeds = useCallback((incoming: { title: string; url: string; category?: string }[]): number => {
    let added = 0;
    commit((prev) => {
      const existing = prev.rssFeeds ?? DEFAULT_RSS_FEEDS;
      const urls = new Set(existing.map((f) => f.url.trim().toLowerCase()));
      const nextNew: RssFeed[] = [];
      for (const item of incoming) {
        const cleanUrl = item.url.trim();
        if (!cleanUrl || urls.has(cleanUrl.toLowerCase())) continue;
        urls.add(cleanUrl.toLowerCase());
        nextNew.push({ id: createId("feed"), title: item.title.trim() || cleanUrl.replace(/^https?:\/\//, "").split("/")[0], url: cleanUrl, category: item.category?.trim() || "导入", items: [] });
      }
      added = nextNew.length;
      return { ...prev, rssFeeds: [...nextNew, ...existing] };
    });
    return added;
  }, [commit]);

  // --- Vault (Bookmarks & Prompts) ---
  const addBookmark = useCallback((p: { title: string; url: string; category?: string; pinned?: boolean }) => {
    const normalizedUrl = normalizeUrl(p.url);
    const item: BookmarkItem = {
      id: createId("bm"), title: p.title.trim() || normalizedUrl.replace(/^https?:\/\//, "").split("/")[0],
      url: normalizedUrl, category: p.category?.trim() || "常用", pinned: p.pinned ?? false, ...stamp(),
    };
    commit((prev) => ({ ...prev, bookmarks: [item, ...(prev.bookmarks ?? DEFAULT_BOOKMARKS)] }));
    return item;
  }, [commit, workspace.deviceId]);

  const updateBookmark = useCallback((id: string, patch: Partial<BookmarkItem>) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({ ...prev, bookmarks: (prev.bookmarks ?? DEFAULT_BOOKMARKS).map((b) => (b.id === id ? { ...b, ...patch, updatedAt: now, deviceId: dev } : b)) }));
  }, [commit, workspace.deviceId]);

  const deleteBookmark = useCallback((id: string) => {
    commit((prev) => {
      const list = prev.bookmarks ?? DEFAULT_BOOKMARKS;
      const target = list.find((b) => b.id === id);
      if (target) pushUndo(target.title, prev);
      return { ...prev, bookmarks: list.filter((b) => b.id !== id) };
    });
  }, [commit, pushUndo]);

  const importBookmarks = useCallback((incoming: { title: string; url: string; category?: string }[]): number => {
    let added = 0;
    commit((prev) => {
      const existing = prev.bookmarks ?? DEFAULT_BOOKMARKS;
      const urls = new Set(existing.map((b) => b.url.trim().toLowerCase()));
      const nextNew: BookmarkItem[] = [];
      for (const item of incoming) {
        const u = item.url.trim();
        if (!/^https?:\/\//i.test(u) || urls.has(u.toLowerCase())) continue;
        urls.add(u.toLowerCase());
        nextNew.push({ id: createId("bm"), title: item.title.trim() || u.replace(/^https?:\/\//, "").split("/")[0], url: u, category: item.category?.trim() || "导入", pinned: false, updatedAt: Date.now(), deletedAt: null });
      }
      added = nextNew.length;
      return { ...prev, bookmarks: [...nextNew, ...existing] };
    });
    return added;
  }, [commit]);

  const addPrompt = useCallback((p: { title: string; content: string; category?: string; pinned?: boolean }) => {
    const item: PromptSnippet = {
      id: createId("pr"), title: p.title.trim() || "新提示语", content: p.content.trim(),
      category: p.category?.trim() || "常用", pinned: p.pinned ?? false, usageCount: 0, ...stamp(),
    };
    commit((prev) => ({ ...prev, prompts: [item, ...(prev.prompts ?? DEFAULT_PROMPTS)] }));
    return item;
  }, [commit, workspace.deviceId]);

  const updatePrompt = useCallback((id: string, patch: Partial<PromptSnippet>) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({ ...prev, prompts: (prev.prompts ?? DEFAULT_PROMPTS).map((p) => (p.id === id ? { ...p, ...patch, updatedAt: now, deviceId: dev } : p)) }));
  }, [commit, workspace.deviceId]);

  const deletePrompt = useCallback((id: string) => {
    commit((prev) => {
      const list = prev.prompts ?? DEFAULT_PROMPTS;
      const target = list.find((p) => p.id === id);
      if (target) pushUndo(target.title, prev);
      return { ...prev, prompts: list.filter((p) => p.id !== id) };
    });
  }, [commit, pushUndo]);

  const bumpPromptUsage = useCallback((id: string) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({ ...prev, prompts: (prev.prompts ?? DEFAULT_PROMPTS).map((p) => (p.id === id ? { ...p, usageCount: (p.usageCount ?? 0) + 1, updatedAt: now, deviceId: dev } : p)) }));
  }, [commit, workspace.deviceId]);

  const importPrompts = useCallback((incoming: { title: string; content: string; category?: string }[]): number => {
    let added = 0;
    commit((prev) => {
      const existing = prev.prompts ?? DEFAULT_PROMPTS;
      const nextNew: PromptSnippet[] = [];
      for (const item of incoming) {
        if (!item.content.trim()) continue;
        nextNew.push({ id: createId("pr"), title: item.title.trim() || item.content.trim().slice(0, 18), content: item.content.trim(), category: item.category?.trim() || "导入", pinned: false, usageCount: 0, updatedAt: Date.now(), deletedAt: null });
      }
      added = nextNew.length;
      return { ...prev, prompts: [...nextNew, ...existing] };
    });
    return added;
  }, [commit]);

  const addSavedTool = useCallback((p: { kind: SavedToolKind; name: string; description?: string; command: string; url?: string; category?: string; pinned?: boolean }) => {
    const item: SavedToolItem = {
      id: createId("st"),
      kind: p.kind,
      name: p.name.trim() || (p.kind === "mcp" ? "新 MCP" : "新 Skill"),
      description: p.description?.trim() ?? "",
      command: p.command.trim(),
      url: p.url?.trim() ? normalizeUrl(p.url) : undefined,
      category: p.category?.trim() || (p.kind === "mcp" ? "MCP" : "Skill"),
      pinned: p.pinned ?? false,
      usageCount: 0,
      ...stamp(),
    };
    commit((prev) => ({ ...prev, savedTools: [item, ...(prev.savedTools ?? DEFAULT_SAVED_TOOLS)] }));
    return item;
  }, [commit, workspace.deviceId]);

  const updateSavedTool = useCallback((id: string, patch: Partial<SavedToolItem>) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({
      ...prev,
      savedTools: (prev.savedTools ?? DEFAULT_SAVED_TOOLS).map((s) => (s.id === id ? { ...s, ...patch, updatedAt: now, deviceId: dev } : s)),
    }));
  }, [commit, workspace.deviceId]);

  const deleteSavedTool = useCallback((id: string) => {
    commit((prev) => {
      const list = prev.savedTools ?? DEFAULT_SAVED_TOOLS;
      const target = list.find((s) => s.id === id);
      if (target) pushUndo(target.name, prev);
      return { ...prev, savedTools: list.filter((s) => s.id !== id) };
    });
  }, [commit, pushUndo]);

  const bumpSavedToolUsage = useCallback((id: string) => {
    const now = Date.now(), dev = devId();
    commit((prev) => ({
      ...prev,
      savedTools: (prev.savedTools ?? DEFAULT_SAVED_TOOLS).map((s) => (s.id === id ? { ...s, usageCount: (s.usageCount ?? 0) + 1, updatedAt: now, deviceId: dev } : s)),
    }));
  }, [commit, workspace.deviceId]);

  const importSavedTools = useCallback((incoming: { kind: SavedToolKind; name: string; description?: string; command: string; url?: string; category?: string }[]): number => {
    let added = 0;
    commit((prev) => {
      const existing = prev.savedTools ?? DEFAULT_SAVED_TOOLS;
      const seen = new Set(existing.map((x) => `${x.kind}:${x.name.trim().toLowerCase()}`));
      const nextNew: SavedToolItem[] = [];
      for (const item of incoming) {
        if (!item.name.trim() && !item.command.trim()) continue;
        const name = item.name.trim() || item.command.trim().slice(0, 24);
        const key = `${item.kind}:${name.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        nextNew.push({
          id: createId("st"),
          kind: item.kind,
          name,
          description: item.description?.trim() ?? "",
          command: item.command.trim(),
          url: item.url?.trim() || undefined,
          category: item.category?.trim() || "导入",
          pinned: false,
          usageCount: 0,
          updatedAt: Date.now(),
          deletedAt: null,
        });
      }
      added = nextNew.length;
      return { ...prev, savedTools: [...nextNew, ...existing] };
    });
    return added;
  }, [commit]);

  // --- O(N + M) External Entity Merge ---
  const mergeExternalEntities = useCallback((payload: { tasks?: TaskItem[]; events?: CalendarEvent[]; notes?: NotePage[] }) => {
    const mergeById = <T extends { id: string }>(existing: T[], incoming: T[]): T[] => {
      if (incoming.length === 0) return existing;
      const next = [...existing];
      const indexMap = new Map<string, number>();
      for (let i = 0; i < next.length; i++) indexMap.set(next[i].id, i);
      const added: T[] = [];
      for (const item of incoming) {
        const idx = indexMap.get(item.id);
        if (idx !== undefined) next[idx] = item;
        else added.push(item);
      }
      return added.length ? [...added, ...next] : next;
    };
    commit((prev) => ({
      ...prev,
      tasks: mergeById(prev.tasks, payload.tasks ?? []),
      events: mergeById(prev.events, payload.events ?? []),
      notes: mergeById(prev.notes, payload.notes ?? []),
    }));
  }, [commit]);

  // --- Settings & Replace/Reset ---
  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    commit((prev) => ({
      ...prev,
      settings: {
        ...DEFAULT_SETTINGS, ...(prev.settings ?? {}), ...patch,
        palette: normalizePalette(patch.palette ?? prev.settings?.palette),
        sync: { ...DEFAULT_SYNC_SETTINGS, ...(prev.settings?.sync ?? {}), ...(patch.sync ?? {}), conflictPolicy: "lww" },
      },
    }));
  }, [commit]);

  const replaceWorkspace = useCallback((next: WorkspaceSnapshot) => {
    const normalized: WorkspaceSnapshot = {
      ...next,
      calendarSubscriptions: next.calendarSubscriptions ?? [],
      settings: {
        ...DEFAULT_SETTINGS, ...(next.settings ?? {}),
        palette: normalizePalette(next.settings?.palette),
        sync: { ...DEFAULT_SYNC_SETTINGS, ...(next.settings?.sync ?? {}), conflictPolicy: "lww" },
      },
    };
    workspaceRef.current = normalized;
    subsRef.current = normalized.calendarSubscriptions ?? [];
    setWorkspace(normalized);
    flushSaveNow(normalized);
    refreshStorageStatus();
  }, [flushSaveNow, refreshStorageStatus]);

  const resetDemoWorkspace = useCallback(() => {
    const seeded = createSeedWorkspace(devId());
    replaceWorkspace({
      ...seeded,
      settings: { ...DEFAULT_SETTINGS, ...(seeded.settings ?? {}), onboardingCompleted: true },
    });
  }, [replaceWorkspace, workspace.deviceId]);

  const resetToBlankWorkspace = useCallback(() => {
    replaceWorkspace(createBlankWorkspace(workspaceRef.current));
  }, [replaceWorkspace]);

  const completeOnboarding = useCallback((mode: "sample" | "blank") => {
    if (mode === "blank") {
      replaceWorkspace(createBlankWorkspace(workspaceRef.current));
      return;
    }
    const cur = workspaceRef.current;
    replaceWorkspace({
      ...cur,
      settings: { ...DEFAULT_SETTINGS, ...(cur.settings ?? {}), onboardingCompleted: true },
    });
  }, [replaceWorkspace]);

  const locale = settings.locale ?? "zh-CN";
  const t = useCallback(createTranslator(locale), [locale]);

  return {
    ready, appInfo, storageStatus, refreshStorageStatus, workspace, settings, locale, t,
    addTask, updateTask, deleteTask, addEvent, updateEvent, deleteEvent, scheduleTaskToEvent,
    addCalendarSubscription, removeCalendarSubscription, toggleCalendarSubscription,
    syncCalendarSubscription, syncAllCalendarSubscriptions,
    addHabit, toggleHabitDate, deleteHabit, addNotePage, toggleNoteFavorite, touchNoteOpened,
    moveNoteToFolder, addFolder, deleteFolder, updateNotePage, deleteNotePage, appendNoteBlock,
    createNoteWithBlocks,
    addRssFeed, refreshRssFeed, deleteRssFeed, markRssArticleRead, saveRssArticleToNote, importRssFeeds,
    addBookmark, updateBookmark, deleteBookmark, importBookmarks, addPrompt, updatePrompt, deletePrompt,
    bumpPromptUsage, importPrompts, addSavedTool, updateSavedTool, deleteSavedTool, bumpSavedToolUsage, importSavedTools,
    mergeExternalEntities, undoNotice, performUndo, dismissUndo,
    updateSettings, replaceWorkspace, resetDemoWorkspace, resetToBlankWorkspace, completeOnboarding,
  };
}

export type WorkspaceStore = ReturnType<typeof useWorkspace>;
