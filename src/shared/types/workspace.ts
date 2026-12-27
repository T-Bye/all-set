export const CURRENT_SCHEMA_VERSION = 3;

export type Priority = "high" | "medium" | "low";
export type TaskStatus = "todo" | "in_progress" | "done";
export type RepeatRule = "none" | "daily" | "weekdays" | "weekly" | "monthly";
export type EventColor = "indigo" | "emerald" | "amber" | "rose";
export type HabitColor = EventColor | "teal" | "sky" | "violet" | "coral";
export type BlockType =
  | "h1"
  | "h2"
  | "paragraph"
  | "todo"
  | "bullet"
  | "quote"
  | "callout"
  | "code"
  | "divider"
  | "image";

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
export const VALID_COLOR_PALETTES = ["crimson"] as const;

export type ColorPalette = (typeof VALID_COLOR_PALETTES)[number];

export function isValidColorPalette(value: unknown): value is ColorPalette {
  return (
    typeof value === "string" &&
    (VALID_COLOR_PALETTES as readonly string[]).includes(value)
  );
}

export interface SyncMeta {
  updatedAt?: number;
  deletedAt?: number | null;
  deviceId?: string;
}

export interface ExternalRef {
  provider: string;
  externalId: string;
  url?: string;
  label?: string;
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
  repeat?: RepeatRule;
  tags: string[];
  subtasks: SubTask[];
  linkedNoteId?: string;
  external?: ExternalRef;
}

export interface CalendarEvent extends SyncMeta {
  id: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  color: EventColor;
  meetingUrl?: string;
  /** undefined = follow global default; -1 or null = off; >= 0 = minutes before start */
  reminderMinutes?: number | null;
  repeat?: RepeatRule;
  linkedTaskIds: string[];
  linkedNoteIds: string[];
  external?: ExternalRef;
}

export interface CalendarSubscription extends SyncMeta {
  id: string;
  name: string;
  url: string;
  color: EventColor;
  enabled: boolean;
  lastSyncedAt?: string;
  lastError?: string;
}

export interface SavedAttachment {
  id: string;
  relativePath: string;
  mimeType: string;
  size: number;
}

export interface HabitItem extends SyncMeta {
  id: string;
  name: string;
  color: HabitColor;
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
  external?: ExternalRef;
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

export type SavedToolKind = "mcp" | "skill";

export interface SavedToolItem extends SyncMeta {
  id: string;
  kind: SavedToolKind;
  name: string;
  description: string;
  command: string;
  url?: string;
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

export type ExtensionKind = "mcp" | "cli_skill";
export type ExtensionPermission = "readonly" | "ask_write";

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  enabled: boolean;
  kind?: ExtensionKind;
  description?: string;
  permission?: ExtensionPermission;
  toolsCount?: number;
  toolsPreview?: string[];
  lastSyncedAt?: string;
}

export interface DiscoveredPlugin {
  dir: string;
  name: string;
  displayName: string;
  description: string;
  version: string;
  permission: ExtensionPermission | string;
  defaultDisabled: boolean;
  hasMcp: boolean;
  mcpServers: string[];
  mcpCommand?: string;
  hasSkill: boolean;
  skillSummary?: string;
  cliCommand?: string;
  variables: string[];
  path: string;
}

export interface ExtensionDiscoveryResult {
  pluginsDir: string;
  plugins: DiscoveredPlugin[];
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpProbeResult {
  ok: boolean;
  serverName: string;
  transport: string;
  tools: McpToolInfo[];
  message: string;
}

export interface McpCallResult {
  ok: boolean;
  serverName: string;
  toolName: string;
  text: string;
  isError: boolean;
  message: string;
}

export interface ExtensionSyncOutput {
  ok: boolean;
  provider: string;
  tasks: TaskItem[];
  events: CalendarEvent[];
  notes: NotePage[];
  rawPreview: string;
  message: string;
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

export interface ReminderSettings {
  enabled: boolean;
  /** Default lead time in minutes before event start (0 | 5 | 10 | 30) */
  eventMinutesBefore: number;
  /** Remind incomplete tasks that have scheduledTime */
  taskTimeReminders: boolean;
  /** Daily gentle habit nudge time HH:MM (empty string disables) */
  habitReminderTime: string;
  /** Play soft synthesized chime */
  sound: boolean;
  /** Send OS / Web native notification */
  nativeNotification: boolean;
}

export interface UserSettings {
  theme: "light" | "dark";
  palette?: ColorPalette;
  locale?: Locale;
  autoCheckUpdate?: boolean;
  closeToTray?: boolean;
  onboardingCompleted?: boolean;
  ai: AiConfig;
  mcpServers: McpServerConfig[];
  sync?: SyncSettings;
  reminders?: ReminderSettings;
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
  savedTools?: SavedToolItem[];
  calendarSubscriptions?: CalendarSubscription[];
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
