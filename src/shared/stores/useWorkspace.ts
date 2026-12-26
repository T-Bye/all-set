import { useCallback, useEffect, useState } from "react";
import {
  fetchAppInfo,
  fetchRssUrl,
  fetchStorageStatus,
  getOrCreateDeviceId,
  loadWorkspace,
  saveWorkspace,
} from "@shared/api/tauriBridge";
import {
  createSeedWorkspace,
  DEFAULT_BOOKMARKS,
  DEFAULT_FOLDERS,
  DEFAULT_PROMPTS,
  DEFAULT_REMINDER_SETTINGS,
  DEFAULT_RSS_FEEDS,
  DEFAULT_SETTINGS,
  DEFAULT_SYNC_SETTINGS,
} from "@shared/api/seed";
import {
  isValidColorPalette,
  type AppInfo,
  type BlockType,
  type BookmarkItem,
  type CalendarEvent,
  type ColorPalette,
  type HabitColor,
  type HabitItem,
  type NoteBlock,
  type NoteFolder,
  type NotePage,
  type Priority,
  type PromptSnippet,
  type RepeatRule,
  type RssArticle,
  type RssFeed,
  type StorageStatus,
  type TaskItem,
  type TaskStatus,
  type UserSettings,
  type WorkspaceSnapshot,
} from "@shared/types/workspace";
import { createId, getTodayISO } from "@shared/utils/date";
import { computeNextRepeatDate } from "@shared/utils/recurrence";
import { createTranslator } from "@shared/i18n";

function normalizePalette(palette: unknown): ColorPalette {
  return isValidColorPalette(palette) ? palette : "crimson";
}

