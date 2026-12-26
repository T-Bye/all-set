import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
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
  type NoteBlock,
  type NotePage,
  type RssArticle,
  type RssFeed,
  type StorageStatus,
  type WorkspaceSnapshot,
} from "@shared/types/workspace";
import {
  createSeedWorkspace,
  DEFAULT_BOOKMARKS,
  DEFAULT_FOLDERS,
  DEFAULT_PROMPTS,
  DEFAULT_RSS_FEEDS,
  DEFAULT_SETTINGS,
  DEFAULT_SYNC_SETTINGS,
} from "./seed";

const STORAGE_KEY = "allset.workspace.v3";
const LEGACY_KEYS = ["allset.workspace.v2", "allset.workspace.v1"];
const DEVICE_ID_KEY = "allset.device_id";
const BACKUP_PREFIX = "allset.backup.v";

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
  const paletteNormalized = rawPalette !== undefined && rawPalette !== safePalette;

  const mergedSettings = {
    ...DEFAULT_SETTINGS,
    ...(raw.settings ?? {}),
    palette: safePalette,
    locale: raw.settings?.locale ?? DEFAULT_SETTINGS.locale,
    ai: { ...DEFAULT_SETTINGS.ai, ...(raw.settings?.ai ?? {}) },
    calendarSync: {
      ...DEFAULT_SETTINGS.calendarSync,
      ...(raw.settings?.calendarSync ?? {}),
    },
    sync: {
      ...DEFAULT_SYNC_SETTINGS,
      ...(raw.settings?.sync ?? {}),
      conflictPolicy: "lww" as const,
    },
  };

  const folders =
    raw.folders && raw.folders.length > 0 ? raw.folders : DEFAULT_FOLDERS;
  const isLegacyDefaultFeeds =
    !raw.rssFeeds ||
    raw.rssFeeds.length === 0 ||
    (raw.rssFeeds.length <= 2 &&
      raw.rssFeeds.every((f) => f.id === "feed-1" || f.id === "feed-2"));
  const rssFeeds = isLegacyDefaultFeeds
    ? [
        ...(raw.rssFeeds ?? []),
        ...DEFAULT_RSS_FEEDS.filter(
          (df) => !(raw.rssFeeds ?? []).some((rf) => rf.id === df.id)
        ),
      ]
    : raw.rssFeeds;

  const bookmarks =
    raw.bookmarks && raw.bookmarks.length > 0 ? raw.bookmarks : DEFAULT_BOOKMARKS;
  const prompts =
    raw.prompts && raw.prompts.length > 0 ? raw.prompts : DEFAULT_PROMPTS;
  const needsVaultHydrate = !raw.bookmarks || !raw.prompts;

  if (fromVersion >= CURRENT_SCHEMA_VERSION && raw.deviceId) {
    return {
      snapshot: {
        ...raw,
        folders,
        rssFeeds,
        bookmarks,
        prompts,
        settings: mergedSettings,
      },
      migrated: isLegacyDefaultFeeds || needsVaultHydrate || paletteNormalized,
      fromVersion,
    };
  }

  const migratedSnapshot: WorkspaceSnapshot = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    deviceId: raw.deviceId ?? deviceId,
    lastModifiedAt: raw.lastModifiedAt ?? now,
    tasks: (raw.tasks ?? []).map((t) => ({
      ...t,
      updatedAt: t.updatedAt ?? now,
      deletedAt: t.deletedAt ?? null,
      deviceId: t.deviceId ?? deviceId,
    })),
    events: (raw.events ?? []).map((e) => ({
      ...e,
      updatedAt: e.updatedAt ?? now,
      deletedAt: e.deletedAt ?? null,
      deviceId: e.deviceId ?? deviceId,
    })),
    habits: (raw.habits ?? []).map((h) => ({
      ...h,
      updatedAt: h.updatedAt ?? now,
      deletedAt: h.deletedAt ?? null,
      deviceId: h.deviceId ?? deviceId,
    })),
    notes: (raw.notes ?? []).map((n, idx) => ({
      ...n,
      folderId: n.folderId ?? (idx === 0 ? "f-work" : "f-review"),
      isFavorite: n.isFavorite ?? idx === 0,
      lastOpenedAt: n.lastOpenedAt ?? now - idx * 60_000,
      deletedAt: n.deletedAt ?? null,
      deviceId: n.deviceId ?? deviceId,
      blocks: (n.blocks ?? []).map((b) => ({
        ...b,
        updatedAt: b.updatedAt ?? now,
        deletedAt: b.deletedAt ?? null,
        deviceId: b.deviceId ?? deviceId,
      })),
    })),
    folders,
    rssFeeds,
    bookmarks,
    prompts,
    settings: mergedSettings,
  };

  return { snapshot: migratedSnapshot, migrated: true, fromVersion };
}

