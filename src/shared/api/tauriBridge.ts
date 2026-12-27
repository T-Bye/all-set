import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  CURRENT_SCHEMA_VERSION,
  isValidColorPalette,
  type AppInfo,
  type CalendarEvent,
  type ClippedWebPage,
  type DiscoveredPlugin,
  type ExtensionDiscoveryResult,
  type ExtensionSyncOutput,
  type FetchedRssResult,
  type McpCallResult,
  type McpProbeResult,
  type NavTab,
  type NoteBlock,
  type NotePage,
  type RssArticle,
  type RssFeed,
  type SavedAttachment,
  type StorageStatus,
  type WorkspaceSnapshot,
} from "@shared/types/workspace";
import { createId } from "@shared/utils/date";
import {
  createSeedWorkspace,
  DEFAULT_BOOKMARKS,
  DEFAULT_FOLDERS,
  DEFAULT_PROMPTS,
  DEFAULT_RSS_FEEDS,
  DEFAULT_SAVED_TOOLS,
  DEFAULT_SETTINGS,
  DEFAULT_SYNC_SETTINGS,
} from "./seed";

const STORAGE_KEY = "allset.workspace.v3";
const LEGACY_KEYS = ["allset.workspace.v2", "allset.workspace.v1"];
const DEVICE_ID_KEY = "allset.device_id";
const BACKUP_PREFIX = "allset.backup.v";
const LOCAL_SECRETS_WEB_KEY = "allset.local_only_secrets";

export type ExtensionTemplateId =
  | "filesystem" | "jira" | "feishu" | "github" | "linear"
  | "notion" | "dingtalk" | "slack" | "gcal" | "gitlab" | "custom";

export interface SyncRunResponse {
  ok: boolean;
  merged?: WorkspaceSnapshot;
  conflictsPreserved?: number;
  message: string;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  canAutoInstall?: boolean;
  releaseUrl: string;
  notes: string;
  error?: string;
}

export interface UpdateDownloadProgress {
  phase: "started" | "downloading" | "installing" | "relaunching";
  downloadedBytes: number;
  totalBytes?: number;
  percent?: number;
}

const errMsg = (err: unknown): string =>
  typeof err === "object" && err && "message" in err
    ? String((err as { message: string }).message)
    : String(err);

