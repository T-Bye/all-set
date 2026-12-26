import {
  Bookmark,
  CalendarDays,
  Command,
  FileText,
  Flame,
  ListTodo,
  PanelBottomOpen,
  Rss,
  Settings,
  Sparkles,
} from "lucide-react";
import type { NavTab } from "@shared/types/workspace";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { I18nKey } from "@shared/i18n";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  store: WorkspaceStore;
  onOpenLauncher: () => void;
  onToggleMiniTray: () => void;
  miniTrayOpen: boolean;
}

const PRIMARY_NAV: { id: NavTab; labelKey: I18nKey; icon: typeof Sparkles }[] = [
  { id: "today", labelKey: "navToday", icon: Sparkles },
  { id: "calendar", labelKey: "navCalendar", icon: CalendarDays },
  { id: "tasks", labelKey: "navTasks", icon: ListTodo },
  { id: "habits", labelKey: "navHabits", icon: Flame },
  { id: "notes", labelKey: "navNotes", icon: FileText },
  { id: "rss", labelKey: "navRss", icon: Rss },
  { id: "vault", labelKey: "navVault", icon: Bookmark },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  store,
  onOpenLauncher,
  onToggleMiniTray,
  miniTrayOpen,
}: SidebarProps) {
  const { workspace, t } = store;
  const openTasksCount = workspace.tasks.filter((item) => !item.completed).length;
  const unreadRssCount = (workspace.rssFeeds ?? []).reduce(
    (sum, f) => sum + f.items.filter((i) => !i.read).length,
    0
  );

  const badgeFor = (id: NavTab): number | null => {
    if (id === "tasks" && openTasksCount > 0) return openTasksCount;
    if (id === "rss" && unreadRssCount > 0) return unreadRssCount;
    return null;
  };

  const renderNavBtn = (
    id: NavTab,
    labelKey: I18nKey,
    Icon: typeof Sparkles
  ) => {
    const active = activeTab === id;
    const badge = badgeFor(id);
    return (
      <button
        key={id}
        type="button"
        data-testid={`nav-${id}`}
        onClick={() => onSelectTab(id)}
        style={
          active
            ? {
                backgroundColor: "var(--as-nav-active-bg)",
                color: "var(--as-ink)",
              }
            : { color: "var(--as-ink-secondary)" }
        }
        className={`group flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-[7px] text-[13.5px] transition ${
          active
            ? "font-semibold"
            : "font-medium hover:bg-[var(--as-nav-hover-bg)] hover:text-[var(--as-ink)]"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Icon
            className="h-[16px] w-[16px] shrink-0 transition-colors"
            strokeWidth={active ? 2 : 1.65}
            style={{
              color: active ? "var(--as-accent)" : "var(--as-ink-muted)",
            }}
          />
          <span className="truncate">{t(labelKey)}</span>
        </span>
        {badge !== null && (
          <span
            className="tabular-nums text-[11px] font-medium"
            style={{ color: "var(--as-ink-muted)" }}
          >
            {badge}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside className="as-sidebar flex w-[212px] shrink-0 flex-col border-r px-3 py-3.5 select-none">
      {/* Native macOS-inspired Brand + Quick Search */}
      <div className="mb-4 flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <div
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
            style={{
              background:
                "linear-gradient(145deg, var(--as-accent) 0%, var(--as-accent-hover) 100%)",
              boxShadow: "0 1px 3px rgba(0, 0, 0, 0.14)",
            }}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5"
              style={{ color: "var(--as-accent-fg)" }}
              fill="none"
            >
              <rect
                x="3.5"
                y="4.5"
                width="17"
                height="16"
                rx="4"
                stroke="currentColor"
                strokeWidth="2"
              />
              <path
                d="M8.5 14.5l2.2 2.2 4.8-4.8"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h1 className="text-[14px] font-semibold tracking-[-0.02em]">
            All Set
          </h1>
        </div>

        <button
          type="button"
          data-testid="sidebar-launcher-btn"
          onClick={onOpenLauncher}
          title={t("launcherTitle")}
          className="as-icon-btn flex items-center gap-0.5 rounded-md px-1.5 py-1 text-[11px] font-medium"
        >
          <Command className="h-3 w-3" strokeWidth={1.75} />
          <span>K</span>
        </button>
      </div>

      {/* Primary Workspace Nav */}
      <nav className="flex-1 space-y-0.5">
        {PRIMARY_NAV.map(({ id, labelKey, icon }) =>
          renderNavBtn(id, labelKey, icon)
        )}
      </nav>

      {/* Quiet Footer Utilities */}
      <div
        className="mt-3 space-y-0.5 border-t pt-3"
        style={{ borderColor: "var(--as-hairline)" }}
      >
        {renderNavBtn("settings", "navSettings", Settings)}

        <button
          type="button"
          data-testid="toggle-mini-tray-btn"
          onClick={onToggleMiniTray}
          style={
            miniTrayOpen
              ? {
                  backgroundColor: "var(--as-accent-soft)",
                  color: "var(--as-accent)",
                }
              : { color: "var(--as-ink-secondary)" }
          }
          className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-[7px] text-[13px] font-medium transition hover:bg-[var(--as-nav-hover-bg)] hover:text-[var(--as-ink)]"
        >
          <PanelBottomOpen
            className="h-[15px] w-[15px] shrink-0"
            strokeWidth={1.65}
            style={{
              color: miniTrayOpen ? "var(--as-accent)" : "var(--as-ink-muted)",
            }}
          />
          <span className="truncate">
            {miniTrayOpen ? t("closeMiniTray") : t("openMiniTray")}
          </span>
        </button>
      </div>
    </aside>
  );
}