export async function fetchAppInfo(): Promise<AppInfo> {
  if (isTauriRuntime()) {
    try {
      const info = await invoke<Omit<AppInfo, "runtime">>("get_app_info");
      return { ...info, runtime: "tauri" };
    } catch {
      // fallback
    }
  }
  return {
    name: "All Set",
    version: "0.2.0",
    platform: "web",
    runtime: "web-preview",
  };
}

export async function fetchStorageStatus(): Promise<StorageStatus> {
  const deviceId = getOrCreateDeviceId();
  if (isTauriRuntime()) {
    try {
      const status = await invoke<{
        schemaVersion: number;
        deviceId: string;
        backupCount: number;
      }>("get_storage_status");
      return {
        schemaVersion: status.schemaVersion,
        deviceId: status.deviceId || deviceId,
        storageBackend: "tauri-json",
        backupCount: status.backupCount,
      };
    } catch {
      // fallback
    }
  }
  let backupCount = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(BACKUP_PREFIX)) backupCount++;
  }
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    deviceId,
    storageBackend: "web-localstorage",
    backupCount,
  };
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
    } catch {
      // seed
    }
  } else {
    const raw =
      localStorage.getItem(STORAGE_KEY) ??
      LEGACY_KEYS.map((k) => localStorage.getItem(k)).find(Boolean) ??
      null;
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as WorkspaceSnapshot;
        const { snapshot, migrated, fromVersion } = migrateWorkspaceSnapshot(
          parsed,
          deviceId
        );
        if (migrated) {
          localStorage.setItem(`${BACKUP_PREFIX}${fromVersion}.${Date.now()}`, raw);
          await saveWorkspace(snapshot);
        }
        return snapshot;
      } catch {
        // ignore corrupted
      }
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
    } catch {
      // fallback
    }
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(enriched));
}

/**
 * 网页快速剪藏：桌面端通过 Rust reqwest 直拉无跨域限制；浏览器预览模式优雅降级。
 */
export async function clipWebpageUrl(url: string): Promise<{
  page: ClippedWebPage;
  fetchedLive: boolean;
}> {
  const normalized = /^https?:\/\//i.test(url.trim())
    ? url.trim()
    : `https://${url.trim()}`;

  if (isTauriRuntime()) {
    try {
      const page = await invoke<ClippedWebPage>("clip_webpage", { url: normalized });
      return { page, fetchedLive: true };
    } catch {
      // fall through
    }
  }

  try {
    const parsedUrl = new URL(normalized);
    const slug = parsedUrl.pathname
      .split("/")
      .filter(Boolean)
      .pop()
      ?.replace(/[-_]/g, " ");
    return {
      page: {
        url: normalized,
        title: slug ? `${parsedUrl.hostname} · ${slug}` : parsedUrl.hostname,
        description: `来自 ${parsedUrl.hostname} 的网页快速笔记`,
        paragraphs: [],
      },
      fetchedLive: false,
    };
  } catch {
    return {
      page: {
        url: normalized,
        title: normalized,
        description: "",
        paragraphs: [],
      },
      fetchedLive: false,
    };
  }
}

/**
 * RSS / Atom 订阅拉取：桌面端走 Rust 无跨域直拉并解析 XML；浏览器预览尝试 fetch 或优雅降级。
 */