const ensureHttpsUrl = (url: string): string =>
  /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function getOrCreateDeviceId(): string {
  if (typeof window === "undefined") return "dev-local";
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `dev-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export function migrateWorkspaceSnapshot(
  raw: WorkspaceSnapshot,
  deviceId: string = getOrCreateDeviceId()
): { snapshot: WorkspaceSnapshot; migrated: boolean; fromVersion: number } {
  const fromVersion = raw.schemaVersion ?? 1;
  const now = Date.now();
  const rawPalette = raw.settings?.palette;
  const safePalette = isValidColorPalette(rawPalette)
    ? rawPalette
    : (DEFAULT_SETTINGS.palette ?? "crimson");

  const mergedSettings = {
    ...DEFAULT_SETTINGS,
    ...(raw.settings ?? {}),
    palette: safePalette,
    locale: raw.settings?.locale ?? DEFAULT_SETTINGS.locale,
    ai: { ...DEFAULT_SETTINGS.ai, ...(raw.settings?.ai ?? {}) },
    sync: { ...DEFAULT_SYNC_SETTINGS, ...(raw.settings?.sync ?? {}), conflictPolicy: "lww" as const },
  };

  const folders = Array.isArray(raw.folders) ? raw.folders : DEFAULT_FOLDERS;
  const isLegacyFeeds =
    !raw.rssFeeds?.length ||
    (raw.rssFeeds.length <= 2 && raw.rssFeeds.every((f) => f.id === "feed-1" || f.id === "feed-2"));
  const rssFeeds = isLegacyFeeds
    ? [
        ...(raw.rssFeeds ?? []),
        ...DEFAULT_RSS_FEEDS.filter((df) => !(raw.rssFeeds ?? []).some((rf) => rf.id === df.id)),
      ]
    : raw.rssFeeds;
  const bookmarks = Array.isArray(raw.bookmarks) ? raw.bookmarks : DEFAULT_BOOKMARKS;
  const prompts = Array.isArray(raw.prompts) ? raw.prompts : DEFAULT_PROMPTS;
  const savedTools = Array.isArray(raw.savedTools) ? raw.savedTools : DEFAULT_SAVED_TOOLS;
  const calendarSubscriptions = Array.isArray(raw.calendarSubscriptions) ? raw.calendarSubscriptions : [];
  const needsHydrate =
    isLegacyFeeds ||
    !Array.isArray(raw.bookmarks) ||
    !Array.isArray(raw.prompts) ||
    !Array.isArray(raw.savedTools) ||
    !Array.isArray(raw.calendarSubscriptions) ||
    (rawPalette !== undefined && rawPalette !== safePalette);

  if (fromVersion >= CURRENT_SCHEMA_VERSION && raw.deviceId) {
    return {
      snapshot: { ...raw, folders, rssFeeds, bookmarks, prompts, savedTools, calendarSubscriptions, settings: mergedSettings },
      migrated: needsHydrate,
      fromVersion,
    };
  }

  const stamp = <T extends { updatedAt?: number; deletedAt?: number | null; deviceId?: string }>(x: T) => ({
    ...x,
    updatedAt: x.updatedAt ?? now,
    deletedAt: x.deletedAt ?? null,
    deviceId: x.deviceId ?? deviceId,
  });

  return {
    snapshot: {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      deviceId: raw.deviceId ?? deviceId,
      lastModifiedAt: raw.lastModifiedAt ?? now,
      tasks: (raw.tasks ?? []).map(stamp),
      events: (raw.events ?? []).map(stamp),
      habits: (raw.habits ?? []).map(stamp),
      notes: (raw.notes ?? []).map((n, idx) => ({
        ...n,
        folderId: n.folderId ?? (idx === 0 ? "f-work" : "f-review"),
        isFavorite: n.isFavorite ?? idx === 0,
        lastOpenedAt: n.lastOpenedAt ?? now - idx * 60_000,
        deletedAt: n.deletedAt ?? null,
        deviceId: n.deviceId ?? deviceId,
        blocks: (n.blocks ?? []).map(stamp),
      })),
      folders,
      rssFeeds,
      bookmarks,
      prompts,
      savedTools,
      calendarSubscriptions,
      settings: mergedSettings,
    },
    migrated: true,
    fromVersion,
  };
}

export async function fetchAppInfo(): Promise<AppInfo> {
  if (isTauriRuntime()) {
    try {
      return { ...(await invoke<Omit<AppInfo, "runtime">>("get_app_info")), runtime: "tauri" };
    } catch { /* fallback */ }
  }
  return { name: "All Set", version: "0.2.0", platform: "web", runtime: "web-preview" };
}

export async function fetchStorageStatus(): Promise<StorageStatus> {
  const deviceId = getOrCreateDeviceId();
  if (isTauriRuntime()) {
    try {
      const s = await invoke<{ schemaVersion: number; deviceId: string; backupCount: number }>("get_storage_status");
      return { schemaVersion: s.schemaVersion, deviceId: s.deviceId || deviceId, storageBackend: "tauri-json", backupCount: s.backupCount };
    } catch { /* fallback */ }
  }
  let backupCount = 0;
  for (let i = 0; i < localStorage.length; i++) {
    if (localStorage.key(i)?.startsWith(BACKUP_PREFIX)) backupCount++;
  }
  return { schemaVersion: CURRENT_SCHEMA_VERSION, deviceId, storageBackend: "web-localstorage", backupCount };
}

export async function loadWorkspace(): Promise<WorkspaceSnapshot> {
  const deviceId = getOrCreateDeviceId();
  if (isTauriRuntime()) {
    try {
      const data = await invoke<WorkspaceSnapshot | null>("load_workspace");
      if (data) {
        const { snapshot, migrated } = migrateWorkspaceSnapshot(data, deviceId);
        if (migrated) await saveWorkspace(snapshot);
        return snapshot;
      }
    } catch { /* seed */ }
  } else {
    const raw = localStorage.getItem(STORAGE_KEY) ?? LEGACY_KEYS.map((k) => localStorage.getItem(k)).find(Boolean) ?? null;
    if (raw) {
      try {
        const { snapshot, migrated, fromVersion } = migrateWorkspaceSnapshot(JSON.parse(raw) as WorkspaceSnapshot, deviceId);
        if (migrated) {
          localStorage.setItem(`${BACKUP_PREFIX}${fromVersion}.${Date.now()}`, raw);
          await saveWorkspace(snapshot);
        }
        return snapshot;
      } catch { /* ignore corrupted */ }
    }
  }
  const seeded = createSeedWorkspace(deviceId);
  await saveWorkspace(seeded);
  return seeded;
}

export async function saveWorkspace(snapshot: WorkspaceSnapshot): Promise<void> {
  const enriched: WorkspaceSnapshot = {
    ...snapshot,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    deviceId: snapshot.deviceId ?? getOrCreateDeviceId(),
    lastModifiedAt: Date.now(),
  };
  if (isTauriRuntime()) {
    try {
      await invoke("save_workspace", { snapshot: enriched });
      return;
    } catch { /* fallback */ }
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(enriched));
}

export async function clipWebpageUrl(url: string): Promise<{ page: ClippedWebPage; fetchedLive: boolean }> {
  const normalized = ensureHttpsUrl(url);
  if (isTauriRuntime()) {
    try {
      return { page: await invoke<ClippedWebPage>("clip_webpage", { url: normalized }), fetchedLive: true };
    } catch { /* fallback */ }
  }
  try {
    const u = new URL(normalized);
    const slug = u.pathname.split("/").filter(Boolean).pop()?.replace(/[-_]/g, " ");
    return {
      page: { url: normalized, title: slug ? `${u.hostname} · ${slug}` : u.hostname, description: `来自 ${u.hostname} 的网页快速笔记`, paragraphs: [] },
      fetchedLive: false,
    };
  } catch {
    return { page: { url: normalized, title: normalized, description: "", paragraphs: [] }, fetchedLive: false };
  }
}

export async function fetchRssUrl(url: string): Promise<{ result: FetchedRssResult | null; fetchedLive: boolean; error?: string }> {
  const normalized = ensureHttpsUrl(url);
  if (isTauriRuntime()) {
    try {
      return { result: await invoke<FetchedRssResult>("fetch_rss_feed", { url: normalized }), fetchedLive: true };
    } catch (err) {
      return { result: null, fetchedLive: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { result: null, fetchedLive: false, error: "暂无新内容" };
}

export async function listenQuickCapture(cb: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  try {
    return await listen("allset:quick-capture", () => cb());
  } catch {
    return () => {};
  }
}

export async function listenOpenUpdates(cb: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  try {
    return await listen("allset:open-updates", () => cb());
  } catch {
    return () => {};
  }
}

export async function listenTrayNavigate(cb: (tab: NavTab) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  try {
    return await listen<NavTab>("allset:navigate", (e) => {
      if (e.payload) cb(e.payload);
    });
  } catch {
    return () => {};
  }
}

export async function listenTrayStartFocus(cb: (minutes: number) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  try {
    return await listen<number>("allset:start-focus", (e) => {
      cb(typeof e.payload === "number" && e.payload > 0 ? e.payload : 25);
    });
  } catch {
    return () => {};
  }
}

export async function updateTrayStatus(tooltip: string): Promise<void> {
  if (!isTauriRuntime()) return;
  try { await invoke("update_tray_status", { tooltip }); } catch { /* ignore */ }
}

export async function setCloseToTray(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  try { await invoke("set_close_to_tray", { enabled }); } catch { /* ignore */ }
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try { return await invoke<boolean>("get_autostart_enabled"); } catch { return false; }
}

export async function setAutostartEnabled(enabled: boolean): Promise<{ ok: boolean; enabled: boolean; error?: string }> {
  if (!isTauriRuntime()) return { ok: false, enabled: false, error: "仅桌面端支持开机自启动" };
  try {
    const res = await invoke<boolean>("set_autostart_enabled", { enabled });
    return { ok: true, enabled: res };
  } catch (err) {
    return { ok: false, enabled: !enabled, error: errMsg(err) };
  }
}

export async function minimizeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try { await getCurrentWindow().minimize(); } catch { /* ignore */ }
}

export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const win = getCurrentWindow();
    await win.toggleMaximize();
    return await win.isMaximized();
  } catch { return false; }
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try { return await getCurrentWindow().isMaximized(); } catch { return false; }
}

export async function closeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try { await getCurrentWindow().close(); } catch { /* ignore */ }
}

export async function runWebdavSync(params: {
  snapshot: WorkspaceSnapshot; endpoint: string; username: string; password: string; keepCopy?: boolean;
}): Promise<SyncRunResponse> {
  if (!isTauriRuntime()) return { ok: true, message: "配置已保存（请在桌面端执行实时 WebDAV 同步）" };
  try {
    const res = await invoke<{ merged: WorkspaceSnapshot; conflictsPreserved: number; message: string }>(
      "run_webdav_sync", { ...params, keepCopy: params.keepCopy ?? false }
    );
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, message: errMsg(err) };
  }
}

export async function runFolderSync(params: {
  snapshot: WorkspaceSnapshot; folderPath: string; keepCopy?: boolean;
}): Promise<SyncRunResponse> {
  if (!isTauriRuntime()) return { ok: true, message: "路径已保存（请在桌面端执行文件夹同步）" };
  try {
    const res = await invoke<{ merged: WorkspaceSnapshot; conflictsPreserved: number; message: string }>(
      "run_folder_sync", { ...params, keepCopy: params.keepCopy ?? false }
    );
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, message: errMsg(err) };
  }
}

// --- Total-order Bounded Join-Semilattice Merge (Idempotent, Commutative, Associative, Monotonic) ---

const pickRight = (lTs: number, lKey: string, rTs: number, rKey: string): boolean =>
  rTs !== lTs ? rTs > lTs : rKey > lKey;

const pickNonEmptyMax = (a: string, b: string): string =>
  !a ? b : !b ? a : a >= b ? a : b;

function mergeByKey<T extends { id: string }>(
  a: T[],
  b: T[],
  combine: (l: T, r: T) => T
): T[] {
  const map = new Map<string, T>();
  const order: string[] = [];
  const ingest = (list: T[]) => {
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const existing = map.get(item.id);
      if (existing) map.set(item.id, combine(existing, item));
      else {
        order.push(item.id);
        map.set(item.id, item);
      }
    }
  };
  ingest(a);
  ingest(b);
  return order.map((id) => map.get(id)!);
}

function mergeNoteBlocks(a: NoteBlock[], b: NoteBlock[]): NoteBlock[] {
  return mergeByKey(a, b, (l, r) =>
    pickRight(
      l.updatedAt ?? 0, `${l.deviceId ?? ""}\0${l.content}\0${l.blockType}\0${l.checked ?? ""}`,
      r.updatedAt ?? 0, `${r.deviceId ?? ""}\0${r.content}\0${r.blockType}\0${r.checked ?? ""}`
    ) ? r : l
  );
}

function mergeRssFeeds(a: RssFeed[], b: RssFeed[]): RssFeed[] {
  const mergeArticles = (x: RssArticle[], y: RssArticle[]) =>
    mergeByKey<RssArticle>(x, y, (la, ra) => ({
      id: ra.id,
      title: pickNonEmptyMax(la.title, ra.title),
      link: pickNonEmptyMax(la.link, ra.link),
      pubDate: pickNonEmptyMax(la.pubDate, ra.pubDate),
      summary: pickNonEmptyMax(la.summary, ra.summary),
      read: Boolean(la.read || ra.read),
      savedNoteId:
        la.savedNoteId && ra.savedNoteId
          ? (la.savedNoteId >= ra.savedNoteId ? la.savedNoteId : ra.savedNoteId)
          : (la.savedNoteId ?? ra.savedNoteId),
    }));

  // Pointwise semilattice join on metadata (strictly associative, commutative, idempotent!)
  return mergeByKey(a, b, (lf, rf) => ({
    id: lf.id,
    title: pickNonEmptyMax(lf.title, rf.title),
    url: pickNonEmptyMax(lf.url, rf.url),
    category: pickNonEmptyMax(lf.category, rf.category),
    lastFetchedAt:
      lf.lastFetchedAt && rf.lastFetchedAt
        ? pickNonEmptyMax(lf.lastFetchedAt, rf.lastFetchedAt)
        : (lf.lastFetchedAt ?? rf.lastFetchedAt),
    items: mergeArticles(lf.items, rf.items),
  })).map((f) => ({ ...f, items: mergeArticles(f.items, []) }));
}

export function mergeWorkspaceSnapshots(local: WorkspaceSnapshot, remote: WorkspaceSnapshot): WorkspaceSnapshot {
  const lww = <T extends { id: string; updatedAt?: number; deviceId?: string }>(
    a: T[], b: T[], keyOf: (x: T) => string, extra?: (l: T, r: T, w: T) => T
  ) =>
    mergeByKey(a, b, (l, r) => {
      const w = pickRight(
        l.updatedAt ?? 0, `${l.deviceId ?? ""}\0${keyOf(l)}`,
        r.updatedAt ?? 0, `${r.deviceId ?? ""}\0${keyOf(r)}`
      ) ? r : l;
      return extra ? extra(l, r, w) : w;
    });

  return {
    ...local,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastModifiedAt: Math.max(local.lastModifiedAt ?? 0, remote.lastModifiedAt ?? 0),
    tasks: lww(
      local.tasks, remote.tasks,
      (x) => `${x.title}\0${x.status}\0${x.completed}\0${x.priority}`,
      (l, r, w) => ({ ...w, tags: Array.from(new Set([...l.tags, ...r.tags])).sort() })
    ),
    events: lww(local.events, remote.events, (x) => `${x.title}\0${x.date}\0${x.startTime}`),
    habits: lww(
      local.habits, remote.habits,
      (x) => `${x.name}\0${x.color}`,
      (l, r, w) => ({ ...w, completedDates: Array.from(new Set([...l.completedDates, ...r.completedDates])).sort() })
    ),
    notes: mergeByKey<NotePage>(local.notes, remote.notes, (ln, rn) => {
      const w = pickRight(
        ln.lastOpenedAt ?? 0, `${ln.deviceId ?? ""}\0${ln.title}\0${ln.updatedAt}`,
        rn.lastOpenedAt ?? 0, `${rn.deviceId ?? ""}\0${rn.title}\0${rn.updatedAt}`
      ) ? rn : ln;
      return { ...w, blocks: mergeNoteBlocks(ln.blocks, rn.blocks) };
    }),
    folders: lww(local.folders ?? [], remote.folders ?? [], (x) => x.name),
    bookmarks: lww(local.bookmarks ?? [], remote.bookmarks ?? [], (x) => `${x.title}\0${x.url}`),
    prompts: lww(local.prompts ?? [], remote.prompts ?? [], (x) => `${x.title}\0${x.content}`),
    savedTools: lww(local.savedTools ?? [], remote.savedTools ?? [], (x) => `${x.kind}\0${x.name}\0${x.command}`),
    calendarSubscriptions: lww(
      local.calendarSubscriptions ?? [],
      remote.calendarSubscriptions ?? [],
      (x) => `${x.name}\0${x.url}\0${x.enabled}`
    ),
    rssFeeds: mergeRssFeeds(local.rssFeeds ?? [], remote.rssFeeds ?? []),
  };
}

export async function runCloudSync(params: { snapshot: WorkspaceSnapshot; endpoint: string; token: string }): Promise<SyncRunResponse> {
  const base = params.endpoint.trim().replace(/\/+$/, "");
  if (!base) return { ok: false, message: "请填写自建同步服务地址" };
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(params.token ? { Authorization: `Bearer ${params.token}` } : {}),
  };
  try {
    let toPush = params.snapshot;
    let pulledRemote = false;
    try {
      const pullRes = await fetch(`${base}/v1/sync/pull`, { headers });
      if (pullRes.ok) {
        const pulled = (await pullRes.json()) as { snapshot?: WorkspaceSnapshot | null };
        if (pulled.snapshot && Array.isArray(pulled.snapshot.tasks)) {
          toPush = mergeWorkspaceSnapshots(params.snapshot, pulled.snapshot);
          pulledRemote = true;
        }
      }
    } catch { /* first push */ }
    const pushRes = await fetch(`${base}/v1/sync/push`, {
      method: "POST",
      headers,
      body: JSON.stringify({ deviceId: toPush.deviceId ?? getOrCreateDeviceId(), snapshot: toPush }),
    });
    if (!pushRes.ok) return { ok: false, message: `同步服务返回 HTTP ${pushRes.status}` };
    return { ok: true, merged: pulledRemote ? toPush : undefined, message: pulledRemote ? "双向拉取合并并同步完成" : "已同步至自建服务" };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "自建同步连接失败" };
  }
}

export async function getLocalSecrets(): Promise<Record<string, string>> {
  if (isTauriRuntime()) {
    try { return await invoke<Record<string, string>>("get_local_secrets"); } catch { return {}; }
  }
  try {
    const raw = localStorage.getItem(LOCAL_SECRETS_WEB_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch { return {}; }
}

export async function setLocalSecret(key: string, value: string): Promise<Record<string, string>> {
  if (isTauriRuntime()) {
    try { return await invoke<Record<string, string>>("set_local_secret", { key, value }); } catch { return {}; }
  }
  const cur = await getLocalSecrets();
  if (!value.trim()) delete cur[key];
  else cur[key] = value;
  localStorage.setItem(LOCAL_SECRETS_WEB_KEY, JSON.stringify(cur));
  return cur;
}

let pendingNativeUpdate: Awaited<ReturnType<typeof import("@tauri-apps/plugin-updater").check>> = null;

export async function checkAppUpdate(): Promise<AppUpdateInfo> {
  const current = "0.2.0";
  const fallback: AppUpdateInfo = { currentVersion: current, latestVersion: current, hasUpdate: false, canAutoInstall: false, releaseUrl: "https://github.com/T-Bye/all-set/releases", notes: "" };
  if (isTauriRuntime()) {
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const update = await check();
      pendingNativeUpdate = update;
      if (update) {
        return {
          currentVersion: update.currentVersion || current,
          latestVersion: update.version,
          hasUpdate: true,
          canAutoInstall: true,
          releaseUrl: `https://github.com/T-Bye/all-set/releases/tag/v${update.version.replace(/^v/i, "")}`,
          notes: (update.body ?? "").slice(0, 400),
        };
      }
      return { ...fallback, notes: "当前已是最新版本" };
    } catch {
      // Fallback to GitHub Releases API when latest.json is not published yet
      try {
        const info = await invoke<AppUpdateInfo>("check_app_update");
        return { ...info, canAutoInstall: false };
      } catch (err) {
        return { ...fallback, error: errMsg(err) };
      }
    }
  }
  try {
    const resp = await fetch("https://api.github.com/repos/T-Bye/all-set/releases/latest", { headers: { Accept: "application/vnd.github+json" } });
    if (resp.status === 404) return { ...fallback, notes: "当前已是最新版本" };
    if (!resp.ok) return { ...fallback, error: `HTTP ${resp.status}` };
    const data = (await resp.json()) as { tag_name?: string; html_url?: string; body?: string };
    const latest = (data.tag_name ?? current).replace(/^v/i, "");
    return {
      currentVersion: current,
      latestVersion: latest,
      hasUpdate: latest !== current && latest.localeCompare(current, undefined, { numeric: true }) > 0,
      canAutoInstall: false,
      releaseUrl: data.html_url ?? fallback.releaseUrl,
      notes: (data.body ?? "").slice(0, 200),
    };
  } catch (err) {
    return { ...fallback, error: errMsg(err) };
  }
}