export function useWorkspace() {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(() => createSeedWorkspace());
  const [ready, setReady] = useState(false);
  const [undoNotice, setUndoNotice] = useState<{
    label: string;
    snapshot: WorkspaceSnapshot;
  } | null>(null);

  const pushUndo = useCallback((label: string, snapshot: WorkspaceSnapshot) => {
    setUndoNotice({ label, snapshot });
  }, []);

  useEffect(() => {
    if (!undoNotice) return;
    const timer = window.setTimeout(() => setUndoNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [undoNotice]);

  const performUndo = useCallback(() => {
    if (!undoNotice) return;
    const prevSnap = undoNotice.snapshot;
    setUndoNotice(null);
    setWorkspace(prevSnap);
    void saveWorkspace(prevSnap);
  }, [undoNotice]);

  const dismissUndo = useCallback(() => setUndoNotice(null), []);

  const refreshStorageStatus = useCallback(() => {
    void fetchStorageStatus().then(setStorageStatus);
  }, []);

  useEffect(() => {
    void fetchAppInfo().then(setAppInfo);
    void loadWorkspace().then((loaded) => {
      setWorkspace(loaded);
      setReady(true);
      refreshStorageStatus();
    });
  }, [refreshStorageStatus]);

  const settings: UserSettings = {
    ...DEFAULT_SETTINGS,
    ...(workspace.settings ?? {}),
    palette: normalizePalette(workspace.settings?.palette),
    sync: {
      ...DEFAULT_SYNC_SETTINGS,
      ...(workspace.settings?.sync ?? {}),
      conflictPolicy: "lww",
    },
    reminders: {
      ...DEFAULT_REMINDER_SETTINGS,
      ...(workspace.settings?.reminders ?? {}),
    },
  };

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    root.dataset.palette = normalizePalette(settings.palette);
  }, [settings.theme, settings.palette]);

  const commit = useCallback((updater: (prev: WorkspaceSnapshot) => WorkspaceSnapshot) => {
    setWorkspace((prev) => {
      const next = updater(prev);
      void saveWorkspace(next);
      return next;
    });
  }, []);

  const stamp = () => ({
    updatedAt: Date.now(),
    deletedAt: null,
    deviceId: workspace.deviceId ?? getOrCreateDeviceId(),
  });

  // --- Tasks ---
  const addTask = useCallback(
    (payload: {
      title: string;
      priority?: Priority;
      status?: TaskStatus;
      dueDate?: string;
      scheduledTime?: string;
      repeat?: RepeatRule;
      tags?: string[];
      description?: string;
      linkedNoteId?: string;
    }) => {
      const task: TaskItem = {
        id: createId("t"),
        title: payload.title.trim(),
        description: payload.description ?? "",
        status: payload.status ?? "todo",
        completed: payload.status === "done",
        priority: payload.priority ?? "medium",
        dueDate: payload.dueDate ?? getTodayISO(),
        scheduledTime: payload.scheduledTime,
        repeat: payload.repeat && payload.repeat !== "none" ? payload.repeat : undefined,
        tags: payload.tags ?? ["待办"],
        subtasks: [],
        linkedNoteId: payload.linkedNoteId,
        ...stamp(),
      };
      commit((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
      return task;
    },
    [commit, workspace.deviceId]
  );

  const updateTask = useCallback(
    (taskId: string, patch: Partial<TaskItem>) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => {
        let spawnedNext: TaskItem | null = null;
        const nextTasks = prev.tasks.map((t) => {
          if (t.id !== taskId) return t;
          const wasDone = t.completed;
          const next = { ...t, ...patch, updatedAt: now, deviceId: dev };
          if (patch.status !== undefined) {
            next.completed = patch.status === "done";
          } else if (patch.completed !== undefined) {
            next.status = patch.completed ? "done" : t.status === "done" ? "todo" : t.status;
          }
          // When completing a repeating task, roll forward and spawn the next occurrence automatically
          const repeatRule = next.repeat ?? "none";
          if (!wasDone && next.completed && repeatRule !== "none") {
            const baseDate = next.dueDate || getTodayISO();
            const nextDue = computeNextRepeatDate(baseDate, repeatRule);
            spawnedNext = {
              ...next,
              id: createId("t"),
              status: "todo",
              completed: false,
              dueDate: nextDue,
              subtasks: next.subtasks.map((st) => ({
                ...st,
                id: createId("st"),
                completed: false,
              })),
              updatedAt: now + 1,
              deletedAt: null,
              deviceId: dev,
            };
            // Mark finished history copy as non-repeating so toggling it won't double-spawn
            next.repeat = undefined;
          }
          return next;
        });
        return {
          ...prev,
          tasks: spawnedNext ? [spawnedNext, ...nextTasks] : nextTasks,
        };
      });
    },
    [commit, workspace.deviceId]
  );

  const deleteTask = useCallback(
    (taskId: string) => {
      const now = Date.now();
      commit((prev) => {
        const target = prev.tasks.find((t) => t.id === taskId);
        if (target) pushUndo(target.title, prev);
        return {
          ...prev,
          tasks: prev.tasks.filter((t) => t.id !== taskId),
          events: prev.events.map((ev) =>
            ev.linkedTaskIds.includes(taskId)
              ? {
                  ...ev,
                  linkedTaskIds: ev.linkedTaskIds.filter((id) => id !== taskId),
                  updatedAt: now,
                }
              : ev
          ),
        };
      });
    },
    [commit, pushUndo]
  );

  // --- Calendar Events ---
  const addEvent = useCallback(
    (payload: Omit<CalendarEvent, "id">) => {
      const ev: CalendarEvent = { ...payload, id: createId("e"), ...stamp() };
      commit((prev) => ({ ...prev, events: [...prev.events, ev] }));
      return ev;
    },
    [commit, workspace.deviceId]
  );

  const updateEvent = useCallback(
    (eventId: string, patch: Partial<CalendarEvent>) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => ({
        ...prev,
        events: prev.events.map((ev) =>
          ev.id === eventId ? { ...ev, ...patch, updatedAt: now, deviceId: dev } : ev
        ),
      }));
    },
    [commit, workspace.deviceId]
  );

  const deleteEvent = useCallback(
    (eventId: string) => {
      commit((prev) => {
        const target = prev.events.find((ev) => ev.id === eventId);
        if (target) pushUndo(target.title, prev);
        return {
          ...prev,
          events: prev.events.filter((ev) => ev.id !== eventId),
        };
      });
    },
    [commit, pushUndo]
  );

  const scheduleTaskToEvent = useCallback(
    (task: TaskItem, date: string, startTime = "15:00", endTime = "16:00") => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => {
        const newEv: CalendarEvent = {
          id: createId("e"),
          title: task.title,
          date,
          startTime,
          endTime,
          color: task.priority === "high" ? "rose" : "indigo",
          linkedTaskIds: [task.id],
          linkedNoteIds: task.linkedNoteId ? [task.linkedNoteId] : [],
          updatedAt: now,
          deletedAt: null,
          deviceId: dev,
        };
        return {
          ...prev,
          events: [...prev.events, newEv],
          tasks: prev.tasks.map((t) =>
            t.id === task.id
              ? { ...t, dueDate: date, scheduledTime: startTime, updatedAt: now }
              : t
          ),
        };
      });
    },
    [commit, workspace.deviceId]
  );

  // --- Habits ---
  const addHabit = useCallback(
    (name: string, color?: HabitColor) => {
      const presetOrder: HabitColor[] = [
        "indigo",
        "emerald",
        "amber",
        "teal",
        "sky",
        "violet",
        "coral",
        "rose",
      ];
      commit((prev) => {
        const used = new Set(prev.habits.map((h) => h.color));
        const autoColor =
          color ??
          presetOrder.find((c) => !used.has(c)) ??
          presetOrder[prev.habits.length % presetOrder.length];
        const habit: HabitItem = {
          id: createId("h"),
          name: name.trim(),
          color: autoColor,
          completedDates: [],
          ...stamp(),
        };
        return { ...prev, habits: [...prev.habits, habit] };
      });
    },
    [commit, workspace.deviceId]
  );

  const toggleHabitDate = useCallback(
    (habitId: string, dateISO: string = getTodayISO()) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => ({
        ...prev,
        habits: prev.habits.map((h) => {
          if (h.id !== habitId) return h;
          const exists = h.completedDates.includes(dateISO);
          return {
            ...h,
            completedDates: exists
              ? h.completedDates.filter((d) => d !== dateISO)
              : [...h.completedDates, dateISO],
            updatedAt: now,
            deviceId: dev,
          };
        }),
      }));
    },
    [commit, workspace.deviceId]
  );

  const deleteHabit = useCallback(
    (habitId: string) => {
      commit((prev) => {
        const target = prev.habits.find((h) => h.id === habitId);
        if (target) pushUndo(target.name, prev);
        return {
          ...prev,
          habits: prev.habits.filter((h) => h.id !== habitId),
        };
      });
    },
    [commit, pushUndo]
  );

  // --- Notes & Folders ---
  const addNotePage = useCallback(
    (
      title = "未命名笔记",
      icon = "📝",
      initialBlocks?: NoteBlock[],
      meta?: { folderId?: string | null; isFavorite?: boolean; sourceUrl?: string }
    ) => {
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      const now = Date.now();
      const page: NotePage = {
        id: createId("n"),
        icon,
        title,
        updatedAt: getTodayISO(),
        folderId: meta?.folderId ?? "f-work",
        isFavorite: meta?.isFavorite ?? false,
        lastOpenedAt: now,
        sourceUrl: meta?.sourceUrl,
        deletedAt: null,
        deviceId: dev,
        blocks:
          initialBlocks && initialBlocks.length > 0
            ? initialBlocks.map((b) => ({
                ...b,
                updatedAt: b.updatedAt ?? now,
                deletedAt: b.deletedAt ?? null,
                deviceId: b.deviceId ?? dev,
              }))
            : [
                {
                  id: createId("b"),
                  blockType: "h1",
                  content: title,
                  updatedAt: now,
                  deletedAt: null,
                  deviceId: dev,
                },
                {
                  id: createId("b"),
                  blockType: "paragraph",
                  content: "",
                  updatedAt: now,
                  deletedAt: null,
                  deviceId: dev,
                },
              ],
      };
      commit((prev) => ({ ...prev, notes: [page, ...prev.notes] }));
      return page;
    },
    [commit, workspace.deviceId]
  );

  const toggleNoteFavorite = useCallback(
    (noteId: string) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId
            ? { ...n, isFavorite: !n.isFavorite, lastOpenedAt: now, deviceId: dev }
            : n
        ),
      }));
    },
    [commit, workspace.deviceId]
  );

  const touchNoteOpened = useCallback(
    (noteId: string) => {
      const now = Date.now();
      commit((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId ? { ...n, lastOpenedAt: now } : n
        ),
      }));
    },
    [commit]
  );

  const moveNoteToFolder = useCallback(
    (noteId: string, folderId: string | null) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId
            ? { ...n, folderId, lastOpenedAt: now, deviceId: dev }
            : n
        ),
      }));
    },
    [commit, workspace.deviceId]
  );

  const addFolder = useCallback(
    (name: string, icon = "📁") => {
      const folder: NoteFolder = {
        id: createId("f"),
        name: name.trim(),
        icon,
        ...stamp(),
      };
      commit((prev) => ({
        ...prev,
        folders: [...(prev.folders ?? DEFAULT_FOLDERS), folder],
      }));
      return folder;
    },
    [commit, workspace.deviceId]
  );

  const deleteFolder = useCallback(
    (folderId: string) => {
      const now = Date.now();
      commit((prev) => ({
        ...prev,
        folders: (prev.folders ?? DEFAULT_FOLDERS).filter((f) => f.id !== folderId),
        notes: prev.notes.map((n) =>
          n.folderId === folderId ? { ...n, folderId: null, lastOpenedAt: now } : n
        ),
      }));
    },
    [commit]
  );

  // --- RSS Feeds ---
  const addRssFeed = useCallback(
    async (url: string, title?: string, category?: string) => {
      const isZh = (settings.locale ?? "zh-CN") === "zh-CN";
      const normalized = /^https?:\/\//i.test(url.trim())
        ? url.trim()
        : `https://${url.trim()}`;
      const fetched = await fetchRssUrl(normalized);
      let hostname = normalized;
      try {
        hostname = new URL(normalized).hostname;
      } catch {
        // keep normalized
      }
      const feed: RssFeed = {
        id: createId("feed"),
        title: title?.trim() || fetched.result?.feedTitle || hostname,
        url: normalized,
        category: category ?? (isZh ? "订阅" : "Feed"),
        lastFetchedAt: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
        items:
          fetched.result && fetched.result.items.length > 0
            ? fetched.result.items
            : [
                {
                  id: createId("art"),
                  title: title?.trim() || hostname,
                  link: normalized,
                  pubDate: getTodayISO(),
                  summary: isZh
                    ? "已加入订阅列表，点击刷新可查看最新文章。"
                    : "Added to your feeds. Click refresh to check for new posts.",
                  read: false,
                },
              ],
      };
      commit((prev) => ({
        ...prev,
        rssFeeds: [feed, ...(prev.rssFeeds ?? DEFAULT_RSS_FEEDS)],
      }));
      return { feed, fetchedLive: fetched.fetchedLive, error: fetched.error };
    },
    [commit, settings.locale]
  );

  const refreshRssFeed = useCallback(
    async (feedId: string) => {
      const target = (workspace.rssFeeds ?? DEFAULT_RSS_FEEDS).find(
        (f) => f.id === feedId
      );
      if (!target) return { fetchedLive: false, error: "Feed not found" };
      const fetched = await fetchRssUrl(target.url);
      if (fetched.result && fetched.result.items.length > 0) {
        commit((prev) => ({
          ...prev,
          rssFeeds: (prev.rssFeeds ?? DEFAULT_RSS_FEEDS).map((f) =>
            f.id === feedId
              ? {
                  ...f,
                  title: fetched.result?.feedTitle || f.title,
                  lastFetchedAt: new Date().toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                  items: fetched.result!.items,
                }
              : f
          ),
        }));
      }
      return { fetchedLive: fetched.fetchedLive, error: fetched.error };
    },
    [workspace.rssFeeds, commit]
  );

  const deleteRssFeed = useCallback(
    (feedId: string) => {
      commit((prev) => {
        const list = prev.rssFeeds ?? DEFAULT_RSS_FEEDS;
        const target = list.find((f) => f.id === feedId);
        if (target) pushUndo(target.title, prev);
        return {
          ...prev,
          rssFeeds: list.filter((f) => f.id !== feedId),
        };
      });
    },
    [commit, pushUndo]
  );

  const markRssArticleRead = useCallback(
    (feedId: string, articleId: string) => {
      commit((prev) => ({
        ...prev,
        rssFeeds: (prev.rssFeeds ?? DEFAULT_RSS_FEEDS).map((f) =>
          f.id === feedId
            ? {
                ...f,
                items: f.items.map((art) =>
                  art.id === articleId ? { ...art, read: true } : art
                ),
              }
            : f
        ),
      }));
    },
    [commit]
  );

  const saveRssArticleToNote = useCallback(
    (feedId: string, article: RssArticle) => {
      const blocks: NoteBlock[] = [
        { id: createId("b"), blockType: "h1", content: article.title },
        {
          id: createId("b"),
          blockType: "callout",
          content: `来源文章：[${article.link}](${article.link}) · 发布于 ${article.pubDate}`,
        },
        { id: createId("b"), blockType: "paragraph", content: article.summary },
        { id: createId("b"), blockType: "h2", content: "阅读笔记与摘录" },
        { id: createId("b"), blockType: "todo", content: "提炼文章核心观点", checked: false },
      ];
      const page = addNotePage(article.title, "📡", blocks, {
        folderId: "f-rss",
        sourceUrl: article.link,
      });
      commit((prev) => ({
        ...prev,
        rssFeeds: (prev.rssFeeds ?? DEFAULT_RSS_FEEDS).map((f) =>
          f.id === feedId
            ? {
                ...f,
                items: f.items.map((art) =>
                  art.id === article.id
                    ? { ...art, read: true, savedNoteId: page.id }
                    : art
                ),
              }
            : f
        ),
      }));
      return page;
    },
    [addNotePage, commit]
  );

  const updateNotePage = useCallback(
    (noteId: string, patch: Partial<NotePage>) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => {
          if (n.id !== noteId) return n;
          let nextBlocks = n.blocks;
          if (patch.blocks) {
            const prevBlockMap = new Map(n.blocks.map((b) => [b.id, b]));
            nextBlocks = patch.blocks.map((b) => {
              const old = prevBlockMap.get(b.id);
              const changed =
                !old ||
                old.blockType !== b.blockType ||
                old.content !== b.content ||
                old.checked !== b.checked ||
                old.linkedEntityId !== b.linkedEntityId;
              if (changed) {
                return {
                  ...b,
                  updatedAt: now,
                  deletedAt: b.deletedAt ?? null,
                  deviceId: dev,
                };
              }
              return {
                ...b,
                updatedAt: b.updatedAt ?? old.updatedAt ?? now,
                deletedAt: b.deletedAt ?? old.deletedAt ?? null,
                deviceId: b.deviceId ?? old.deviceId ?? dev,
              };
            });
          }
          return {
            ...n,
            ...patch,
            blocks: nextBlocks,
            updatedAt: getTodayISO(),
            lastOpenedAt: now,
            deviceId: dev,
          };
        }),
      }));
    },
    [commit, workspace.deviceId]
  );

  const deleteNotePage = useCallback(
    (noteId: string) => {
      commit((prev) => {
        const target = prev.notes.find((n) => n.id === noteId);
        if (target) pushUndo(target.title, prev);
        return {
          ...prev,
          notes: prev.notes.filter((n) => n.id !== noteId),
        };
      });
    },
    [commit, pushUndo]
  );

  const appendNoteBlock = useCallback(
    (noteId: string, blockType: BlockType, content = "", linkedEntityId?: string) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      const block: NoteBlock = {
        id: createId("b"),
        blockType,
        content,
        checked: blockType === "todo" ? false : undefined,
        linkedEntityId,
        updatedAt: now,
        deletedAt: null,
        deviceId: dev,
      };
      commit((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId
            ? {
                ...n,
                updatedAt: getTodayISO(),
                lastOpenedAt: now,
                deviceId: dev,
                blocks: [...n.blocks, block],
              }
            : n
        ),
      }));
    },
    [commit, workspace.deviceId]
  );

  // --- Bulk RSS Import ---
  const importRssFeeds = useCallback(
    (incoming: { title: string; url: string; category?: string }[]): number => {
      let added = 0;
      commit((prev) => {
        const existing = prev.rssFeeds ?? DEFAULT_RSS_FEEDS;
        const urlSet = new Set(existing.map((f) => f.url.trim().toLowerCase()));
        const nextNew: RssFeed[] = [];
        for (const item of incoming) {
          const cleanUrl = item.url.trim();
          if (!cleanUrl || urlSet.has(cleanUrl.toLowerCase())) continue;
          urlSet.add(cleanUrl.toLowerCase());
          nextNew.push({
            id: createId("feed"),
            title: item.title.trim() || cleanUrl.replace(/^https?:\/\//, "").split("/")[0],
            url: cleanUrl,
            category: item.category?.trim() || "导入",
            items: [],
          });
        }
        added = nextNew.length;
        return { ...prev, rssFeeds: [...nextNew, ...existing] };
      });
      return added;
    },
    [commit]
  );

  // --- Bookmarks & Prompts (Vault) ---
  const addBookmark = useCallback(
    (payload: { title: string; url: string; category?: string; pinned?: boolean }) => {
      const rawUrl = payload.url.trim();
      const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
      const item: BookmarkItem = {
        id: createId("bm"),
        title:
          payload.title.trim() ||
          normalizedUrl.replace(/^https?:\/\//, "").split("/")[0],
        url: normalizedUrl,
        category: payload.category?.trim() || "常用",
        pinned: payload.pinned ?? false,
        ...stamp(),
      };
      commit((prev) => ({
        ...prev,
        bookmarks: [item, ...(prev.bookmarks ?? DEFAULT_BOOKMARKS)],
      }));
      return item;
    },
    [commit, workspace.deviceId]
  );

  const updateBookmark = useCallback(
    (id: string, patch: Partial<BookmarkItem>) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => ({
        ...prev,
        bookmarks: (prev.bookmarks ?? DEFAULT_BOOKMARKS).map((b) =>
          b.id === id ? { ...b, ...patch, updatedAt: now, deviceId: dev } : b
        ),
      }));
    },
    [commit, workspace.deviceId]
  );

  const deleteBookmark = useCallback(
    (id: string) => {
      commit((prev) => {
        const list = prev.bookmarks ?? DEFAULT_BOOKMARKS;
        const target = list.find((b) => b.id === id);
        if (target) pushUndo(target.title, prev);
        return {
          ...prev,
          bookmarks: list.filter((b) => b.id !== id),
        };
      });
    },
    [commit, pushUndo]
  );

  const importBookmarks = useCallback(
    (incoming: { title: string; url: string; category?: string }[]): number => {
      let added = 0;
      commit((prev) => {
        const existing = prev.bookmarks ?? DEFAULT_BOOKMARKS;
        const urlSet = new Set(existing.map((b) => b.url.trim().toLowerCase()));
        const nextNew: BookmarkItem[] = [];
        for (const item of incoming) {
          const rawUrl = item.url.trim();
          if (!/^https?:\/\//i.test(rawUrl)) continue;
          if (urlSet.has(rawUrl.toLowerCase())) continue;
          urlSet.add(rawUrl.toLowerCase());
          nextNew.push({
            id: createId("bm"),
            title:
              item.title.trim() ||
              rawUrl.replace(/^https?:\/\//, "").split("/")[0],
            url: rawUrl,
            category: item.category?.trim() || "导入",
            pinned: false,
            updatedAt: Date.now(),
            deletedAt: null,
          });
        }
        added = nextNew.length;
        return { ...prev, bookmarks: [...nextNew, ...existing] };
      });
      return added;
    },
    [commit]
  );

  const addPrompt = useCallback(
    (payload: { title: string; content: string; category?: string; pinned?: boolean }) => {
      const item: PromptSnippet = {
        id: createId("pr"),
        title: payload.title.trim() || "新提示语",
        content: payload.content.trim(),
        category: payload.category?.trim() || "常用",
        pinned: payload.pinned ?? false,
        usageCount: 0,
        ...stamp(),
      };
      commit((prev) => ({
        ...prev,
        prompts: [item, ...(prev.prompts ?? DEFAULT_PROMPTS)],
      }));
      return item;
    },
    [commit, workspace.deviceId]
  );

  const updatePrompt = useCallback(
    (id: string, patch: Partial<PromptSnippet>) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => ({
        ...prev,
        prompts: (prev.prompts ?? DEFAULT_PROMPTS).map((p) =>
          p.id === id ? { ...p, ...patch, updatedAt: now, deviceId: dev } : p
        ),
      }));
    },
    [commit, workspace.deviceId]
  );

  const deletePrompt = useCallback(
    (id: string) => {
      commit((prev) => {
        const list = prev.prompts ?? DEFAULT_PROMPTS;
        const target = list.find((p) => p.id === id);
        if (target) pushUndo(target.title, prev);
        return {
          ...prev,
          prompts: list.filter((p) => p.id !== id),
        };
      });
    },
    [commit, pushUndo]
  );

  const bumpPromptUsage = useCallback(
    (id: string) => {
      const now = Date.now();
      const dev = workspace.deviceId ?? getOrCreateDeviceId();
      commit((prev) => ({
        ...prev,
        prompts: (prev.prompts ?? DEFAULT_PROMPTS).map((p) =>
          p.id === id
            ? { ...p, usageCount: (p.usageCount ?? 0) + 1, updatedAt: now, deviceId: dev }
            : p
        ),
      }));
    },
    [commit, workspace.deviceId]
  );

  const importPrompts = useCallback(
    (incoming: { title: string; content: string; category?: string }[]): number => {
      let added = 0;
      commit((prev) => {
        const existing = prev.prompts ?? DEFAULT_PROMPTS;
        const nextNew: PromptSnippet[] = [];
        for (const item of incoming) {
          if (!item.content.trim()) continue;
          nextNew.push({
            id: createId("pr"),
            title: item.title.trim() || item.content.trim().slice(0, 18),
            content: item.content.trim(),
            category: item.category?.trim() || "导入",
            pinned: false,
            usageCount: 0,
            updatedAt: Date.now(),
            deletedAt: null,
          });
        }
        added = nextNew.length;
        return { ...prev, prompts: [...nextNew, ...existing] };
      });
      return added;
    },
    [commit]
  );

  // --- Merge External Synced Entities (MCP / CLI Skill) ---
  const mergeExternalEntities = useCallback(
    (payload: {
      tasks?: TaskItem[];
      events?: CalendarEvent[];
      notes?: NotePage[];
    }) => {
      commit((prev) => {
        const mergeById = <T extends { id: string }>(
          existing: T[],
          incoming: T[]
        ): T[] => {
          if (incoming.length === 0) return existing;
          const map = new Map(existing.map((x) => [x.id, x]));
          const next = [...existing];
          for (const item of incoming) {
            if (map.has(item.id)) {
              const idx = next.findIndex((x) => x.id === item.id);
              if (idx >= 0) next[idx] = item;
            } else {
              next.unshift(item);
            }
          }
          return next;
        };

        return {
          ...prev,
          tasks: mergeById(prev.tasks, payload.tasks ?? []),
          events: mergeById(prev.events, payload.events ?? []),
          notes: mergeById(prev.notes, payload.notes ?? []),
        };
      });
    },
    [commit]
  );

  // --- Settings & Import/Reset ---
  const updateSettings = useCallback(
    (patch: Partial<UserSettings>) => {
      commit((prev) => ({
        ...prev,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(prev.settings ?? {}),
          ...patch,
          palette: normalizePalette(patch.palette ?? prev.settings?.palette),
          sync: {
            ...DEFAULT_SYNC_SETTINGS,
            ...(prev.settings?.sync ?? {}),
            ...(patch.sync ?? {}),
            conflictPolicy: "lww",
          },
        },
      }));
    },
    [commit]
  );

  const replaceWorkspace = useCallback(
    (next: WorkspaceSnapshot) => {
      commit(() => ({
        ...next,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(next.settings ?? {}),
          palette: normalizePalette(next.settings?.palette),
          sync: {
            ...DEFAULT_SYNC_SETTINGS,
            ...(next.settings?.sync ?? {}),
            conflictPolicy: "lww",
          },
        },
      }));
      refreshStorageStatus();
    },
    [commit, refreshStorageStatus]
  );

  const resetDemoWorkspace = useCallback(() => {
    replaceWorkspace(createSeedWorkspace(workspace.deviceId ?? getOrCreateDeviceId()));
  }, [replaceWorkspace, workspace.deviceId]);

  const locale = settings.locale ?? "zh-CN";
  const t = useCallback(createTranslator(locale), [locale]);

  return {
    ready,
    appInfo,
    storageStatus,
    refreshStorageStatus,
    workspace,
    settings,
    locale,
    t,
    addTask,
    updateTask,
    deleteTask,
    addEvent,
    updateEvent,
    deleteEvent,
    scheduleTaskToEvent,
    addHabit,
    toggleHabitDate,
    deleteHabit,
    addNotePage,
    toggleNoteFavorite,
    touchNoteOpened,
    moveNoteToFolder,
    addFolder,
    deleteFolder,
    updateNotePage,
    deleteNotePage,
    appendNoteBlock,
    addRssFeed,
    refreshRssFeed,
    deleteRssFeed,
    markRssArticleRead,
    saveRssArticleToNote,
    importRssFeeds,
    addBookmark,
    updateBookmark,
    deleteBookmark,
    importBookmarks,
    addPrompt,
    updatePrompt,
    deletePrompt,
    bumpPromptUsage,
    importPrompts,
    mergeExternalEntities,
    undoNotice,
    performUndo,
    dismissUndo,
    updateSettings,
    replaceWorkspace,
    resetDemoWorkspace,
  };
}

export type WorkspaceStore = ReturnType<typeof useWorkspace>;