export async function fetchRssUrl(url: string): Promise<{
  result: FetchedRssResult | null;
  fetchedLive: boolean;
  error?: string;
}> {
  const normalized = /^https?:\/\//i.test(url.trim())
    ? url.trim()
    : `https://${url.trim()}`;

  if (isTauriRuntime()) {
    try {
      const result = await invoke<FetchedRssResult>("fetch_rss_feed", {
        url: normalized,
      });
      return { result, fetchedLive: true };
    } catch (err) {
      return {
        result: null,
        fetchedLive: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
    result: null,
    fetchedLive: false,
    error: "暂无新内容",
  };
}

export interface SyncRunResponse {
  ok: boolean;
  merged?: WorkspaceSnapshot;
  conflictsPreserved?: number;
  message: string;
}

export async function listenQuickCapture(cb: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  try {
    const unlisten = await listen("allset:quick-capture", () => cb());
    return unlisten;
  } catch {
    return () => {};
  }
}

export async function runWebdavSync(params: {
  snapshot: WorkspaceSnapshot;
  endpoint: string;
  username: string;
  password: string;
  keepCopy?: boolean;
}): Promise<SyncRunResponse> {
  if (!isTauriRuntime()) {
    return { ok: true, message: "配置已保存（请在桌面端执行实时 WebDAV 同步）" };
  }
  try {
    const res = await invoke<{
      merged: WorkspaceSnapshot;
      conflictsPreserved: number;
      message: string;
    }>("run_webdav_sync", {
      snapshot: params.snapshot,
      endpoint: params.endpoint,
      username: params.username,
      password: params.password,
      keepCopy: params.keepCopy ?? false,
    });
    return {
      ok: true,
      merged: res.merged,
      conflictsPreserved: res.conflictsPreserved,
      message: res.message,
    };
  } catch (err) {
    const msg =
      typeof err === "object" && err && "message" in err
        ? String((err as { message: string }).message)
        : String(err);
    return { ok: false, message: msg };
  }
}

export async function runFolderSync(params: {
  snapshot: WorkspaceSnapshot;
  folderPath: string;
  keepCopy?: boolean;
}): Promise<SyncRunResponse> {
  if (!isTauriRuntime()) {
    return { ok: true, message: "路径已保存（请在桌面端执行文件夹同步）" };
  }
  try {
    const res = await invoke<{
      merged: WorkspaceSnapshot;
      conflictsPreserved: number;
      message: string;
    }>("run_folder_sync", {
      snapshot: params.snapshot,
      folderPath: params.folderPath,
      keepCopy: params.keepCopy ?? false,
    });
    return {
      ok: true,
      merged: res.merged,
      conflictsPreserved: res.conflictsPreserved,
      message: res.message,
    };
  } catch (err) {
    const msg =
      typeof err === "object" && err && "message" in err
        ? String((err as { message: string }).message)
        : String(err);
    return { ok: false, message: msg };
  }
}

function mergeNoteBlocks(
  localBlocks: NoteBlock[],
  remoteBlocks: NoteBlock[]
): NoteBlock[] {
  const remoteMap = new Map<string, NoteBlock>();
  for (const rb of remoteBlocks) {
    remoteMap.set(rb.id, rb);
  }
  const merged: NoteBlock[] = [];
  for (const lb of localBlocks) {
    const rb = remoteMap.get(lb.id);
    if (rb) {
      remoteMap.delete(lb.id);
      merged.push((rb.updatedAt ?? 0) > (lb.updatedAt ?? 0) ? rb : lb);
    } else {
      merged.push(lb);
    }
  }
  for (const rb of remoteBlocks) {
    if (remoteMap.has(rb.id)) {
      merged.push(rb);
    }
  }
  return merged;
}

function mergeRssFeeds(localFeeds: RssFeed[], remoteFeeds: RssFeed[]): RssFeed[] {
  const map = new Map<string, RssFeed>();
  const order: string[] = [];

  for (const lf of localFeeds) {
    order.push(lf.id);
    map.set(lf.id, lf);
  }

  for (const rf of remoteFeeds) {
    const lf = map.get(rf.id);
    if (!lf) {
      order.push(rf.id);
      map.set(rf.id, rf);
      continue;
    }

    const artMap = new Map<string, RssArticle>();
    const artOrder: string[] = [];
    for (const la of lf.items) {
      artOrder.push(la.id);
      artMap.set(la.id, la);
    }
    for (const ra of rf.items) {
      const la = artMap.get(ra.id);
      if (la) {
        artMap.set(ra.id, {
          ...la,
          ...ra,
          title: ra.title || la.title,
          summary: ra.summary || la.summary,
          read: Boolean(la.read || ra.read),
          savedNoteId: la.savedNoteId ?? ra.savedNoteId,
        });
      } else {
        artOrder.push(ra.id);
        artMap.set(ra.id, ra);
      }
    }

    const base = rf.items.length > lf.items.length ? rf : lf;
    map.set(rf.id, {
      ...base,
      items: artOrder.map((id) => artMap.get(id)!).filter(Boolean),
    });
  }

  return order.map((id) => map.get(id)!).filter(Boolean);
}

/**
 * 全自动时间优先 (Last-Write-Wins) + 无损集合并集合并算法：
 * - 实体级按毫秒时间戳 updatedAt 自动取最新修改
 * - 习惯打卡日期 completedDates、任务标签 tags 自动做去重并集
 * - RSS 文章已读状态做逻辑或保留
 * - 笔记按 block.id 逐块比对 updatedAt 自动合并，新增块双向保留
 */
export function mergeWorkspaceSnapshots(
  local: WorkspaceSnapshot,
  remote: WorkspaceSnapshot
): WorkspaceSnapshot {
  const mergeLww = <T extends { id: string; updatedAt?: number }>(
    a: T[],
    b: T[],
    custom?: (l: T, r: T) => T
  ): T[] => {
    const map = new Map<string, T>();
    const order: string[] = [];
    for (const item of a) {
      order.push(item.id);
      map.set(item.id, item);
    }
    for (const r of b) {
      const l = map.get(r.id);
      if (l) {
        map.set(
          r.id,
          custom
            ? custom(l, r)
            : (r.updatedAt ?? 0) > (l.updatedAt ?? 0)
              ? r
              : l
        );
      } else {
        order.push(r.id);
        map.set(r.id, r);
      }
    }
    return order.map((id) => map.get(id)!).filter(Boolean);
  };

  const mergeNotes = (a: NotePage[], b: NotePage[]): NotePage[] => {
    const map = new Map<string, NotePage>();
    const order: string[] = [];
    for (const ln of a) {
      order.push(ln.id);
      map.set(ln.id, ln);
    }
    for (const rn of b) {
      const ln = map.get(rn.id);
      if (ln) {
        const winner = (rn.lastOpenedAt ?? 0) > (ln.lastOpenedAt ?? 0) ? rn : ln;
        map.set(rn.id, {
          ...winner,
          blocks: mergeNoteBlocks(ln.blocks, rn.blocks),
        });
      } else {
        order.push(rn.id);
        map.set(rn.id, rn);
      }
    }
    return order.map((id) => map.get(id)!).filter(Boolean);
  };

  return {
    ...local,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastModifiedAt: Math.max(local.lastModifiedAt ?? 0, remote.lastModifiedAt ?? 0),
    tasks: mergeLww(local.tasks, remote.tasks, (l, r) => {
      const w = (r.updatedAt ?? 0) > (l.updatedAt ?? 0) ? r : l;
      return { ...w, tags: Array.from(new Set([...l.tags, ...r.tags])) };
    }),
    events: mergeLww(local.events, remote.events),
    habits: mergeLww(local.habits, remote.habits, (l, r) => {
      const w = (r.updatedAt ?? 0) > (l.updatedAt ?? 0) ? r : l;
      return {
        ...w,
        completedDates: Array.from(
          new Set([...l.completedDates, ...r.completedDates])
        ).sort(),
      };
    }),
    notes: mergeNotes(local.notes, remote.notes),
    folders: mergeLww(local.folders ?? [], remote.folders ?? []),
    bookmarks: mergeLww(local.bookmarks ?? [], remote.bookmarks ?? []),
    prompts: mergeLww(local.prompts ?? [], remote.prompts ?? []),
    rssFeeds: mergeRssFeeds(local.rssFeeds ?? [], remote.rssFeeds ?? []),
  };
}

export async function runCloudSync(params: {
  snapshot: WorkspaceSnapshot;
  endpoint: string;
  token: string;
}): Promise<SyncRunResponse> {
  const base = params.endpoint.trim().replace(/\/+$/, "");
  if (!base) {
    return { ok: false, message: "请填写自建同步服务地址" };
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(params.token ? { Authorization: `Bearer ${params.token}` } : {}),
  };

  try {
    // 1. Pull latest remote snapshot & merge locally
    let toPush = params.snapshot;
    let pulledRemote = false;
    try {
      const pullRes = await fetch(`${base}/v1/sync/pull`, { headers });
      if (pullRes.ok) {
        const pulled = (await pullRes.json()) as {
          snapshot?: WorkspaceSnapshot | null;
        };
        if (pulled.snapshot && Array.isArray(pulled.snapshot.tasks)) {
          toPush = mergeWorkspaceSnapshots(params.snapshot, pulled.snapshot);
          pulledRemote = true;
        }
      }
    } catch {
      // If pull fails on first push, continue pushing local snapshot
    }

    // 2. Push merged snapshot
    const pushRes = await fetch(`${base}/v1/sync/push`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        deviceId: toPush.deviceId ?? getOrCreateDeviceId(),
        snapshot: toPush,
      }),
    });
    if (!pushRes.ok) {
      return { ok: false, message: `同步服务返回 HTTP ${pushRes.status}` };
    }
    return {
      ok: true,
      merged: pulledRemote ? toPush : undefined,
      message: pulledRemote ? "双向拉取合并并同步完成" : "已同步至自建服务",
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "自建同步连接失败",
    };
  }
}