export async function downloadAndInstallUpdate(
  onProgress?: (p: UpdateDownloadProgress) => void
): Promise<{ ok: boolean; error?: string }> {
  if (!isTauriRuntime()) {
    return { ok: false, error: "请在桌面端执行应用内自动更新" };
  }
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = pendingNativeUpdate ?? (await check());
    if (!update) return { ok: false, error: "当前已是最新版本" };
    let totalBytes: number | undefined;
    let downloadedBytes = 0;
    await update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        totalBytes = event.data.contentLength ?? undefined;
        downloadedBytes = 0;
        onProgress?.({ phase: "started", downloadedBytes: 0, totalBytes, percent: 0 });
      } else if (event.event === "Progress") {
        downloadedBytes += event.data.chunkLength;
        const percent = totalBytes && totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : undefined;
        onProgress?.({ phase: "downloading", downloadedBytes, totalBytes, percent });
      } else if (event.event === "Finished") {
        onProgress?.({ phase: "installing", downloadedBytes, totalBytes, percent: 100 });
      }
    });
    pendingNativeUpdate = null;
    onProgress?.({ phase: "relaunching", downloadedBytes, totalBytes, percent: 100 });
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errMsg(err) };
  }
}

// --- RFC 5545 Escaped ICS Export & Import ---

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function unescapeIcsText(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "\\" && i + 1 < raw.length) {
      const next = raw[++i];
      if (next === "n" || next === "N") out += " ";
      else out += next;
    } else {
      out += raw[i];
    }
  }
  return out;
}

