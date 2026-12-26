export const CURRENT_SCHEMA_VERSION = 3;

export type Priority = "high" | "medium" | "low";
export type TaskStatus = "todo" | "in_progress" | "done";
export type EventColor = "indigo" | "emerald" | "amber" | "rose";
export type BlockType =
  | "h1"
  | "h2"
  | "paragraph"
  | "todo"
  | "bullet"
  | "quote"
  | "callout"
  | "code"
  | "divider";

export type NavTab =
  | "today"
  | "calendar"
  | "tasks"
  | "habits"
  | "notes"
  | "rss"
  | "vault"
  | "settings";

export type Locale = "zh-CN" | "en-US";
export type ColorPalette =
  | "porcelain"
  | "graphite"
  | "catppuccin"
  | "nord"
  | "everforest"
  | "rosepine"
  | "oriental"
  | "dopamine"
  | "pioneer";

export interface SyncMeta {
  updatedAt?: number;
  deletedAt?: number | null;
  deviceId?: string;
}

export interface SubTask {
  id: string;
  title: string;
  completed: boolean;
}

export interface TaskItem extends SyncMeta {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  completed: boolean;
  priority: Priority;
  dueDate?: string;
  scheduledTime?: string;
  tags: string[];
  subtasks: SubTask[];
  linkedNoteId?: string;
}

export interface CalendarEvent extends SyncMeta {
  id: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  color: EventColor;
  meetingUrl?: string;
  linkedTaskIds: string[];
  linkedNoteIds: string[];
}

export interface HabitItem extends SyncMeta {
  id: string;
  name: string;
  color: EventColor;
  completedDates: string[];
}

export interface NoteFolder extends SyncMeta {
  id: string;
  name: string;
  icon: string;
}

export interface NoteBlock extends SyncMeta {
  id: string;
  blockType: BlockType;
  content: string;
  checked?: boolean;
  linkedEntityId?: string;
}

export interface NotePage extends Omit<SyncMeta, "updatedAt"> {
  id: string;
  icon: string;
  title: string;
  updatedAt: string;
  blocks: NoteBlock[];
  folderId?: string | null;
  isFavorite?: boolean;
  lastOpenedAt?: number;
  sourceUrl?: string;
}

export interface RssArticle {
  id: string;
  title: string;
  link: string;
  pubDate: string;
  summary: string;
  read?: boolean;
  savedNoteId?: string;
}

export interface RssFeed {
  id: string;
  title: string;
  url: string;
  category: string;
  lastFetchedAt?: string;
  items: RssArticle[];
}

export interface BookmarkItem extends SyncMeta {
  id: string;
  title: string;
  url: string;
  category: string;
  pinned?: boolean;
}

export interface PromptSnippet extends SyncMeta {
  id: string;
  title: string;
  content: string;
  category: string;
  pinned?: boolean;
  usageCount?: number;
}

export interface ClippedWebPage {
  url: string;
  title: string;
  description: string;
  paragraphs: string[];
}

export interface FetchedRssResult {
  feedTitle: string;
  items: RssArticle[];
}

export interface AiConfig {
  providerName: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  enabled: boolean;
}

export type SyncChannel = "local" | "webdav" | "folder" | "cloud";
export type SyncConflictPolicy = "lww" | "keep_copy";

export interface SyncSettings {
  channel: SyncChannel;
  endpoint: string;
  username: string;
  folderPath: string;
  conflictPolicy: SyncConflictPolicy;
  autoSyncMinutes: number;
  lastSyncedAt?: string;
}

export interface UserSettings {
  theme: "light" | "dark";
  palette?: ColorPalette;
  locale?: Locale;
  autoCheckUpdate?: boolean;
  ai: AiConfig;
  mcpServers: McpServerConfig[];
  calendarSync: {
    appleConnected: boolean;
    googleConnected: boolean;
    caldavUrl: string;
  };
  sync?: SyncSettings;
}

export interface WorkspaceSnapshot {
  schemaVersion?: number;
  deviceId?: string;
  lastModifiedAt?: number;
  tasks: TaskItem[];
  events: CalendarEvent[];
  habits: HabitItem[];
  notes: NotePage[];
  folders?: NoteFolder[];
  rssFeeds?: RssFeed[];
  bookmarks?: BookmarkItem[];
  prompts?: PromptSnippet[];
  settings?: UserSettings;
}

export interface StorageStatus {
  schemaVersion: number;
  deviceId: string;
  storageBackend: "tauri-json" | "web-localstorage";
  backupCount: number;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  runtime: "tauri" | "web-preview";
}