const LOCAL_SECRETS_WEB_KEY = "allset.local_only_secrets";

export async function getLocalSecrets(): Promise<Record<string, string>> {
  if (isTauriRuntime()) {
    try {
      return await invoke<Record<string, string>>("get_local_secrets");
    } catch {
      return {};
    }
  }
  try {
    const raw = localStorage.getItem(LOCAL_SECRETS_WEB_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export async function setLocalSecret(
  key: string,
  value: string
): Promise<Record<string, string>> {
  if (isTauriRuntime()) {
    try {
      return await invoke<Record<string, string>>("set_local_secret", {
        key,
        value,
      });
    } catch {
      return {};
    }
  }
  const cur = await getLocalSecrets();
  if (!value.trim()) {
    delete cur[key];
  } else {
    cur[key] = value;
  }
  localStorage.setItem(LOCAL_SECRETS_WEB_KEY, JSON.stringify(cur));
  return cur;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  notes: string;
}

export async function checkAppUpdate(): Promise<AppUpdateInfo> {
  if (isTauriRuntime()) {
    return await invoke<AppUpdateInfo>("check_app_update");
  }
  const current = "0.2.0";
  try {
    const resp = await fetch(
      "https://api.github.com/repos/T-Bye/all-set/releases/latest",
      { headers: { Accept: "application/vnd.github+json" } }
    );
    if (!resp.ok) {
      return {
        currentVersion: current,
        latestVersion: current,
        hasUpdate: false,
        releaseUrl: "https://github.com/T-Bye/all-set/releases",
        notes: "",
      };
    }
    const data = (await resp.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
    };
    const latest = (data.tag_name ?? current).replace(/^v/i, "");
    return {
      currentVersion: current,
      latestVersion: latest,
      hasUpdate: latest !== current && latest.localeCompare(current, undefined, { numeric: true }) > 0,
      releaseUrl: data.html_url ?? "https://github.com/T-Bye/all-set/releases",
      notes: (data.body ?? "").slice(0, 200),
    };
  } catch {
    return {
      currentVersion: current,
      latestVersion: current,
      hasUpdate: false,
      releaseUrl: "https://github.com/T-Bye/all-set/releases",
      notes: "",
    };
  }
}

export function parseICSFile(raw: string): CalendarEvent[] {
  const unfolded = raw.replace(/\r?\n[ \t]/g, "");
  const blocks = unfolded.split("BEGIN:VEVENT").slice(1);
  const events: CalendarEvent[] = [];

  const parseIcsDate = (val: string): { date: string; time: string } | null => {
    const m = val.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
    if (!m) return null;
    return {
      date: `${m[1]}-${m[2]}-${m[3]}`,
      time: m[4] && m[5] ? `${m[4]}:${m[5]}` : "09:00",
    };
  };

  blocks.forEach((blk, idx) => {
    const endIdx = blk.indexOf("END:VEVENT");
    const body = endIdx >= 0 ? blk.slice(0, endIdx) : blk;
    const lines = body.split(/\r?\n/);

    let title = "";
    let uid = "";
    let startRaw = "";
    let endRaw = "";
    let url = "";

    for (const line of lines) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const key = line.slice(0, colon).toUpperCase().split(";")[0];
      const val = line.slice(colon + 1).trim();
      if (key === "SUMMARY") title = val.replace(/\\,/g, ",").replace(/\\n/g, " ");
      else if (key === "UID") uid = val;
      else if (key === "DTSTART") startRaw = val;
      else if (key === "DTEND") endRaw = val;
      else if (key === "URL") url = val;
      else if (key === "DESCRIPTION" && !url) {
        const linkMatch = val.match(/https?:\/\/[^\s\\)]+/i);
        if (linkMatch) url = linkMatch[0];
      }
    }

    const start = parseIcsDate(startRaw);
    if (!title || !start) return;
    const end = parseIcsDate(endRaw);
    let endTime = end?.time ?? "";
    if (!endTime || endTime <= start.time) {
      const [h, m] = start.time.split(":").map(Number);
      endTime = `${String(Math.min(23, (h || 9) + 1)).padStart(2, "0")}:${String(m || 0).padStart(2, "0")}`;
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

export async function listExtensionPlugins(): Promise<ExtensionDiscoveryResult> {
  if (!isTauriRuntime()) {
    return {
      pluginsDir: "%APPDATA%/com.allset.planner/plugins",
      plugins: [],
    };
  }
  try {
    return await invoke<ExtensionDiscoveryResult>("list_extension_plugins");
  } catch {
    return { pluginsDir: "", plugins: [] };
  }
}

export type ExtensionTemplateId =
  | "filesystem"
  | "jira"
  | "feishu"
  | "github"
  | "linear"
  | "notion"
  | "dingtalk"
  | "slack"
  | "gcal"
  | "gitlab"
  | "custom";

export async function scaffoldExtensionPlugin(
  template: ExtensionTemplateId
): Promise<{ ok: boolean; plugin?: DiscoveredPlugin; message: string }> {
  if (!isTauriRuntime()) {
    return {
      ok: false,
      message: "请在桌面端运行以在本地 plugins/ 目录生成标准插件包",
    };
  }
  try {
    const plugin = await invoke<DiscoveredPlugin>("scaffold_extension_plugin", {
      template,
    });
    return {
      ok: true,
      plugin,
      message: `已生成插件包 ${plugin.dir}/（${plugin.defaultDisabled ? "含密钥占位，默认关闭" : "已就绪"}）`,
    };
  } catch (err) {
    const msg =
      typeof err === "object" && err && "message" in err
        ? String((err as { message: string }).message)
        : String(err);
    return { ok: false, message: msg };
  }
}

export async function probeMcpTools(params: {
  serverName: string;
  commandOrUrl: string;
  envVars?: Record<string, string>;
}): Promise<McpProbeResult> {
  if (!isTauriRuntime()) {
    const target = params.commandOrUrl.trim();
    if (/^https?:\/\//i.test(target)) {
      const env = params.envVars ?? {};
      const token =
        env.Authorization ??
        env.MCP_AUTH_TOKEN ??
        env.LINEAR_API_KEY ??
        env.BEARER_TOKEN ??
        env.API_TOKEN;
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      if (token?.trim()) {
        headers.Authorization = token.includes(" ")
          ? token.trim()
          : `Bearer ${token.trim()}`;
      }
      try {
        const initRes = await fetch(target, {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2024-11-05",
              capabilities: {},
              clientInfo: { name: "all-set", version: "0.2.0" },
            },
          }),
        });
        if (initRes.status === 401 || initRes.status === 403) {
          return {
            ok: false,
            serverName: params.serverName,
            transport: "http",
            tools: [],
            message: "认证失败（401/403），请先点击「密钥」填写有效的 API Key",
          };
        }
        const sid = initRes.headers.get("mcp-session-id");
        if (sid) headers["Mcp-Session-Id"] = sid;
        const listRes = await fetch(target, {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/list",
            params: {},
          }),
        });
        const text = await listRes.text();
        const jsonLine = text
          .split(/\r?\n/)
          .map((l) => l.replace(/^data:\s*/i, "").trim())
          .find((l) => l.startsWith("{") && l.includes("tools"));
        const parsed = jsonLine ? JSON.parse(jsonLine) : JSON.parse(text);
        const tools = Array.isArray(parsed?.result?.tools)
          ? parsed.result.tools.map((t: { name?: string; description?: string }) => ({
              name: String(t.name ?? ""),
              description: String(t.description ?? ""),
            }))
          : [];
        return {
          ok: true,
          serverName: params.serverName,
          transport: "http",
          tools,
          message: `已连通 HTTP MCP，发现 ${tools.length} 个可用工具`,
        };
      } catch {
        return {
          ok: false,
          serverName: params.serverName,
          transport: "http",
          tools: [],
          message: "浏览器受跨域限制，请在 All Set 桌面端点击「测试连接」直连该 HTTP MCP",
        };
      }
    }
    return {
      ok: false,
      serverName: params.serverName,
      transport: "preview",
      tools: [],
      message: "本地 npx/CLI 工具需在 All Set 桌面端运行（浏览器无法启动本机进程）",
    };
  }
  try {
    return await invoke<McpProbeResult>("probe_mcp_tools", {
      serverName: params.serverName,
      commandOrUrl: params.commandOrUrl,
      envVars: params.envVars,
    });
  } catch (err) {
    const msg =
      typeof err === "object" && err && "message" in err
        ? String((err as { message: string }).message)
        : String(err);
    return {
      ok: false,
      serverName: params.serverName,
      transport: "error",
      tools: [],
      message: msg,
    };
  }
}