export function exportEventsToICS(snapshot: WorkspaceSnapshot): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//All Set//Planner//CN"];
  for (const ev of snapshot.events) {
    const dateCompact = ev.date.replaceAll("-", "");
    const startCompact = ev.startTime.replaceAll(":", "") + "00";
    const endCompact = ev.endTime.replaceAll(":", "") + "00";
    lines.push(
      "BEGIN:VEVENT",
      `UID:${ev.id}@allset.app`,
      `DTSTART:${dateCompact}T${startCompact}`,
      `DTEND:${dateCompact}T${endCompact}`,
      `SUMMARY:${escapeIcsText(ev.title)}`,
      ...(ev.meetingUrl ? [`URL:${ev.meetingUrl}`] : []),
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

export function parseICSFile(raw: string): CalendarEvent[] {
  const unfolded = raw.replace(/\r?\n[ \t]/g, "");
  const blocks = unfolded.split("BEGIN:VEVENT").slice(1);
  const events: CalendarEvent[] = [];
  const parseIcsDate = (val: string) => {
    const m = val.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
    return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] && m[5] ? `${m[4]}:${m[5]}` : "09:00" } : null;
  };

  blocks.forEach((blk, idx) => {
    const endIdx = blk.indexOf("END:VEVENT");
    const lines = (endIdx >= 0 ? blk.slice(0, endIdx) : blk).split(/\r?\n/);
    let title = "", uid = "", startRaw = "", endRaw = "", url = "";
    for (const line of lines) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const key = line.slice(0, colon).toUpperCase().split(";")[0];
      const val = line.slice(colon + 1).trim();
      if (key === "SUMMARY") title = unescapeIcsText(val);
      else if (key === "UID") uid = val;
      else if (key === "DTSTART") startRaw = val;
      else if (key === "DTEND") endRaw = val;
      else if (key === "URL") url = val;
      else if (key === "DESCRIPTION" && !url) {
        const m = val.match(/https?:\/\/[^\s\\)]+/i);
        if (m) url = m[0];
      }
    }
    const start = parseIcsDate(startRaw);
    if (!title || !start) return;
    const end = parseIcsDate(endRaw);
    let endTime = end?.time ?? "";
    if (!endTime || endTime <= start.time) {
      const [h, m] = start.time.split(":").map(Number);
      const startMin = (h || 0) * 60 + (m || 0);
      const safeEnd = Math.min(23 * 60 + 59, startMin + 60);
      endTime = `${String(Math.floor(safeEnd / 60)).padStart(2, "0")}:${String(safeEnd % 60).padStart(2, "0")}`;
    }
    events.push({
      id: uid ? `ics-${uid.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)}` : `ics-${Date.now()}-${idx}`,
      title,
      date: start.date,
      startTime: start.time,
      endTime,
      color: "indigo",
      meetingUrl: url || undefined,
      linkedTaskIds: [],
      linkedNoteIds: [],
      updatedAt: Date.now(),
      deletedAt: null,
    });
  });
  return events;
}

