import { useEffect, useState } from "react";
import {
  Bookmark,
  CalendarDays,
  Command,
  FileText,
  Flame,
  ListTodo,
  PanelBottomOpen,
  PanelLeftClose,
  PanelLeftOpen,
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

interface NavGroup {
  id: string;
  labelZh: string;
  labelEn: string;
  items: { id: NavTab; labelKey: I18nKey; icon: typeof Sparkles }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: "focus",
    labelZh: "规划",
    labelEn: "FOCUS",
    items: [
      { id: "today", labelKey: "navToday", icon: Sparkles },
      { id: "calendar", labelKey: "navCalendar", icon: CalendarDays },
      { id: "tasks", labelKey: "navTasks", icon: ListTodo },
      { id: "habits", labelKey: "navHabits", icon: Flame },
    ],
  },
  {
    id: "library",
    labelZh: "资料",
    labelEn: "LIBRARY",
    items: [
      { id: "notes", labelKey: "navNotes", icon: FileText },
      { id: "rss", labelKey: "navRss", icon: Rss },
      { id: "vault", labelKey: "navVault", icon: Bookmark },
    ],
  },
];

const COLLAPSE_KEY = "allset.sidebar.collapsed";

export function Sidebar({
  activeTab,
  onSelectTab,
  store,
  onOpenLauncher,
  onToggleMiniTray,
  miniTrayOpen,
}: SidebarProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [collapsed]);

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
    const label = t(labelKey);

    return (
      <button
        key={id}
        type="button"
        data-testid={`nav-${id}`}
        title={collapsed ? label : undefined}
        onClick={() => onSelectTab(id)}
        style={
          active
            ? {
                backgroundColor: "var(--as-nav-active-bg)",
                color: "var(--as-ink)",
              }
            : { color: "var(--as-ink-secondary)" }
        }
        className={`group relative flex w-full items-center rounded-[10px] text-[13.5px] transition ${
          collapsed
            ? "justify-center px-0 py-2"
            : "justify-between gap-2 px-2.5 py-[7px]"
        } ${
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
          {!collapsed && <span className="truncate">{label}</span>}
        </span>
        {!collapsed && badge !== null && (
          <span
            className="tabular-nums text-[11px] font-medium"
            style={{ color: "var(--as-ink-muted)" }}
          >
            {badge}
          </span>
        )}
        {collapsed && badge !== null && (
          <span
            className="absolute top-1.5 right-2 h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: "var(--as-accent)" }}
          />
        )}
      </button>
    );
  };

  return (
    <aside
      className={`as-sidebar flex shrink-0 flex-col border-r py-3.5 transition-[width] duration-200 ease-out select-none ${
        collapsed ? "w-[60px] px-2" : "w-[212px] px-3"
      }`}
    >
      {/* Brand + Quick Search */}
      <div
        className={`mb-4 flex items-center ${
          collapsed ? "justify-center" : "justify-between gap-2 px-1"
        }`}
      >
        <button
          type="button"
          onClick={() => (collapsed ? setCollapsed(false) : onSelectTab("today"))}
          title={collapsed ? (isZh ? "展开侧边栏" : "Expand sidebar") : "All Set"}
          className="flex items-center gap-2"
        >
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
          {!collapsed && (
            <h1 className="text-[14px] font-semibold tracking-[-0.02em]">
              All Set
            </h1>
          )}
        </button>

        {!collapsed && (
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
        )}
      </div>

      {/* Two Semantic Navigation Groups */}
      <nav className="flex-1 space-y-4">
        {NAV_GROUPS.map((group, gIdx) => (
          <div key={group.id}>
            {!collapsed ? (
              <div
                className="mb-1.5 px-2.5 text-[10.5px] font-semibold tracking-[0.06em] uppercase"
                style={{ color: "var(--as-ink-muted)" }}
              >
                {isZh ? group.labelZh : group.labelEn}
              </div>
            ) : (
              gIdx > 0 && (
                <div
                  className="mx-2 my-2 border-t"
                  style={{ borderColor: "var(--as-hairline)" }}
                />
              )
            )}
            <div className="space-y-0.5">
              {group.items.map(({ id, labelKey, icon }) =>
                renderNavBtn(id, labelKey, icon)
              )}
            </div>
          </div>
        ))}
      </nav>

      {/* Compact Single-Row Utility Footer */}
      <div
        className={`mt-3 border-t pt-2.5 ${
          collapsed
            ? "flex flex-col items-center gap-1"
            : "flex items-center justify-between gap-1"
        }`}
        style={{ borderColor: "var(--as-hairline)" }}
      >
        <button
          type="button"
          data-testid="nav-settings"
          title={t("navSettings")}
          onClick={() => onSelectTab("settings")}
          style={
            activeTab === "settings"
              ? {
                  backgroundColor: "var(--as-nav-active-bg)",
                  color: "var(--as-ink)",
                }
              : { color: "var(--as-ink-secondary)" }
          }
          className={`flex items-center rounded-[9px] text-[13px] transition hover:bg-[var(--as-nav-hover-bg)] hover:text-[var(--as-ink)] ${
            collapsed
              ? "h-8 w-8 justify-center"
              : "flex-1 gap-2 px-2.5 py-1.5 font-medium"
          }`}
        >
          <Settings
            className="h-[15px] w-[15px] shrink-0"
            strokeWidth={activeTab === "settings" ? 2 : 1.65}
            style={{
              color:
                activeTab === "settings"
                  ? "var(--as-accent)"
                  : "var(--as-ink-muted)",
            }}
          />
          {!collapsed && <span className="truncate">{t("navSettings")}</span>}
        </button>

        <button
          type="button"
          data-testid="toggle-mini-tray-btn"
          onClick={onToggleMiniTray}
          title={miniTrayOpen ? t("closeMiniTray") : t("openMiniTray")}
          style={
            miniTrayOpen
              ? {
                  backgroundColor: "var(--as-accent-soft)",
                  color: "var(--as-accent)",
                }
              : undefined
          }
          className="as-icon-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]"
        >
          <PanelBottomOpen className="h-[15px] w-[15px]" strokeWidth={1.65} />
        </button>

        <button
          type="button"
          data-testid="sidebar-collapse-btn"
          onClick={() => setCollapsed((v) => !v)}
          title={
            collapsed
              ? isZh
                ? "展开侧边栏"
                : "Expand sidebar"
              : isZh
                ? "收起侧边栏"
                : "Collapse sidebar"
          }
          className="as-icon-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-[15px] w-[15px]" strokeWidth={1.65} />
          ) : (
            <PanelLeftClose className="h-[15px] w-[15px]" strokeWidth={1.65} />
          )}
        </button>
      </div>
    </aside>
  );
}