export function parseEnvMap(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

export async function callMcpTool(params: {
  serverName: string;
  commandOrUrl: string;
  envVars?: Record<string, string>;
  toolName: string;
  arguments?: Record<string, unknown>;
}): Promise<McpCallResult> {
  if (!isTauriRuntime()) {
    const target = params.commandOrUrl.trim();
    if (/^https?:\/\//i.test(target)) {
      const env = params.envVars ?? {};
      const token =
        env.Authorization ??
        env.MCP_AUTH_TOKEN ??
        env.LINEAR_API_KEY ??
        env.BEARER_TOKEN ??
        env.API_TOKEN;
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      if (token?.trim()) {
        headers.Authorization = token.includes(" ")
          ? token.trim()
          : `Bearer ${token.trim()}`;
      }
      try {
        const initRes = await fetch(target, {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2024-11-05",
              capabilities: {},
              clientInfo: { name: "all-set", version: "0.2.0" },
            },
          }),
        });
        const sid = initRes.headers.get("mcp-session-id");
        if (sid) headers["Mcp-Session-Id"] = sid;
        const callRes = await fetch(target, {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: {
              name: params.toolName,
              arguments: params.arguments ?? {},
            },
          }),
        });
        const body = await callRes.text();
        const line = body
          .split(/\r?\n/)
          .map((l) => l.replace(/^data:\s*/i, "").trim())
          .find((l) => l.startsWith("{") && l.includes("result"));
        const parsed = line ? JSON.parse(line) : JSON.parse(body);
        const content = Array.isArray(parsed?.result?.content)
          ? parsed.result.content
              .map((c: { text?: string }) => c.text ?? JSON.stringify(c))
              .join("\n")
          : JSON.stringify(parsed?.result ?? parsed);
        const isError = Boolean(parsed?.result?.isError);
        return {
          ok: !isError,
          serverName: params.serverName,
          toolName: params.toolName,
          text: content,
          isError,
          message: isError
            ? `${params.serverName} · ${params.toolName} 返回错误`
            : `已调用 ${params.serverName} · ${params.toolName}`,
        };
      } catch {
        return {
          ok: false,
          serverName: params.serverName,
          toolName: params.toolName,
          text: "",
          isError: true,
          message: "浏览器受跨域限制，请在 All Set 桌面端调用该 HTTP MCP 工具",
        };
      }
    }
    return {
      ok: false,
      serverName: params.serverName,
      toolName: params.toolName,
      text: "",
      isError: true,
      message: "本地 stdio MCP 工具需在 All Set 桌面端运行",
    };
  }
  try {
    return await invoke<McpCallResult>("call_mcp_tool", {
      serverName: params.serverName,
      commandOrUrl: params.commandOrUrl,
      envVars: params.envVars,
      toolName: params.toolName,
      arguments: params.arguments ?? {},
    });
  } catch (err) {
    const msg =
      typeof err === "object" && err && "message" in err
        ? String((err as { message: string }).message)
        : String(err);
    return {
      ok: false,
      serverName: params.serverName,
      toolName: params.toolName,
      text: "",
      isError: true,
      message: msg,
    };
  }
}