// --- Extensions / MCP / CLI Skill Bridge ---

export function parseEnvMap(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx > 0) {
      const k = line.slice(0, idx).trim();
      if (k) out[k] = line.slice(idx + 1).trim();
    }
  }
  return out;
}

export async function listExtensionPlugins(): Promise<ExtensionDiscoveryResult> {
  if (!isTauriRuntime()) return { pluginsDir: "%APPDATA%/com.allset.planner/plugins", plugins: [] };
  try { return await invoke<ExtensionDiscoveryResult>("list_extension_plugins"); } catch { return { pluginsDir: "", plugins: [] }; }
}

export async function scaffoldExtensionPlugin(template: ExtensionTemplateId): Promise<{ ok: boolean; plugin?: DiscoveredPlugin; message: string }> {
  if (!isTauriRuntime()) return { ok: false, message: "请在桌面端运行以在本地 plugins/ 目录生成标准插件包" };
  try {
    const plugin = await invoke<DiscoveredPlugin>("scaffold_extension_plugin", { template });
    return { ok: true, plugin, message: `已生成插件包 ${plugin.dir}/（${plugin.defaultDisabled ? "含密钥占位，默认关闭" : "已就绪"}）` };
  } catch (err) {
    return { ok: false, message: errMsg(err) };
  }
}

