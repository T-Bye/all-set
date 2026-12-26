import {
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
import { getTodayISO } from "@shared/utils/date";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  store: WorkspaceStore;
  onOpenLauncher: () => void;
  onToggleMiniTray: () => void;
  miniTrayOpen: boolean;
}

const NAV_ITEMS: { id: NavTab; labelKey: I18nKey; icon: typeof Sparkles }[] = [
  { id: "today", labelKey: "navToday", icon: Sparkles },
  { id: "calendar", labelKey: "navCalendar", icon: CalendarDays },
  { id: "tasks", labelKey: "navTasks", icon: ListTodo },
  { id: "habits", labelKey: "navHabits", icon: Flame },
  { id: "notes", labelKey: "navNotes", icon: FileText },
  { id: "rss", labelKey: "navRss", icon: Rss },
  { id: "settings", labelKey: "navSettings", icon: Settings },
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
  const today = getTodayISO();
  const completedTasks = workspace.tasks.filter((item) => item.completed).length;
  const completedHabits = workspace.habits.filter((h) =>
    h.completedDates.includes(today)
  ).length;
  const taskRatio =
    workspace.tasks.length > 0
      ? Math.round((completedTasks / workspace.tasks.length) * 100)
      : 0;

  return (
    <aside
      className="flex w-56 shrink-0 flex-col border-r p-4"
      style={{
        backgroundColor: "var(--as-surface)",
        borderColor: "var(--as-border)",
      }}
    >
      {/* Clean Brand Header — zero badges or taglines */}
      <div className="mb-6 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl shadow-xs"
            style={{
              background:
                "linear-gradient(135deg, var(--as-accent) 0%, var(--as-accent-hover) 100%)",
            }}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4.5 w-4.5"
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
                strokeWidth="1.8"
              />
              <path
                d="M7.5 3v3M16.5 3v3M4 9.5h16"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <path
                d="M8.5 14.5l2.2 2.2 4.8-4.8"
                stroke="#f5c6a5"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h1 className="text-base font-bold tracking-tight">All Set</h1>
        </div>

        <button
          type="button"
          data-testid="sidebar-launcher-btn"
          onClick={onOpenLauncher}
          title={t("launcherTitle")}
          className="as-btn-ghost flex items-center gap-1 rounded-lg px-2 py-1 text-xs"
        >
          <Command className="h-3.5 w-3.5" />
          <span>K</span>
        </button>
      </div>

      {/* Main Nav */}
      <nav className="flex-1 space-y-1">
        {NAV_ITEMS.map(({ id, labelKey, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={`nav-${id}`}
              onClick={() => onSelectTab(id)}
              style={
                active
                  ? {
                      backgroundColor: "var(--as-accent)",
                      color: "var(--as-accent-fg)",
                    }
                  : { color: "var(--as-ink-secondary)" }
              }
              className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                active ? "shadow-xs" : "hover:bg-[var(--as-surface-subtle)]"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{t(labelKey)}</span>
            </button>
          );
        })}
      </nav>

      {/* Progress & Mini Tray */}
      <div className="space-y-2.5">
        <div
          className="rounded-xl border p-3 text-xs"
          style={{
            backgroundColor: "var(--as-surface-subtle)",
            borderColor: "var(--as-border)",
            color: "var(--as-ink-secondary)",
          }}
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold" style={{ color: "var(--as-ink)" }}>
              {t("todayProgress")}
            </span>
            <span
              className="tabular-nums font-semibold"
              style={{ color: "var(--as-accent)" }}
            >
              {taskRatio}%
            </span>
          </div>
          <div
            className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: "var(--as-border)" }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${taskRatio}%`,
                backgroundColor: "var(--as-accent)",
              }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between tabular-nums">
            <span>{t("tasksDone")}</span>
            <span className="font-semibold" style={{ color: "var(--as-ink)" }}>
              {completedTasks} / {workspace.tasks.length}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between tabular-nums">
            <span>{t("habitsChecked")}</span>
            <span className="font-semibold" style={{ color: "var(--as-warm)" }}>
              {completedHabits} / {workspace.habits.length}
            </span>
          </div>
        </div>

        <button
          type="button"
          data-testid="toggle-mini-tray-btn"
          onClick={onToggleMiniTray}
          style={
            miniTrayOpen
              ? {
                  backgroundColor: "var(--as-accent-soft)",
                  borderColor: "var(--as-accent-border)",
                  color: "var(--as-accent)",
                }
              : undefined
          }
          className={`flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition ${
            miniTrayOpen ? "border" : "as-btn-ghost"
          }`}
        >
          <PanelBottomOpen className="h-3.5 w-3.5" />
          <span>{miniTrayOpen ? t("closeMiniTray") : t("openMiniTray")}</span>
        </button>
      </div>
    </aside>
  );
}