export async function runCliSkillSync(params: {
  provider: string;
  command: string;
  envVars?: Record<string, string>;
}): Promise<ExtensionSyncOutput> {
  if (!isTauriRuntime()) {
    return {
      ok: false,
      provider: params.provider,
      tasks: [],
      events: [],
      notes: [],
      rawPreview: "",
      message: "请在桌面端执行本地 CLI Skill 命令",
    };
  }
  try {
    return await invoke<ExtensionSyncOutput>("run_cli_skill_sync", {
      provider: params.provider,
      command: params.command,
      envVars: params.envVars,
    });
  } catch (err) {
    const msg =
      typeof err === "object" && err && "message" in err
        ? String((err as { message: string }).message)
        : String(err);
    return {
      ok: false,
      provider: params.provider,
      tasks: [],
      events: [],
      notes: [],
      rawPreview: "",
      message: msg,
    };
  }
}

export async function sendNativeNotification(
  title: string,
  body: string
): Promise<boolean> {
  if (isTauriRuntime()) {
    try {
      await invoke("send_native_notification", { title, body });
      return true;
    } catch {
      return false;
    }
  }
  if (typeof window !== "undefined" && "Notification" in window) {
    try {
      if (Notification.permission === "granted") {
        new Notification(title, { body });
        return true;
      }
    } catch {
      // ignore sandbox/web notification restriction
    }
  }
  return false;
}

export async function requestWebNotificationPermission(): Promise<
  "granted" | "denied" | "default" | "unsupported"
> {
  if (isTauriRuntime()) return "granted";
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return "default";
  }
}

export function exportEventsToICS(snapshot: WorkspaceSnapshot): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//All Set//Planner//CN",
  ];
  for (const ev of snapshot.events) {
    const dateCompact = ev.date.replaceAll("-", "");
    const startCompact = ev.startTime.replaceAll(":", "") + "00";
    const endCompact = ev.endTime.replaceAll(":", "") + "00";
    lines.push(
      "BEGIN:VEVENT",
      `UID:${ev.id}@allset.app`,
      `DTSTART:${dateCompact}T${startCompact}`,
      `DTEND:${dateCompact}T${endCompact}`,
      `SUMMARY:${ev.title}`,
      ...(ev.meetingUrl ? [`URL:${ev.meetingUrl}`] : []),
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