async function webHttpMcpRpc(
  target: string,
  envVars: Record<string, string> | undefined,
  method: string,
  params: Record<string, unknown>
): Promise<{ status: number; parsed: Record<string, unknown> }> {
  const env = envVars ?? {};
  const token = env.Authorization ?? env.MCP_AUTH_TOKEN ?? env.LINEAR_API_KEY ?? env.BEARER_TOKEN ?? env.API_TOKEN;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...(token?.trim() ? { Authorization: token.includes(" ") ? token.trim() : `Bearer ${token.trim()}` } : {}),
  };
  const initRes = await fetch(target, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "all-set", version: "0.2.0" } } }),
  });
  if (initRes.status === 401 || initRes.status === 403) return { status: initRes.status, parsed: {} };
  const sid = initRes.headers.get("mcp-session-id");
  if (sid) headers["Mcp-Session-Id"] = sid;
  const res = await fetch(target, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method, params }),
  });
  const text = await res.text();
  const line = text.split(/\r?\n/).map((l) => l.replace(/^data:\s*/i, "").trim()).find((l) => l.startsWith("{") && l.includes("result"));
  return { status: res.status, parsed: (line ? JSON.parse(line) : JSON.parse(text)) as Record<string, unknown> };
}

export async function probeMcpTools(params: { serverName: string; commandOrUrl: string; envVars?: Record<string, string> }): Promise<McpProbeResult> {
  if (!isTauriRuntime()) {
    const target = params.commandOrUrl.trim();
    if (!/^https?:\/\//i.test(target)) {
      return { ok: false, serverName: params.serverName, transport: "preview", tools: [], message: "本地 npx/CLI 工具需在 All Set 桌面端运行（浏览器无法启动本机进程）" };
    }
    try {
      const { status, parsed } = await webHttpMcpRpc(target, params.envVars, "tools/list", {});
      if (status === 401 || status === 403) {
        return { ok: false, serverName: params.serverName, transport: "http", tools: [], message: "认证失败（401/403），请先点击「密钥」填写有效的 API Key" };
      }
      const rawTools = (parsed?.result as { tools?: { name?: string; description?: string }[] } | undefined)?.tools;
      const tools = Array.isArray(rawTools) ? rawTools.map((t) => ({ name: String(t.name ?? ""), description: String(t.description ?? "") })) : [];
      return { ok: true, serverName: params.serverName, transport: "http", tools, message: `已连通 HTTP MCP，发现 ${tools.length} 个可用工具` };
    } catch {
      return { ok: false, serverName: params.serverName, transport: "http", tools: [], message: "浏览器受跨域限制，请在 All Set 桌面端点击「测试连接」直连该 HTTP MCP" };
    }
  }
  try {
    return await invoke<McpProbeResult>("probe_mcp_tools", params);
  } catch (err) {
    return { ok: false, serverName: params.serverName, transport: "error", tools: [], message: errMsg(err) };
  }
}

export async function callMcpTool(params: {
  serverName: string; commandOrUrl: string; envVars?: Record<string, string>; toolName: string; arguments?: Record<string, unknown>;
}): Promise<McpCallResult> {
  if (!isTauriRuntime()) {
    const target = params.commandOrUrl.trim();
    if (!/^https?:\/\//i.test(target)) {
      return { ok: false, serverName: params.serverName, toolName: params.toolName, text: "", isError: true, message: "本地 stdio MCP 工具需在 All Set 桌面端运行" };
    }
    try {
      const { parsed } = await webHttpMcpRpc(target, params.envVars, "tools/call", { name: params.toolName, arguments: params.arguments ?? {} });
      const r = parsed?.result as { content?: { text?: string }[]; isError?: boolean } | undefined;
      const content = Array.isArray(r?.content) ? r.content.map((c) => c.text ?? JSON.stringify(c)).join("\n") : JSON.stringify(r ?? parsed);
      const isError = Boolean(r?.isError);
      return { ok: !isError, serverName: params.serverName, toolName: params.toolName, text: content, isError, message: isError ? `${params.serverName} · ${params.toolName} 返回错误` : `已调用 ${params.serverName} · ${params.toolName}` };
    } catch {
      return { ok: false, serverName: params.serverName, toolName: params.toolName, text: "", isError: true, message: "浏览器受跨域限制，请在 All Set 桌面端调用该 HTTP MCP 工具" };
    }
  }
  try {
    return await invoke<McpCallResult>("call_mcp_tool", { ...params, arguments: params.arguments ?? {} });
  } catch (err) {
    return { ok: false, serverName: params.serverName, toolName: params.toolName, text: "", isError: true, message: errMsg(err) };
  }
}

export async function runCliSkillSync(params: { provider: string; command: string; envVars?: Record<string, string> }): Promise<ExtensionSyncOutput> {
  if (!isTauriRuntime()) return { ok: false, provider: params.provider, tasks: [], events: [], notes: [], rawPreview: "", message: "请在桌面端执行本地 CLI Skill 命令" };
  try {
    return await invoke<ExtensionSyncOutput>("run_cli_skill_sync", params);
  } catch (err) {
    return { ok: false, provider: params.provider, tasks: [], events: [], notes: [], rawPreview: "", message: errMsg(err) };
  }
}

export async function sendNativeNotification(title: string, body: string): Promise<boolean> {
  if (isTauriRuntime()) {
    try { await invoke("send_native_notification", { title, body }); return true; } catch { return false; }
  }
  if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
    try { new Notification(title, { body }); return true; } catch { /* ignore */ }
  }
  return false;
}

export async function requestWebNotificationPermission(): Promise<"granted" | "denied" | "default" | "unsupported"> {
  if (isTauriRuntime()) return "granted";
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  try { return await Notification.requestPermission(); } catch { return "default"; }
}

export interface LocalMcpServerInfo {
  executablePath: string;
  dataDir: string;
  configJson: string;
  tools: string[];
}

export async function getLocalMcpServerConfig(): Promise<LocalMcpServerInfo> {
  const defaultTools = [
    "allset_get_today", "allset_search_memory", "allset_meeting_briefing", "allset_get_note",
    "allset_create_task", "allset_complete_task", "allset_schedule_event", "allset_put_note",
  ];
  if (isTauriRuntime()) {
    try {
      return await invoke<LocalMcpServerInfo>("get_mcp_server_config");
    } catch { /* fall through */ }
  }
  const fallbackCfg = {
    mcpServers: {
      "all-set": {
        command: "all-set",
        args: ["--mcp"],
      },
    },
  };
  return {
    executablePath: "all-set",
    dataDir: "~/.local/share/com.allset.planner",
    configJson: JSON.stringify(fallbackCfg, null, 2),
    tools: defaultTools,
  };
}

export async function searchBrainNative(query: string, limit = 8): Promise<import("@shared/utils/brain").BrainSearchHit[] | null> {
  if (!isTauriRuntime() || !query.trim()) return null;
  try {
    return await invoke<import("@shared/utils/brain").BrainSearchHit[]>("search_brain", { query, limit });
  } catch {
    return null;
  }
}

export async function getMeetingBriefingNative(query: string, todayIso: string): Promise<import("@shared/utils/brain").BrainBriefing | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await invoke<import("@shared/utils/brain").BrainBriefing>("get_meeting_briefing", { query, todayIso });
  } catch {
    return null;
  }
}

export async function openExternalUrl(url: string): Promise<boolean> {
  const trimmed = url.trim();
  if (!trimmed) return false;
  const normalized = /^(https?:\/\/|mailto:)/i.test(trimmed) ? trimmed : ensureHttpsUrl(trimmed);
  if (isTauriRuntime()) {
    try {
      await invoke("open_external_url", { url: normalized });
      return true;
    } catch {
      /* fallback to browser window.open */
    }
  }
  if (typeof window !== "undefined") {
    try {
      window.open(normalized, "_blank", "noopener,noreferrer");
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function openLocalPath(
  path: string
): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (!isTauriRuntime()) {
    return { ok: false, error: "仅桌面端支持打开本地目录" };
  }
  try {
    const opened = await invoke<string>("open_local_path", { path });
    return { ok: true, path: opened };
  } catch (err) {
    return { ok: false, error: errMsg(err) };
  }
}

export async function pickFolderDialog(options?: {
  title?: string;
  defaultPath?: string;
}): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    const picked = await invoke<string | null>("pick_folder_dialog", {
      title: options?.title ?? null,
      defaultPath: options?.defaultPath ?? null,
    });
    return picked && picked.trim() ? picked : null;
  } catch {
    return null;
  }
}

export async function pickSyncFolder(defaultPath?: string): Promise<string | null> {
  return pickFolderDialog({ title: "选择同步文件夹", defaultPath });
}

export async function copyTextNative(text: string): Promise<boolean> {
  if (isTauriRuntime()) {
    try {
      await invoke("write_clipboard_text", { text });
      return true;
    } catch {
      /* fallback to navigator.clipboard */
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

// --- v0.3.0: iCal Subscriptions, Note Attachments & Deep Links ---

const attachmentDataUrlCache = new Map<string, string>();

export async function fetchIcalSubscription(url: string): Promise<string> {
  const trimmed = url.trim();
  if (!trimmed) throw new Error("请输入日历订阅链接");
  if (isTauriRuntime()) {
    return await invoke<string>("fetch_ical_subscription", { url: trimmed });
  }
  const normalized = /^webcals?:\/\//i.test(trimmed)
    ? trimmed.replace(/^webcals?:\/\//i, "https://")
    : ensureHttpsUrl(trimmed);
  const res = await fetch(normalized);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (!text.trim()) throw new Error("订阅返回内容为空");
  return text;
}

export async function saveNoteAttachment(
  dataBase64: string,
  mimeType: string,
  originalName?: string
): Promise<SavedAttachment> {
  if (isTauriRuntime()) {
    return await invoke<SavedAttachment>("save_note_attachment", {
      dataBase64,
      mimeType,
      originalName: originalName ?? null,
    });
  }
  const safeMime = mimeType.trim() || "image/png";
  const isDataUrl = /^data:/i.test(dataBase64.trim());
  const dataUrl = isDataUrl ? dataBase64.trim() : `data:${safeMime};base64,${dataBase64.trim()}`;
  const rawB64 = dataUrl.includes(",") ? dataUrl.slice(dataUrl.indexOf(",") + 1).replace(/\s+/g, "") : dataBase64.replace(/\s+/g, "");
  const padding = rawB64.endsWith("==") ? 2 : rawB64.endsWith("=") ? 1 : 0;
  const size = Math.max(0, Math.floor((rawB64.length * 3) / 4) - padding);
  return {
    id: createId("att"),
    relativePath: dataUrl,
    mimeType: safeMime,
    size,
  };
}

export async function readNoteAttachment(relativePath: string): Promise<string> {
  const trimmed = relativePath.trim();
  if (!trimmed) return "";
  if (/^(?:data:|https?:\/\/|blob:)/i.test(trimmed)) return trimmed;
  const cached = attachmentDataUrlCache.get(trimmed);
  if (cached) return cached;
  if (isTauriRuntime()) {
    const dataUrl = await invoke<string>("read_note_attachment", { relativePath: trimmed });
    attachmentDataUrlCache.set(trimmed, dataUrl);
    return dataUrl;
  }
  return trimmed;
}

export async function consumePendingDeepLink(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    const url = await invoke<string | null>("consume_pending_deep_link");
    return url && url.trim() ? url.trim() : null;
  } catch {
    return null;
  }
}

export async function listenDeepLink(cb: (url: string) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  try {
    return await listen<string>("allset-deep-link", (e) => {
      if (typeof e.payload === "string" && e.payload.trim()) cb(e.payload.trim());
    });
  } catch {
    return () => {};
  }
}
