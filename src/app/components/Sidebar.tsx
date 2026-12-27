import { useEffect, useState } from "react";
import {
  Broadcast,
  CalendarDots,
  CheckSquare,
  Command,
  Fire,
  GearSix,
  Notebook,
  SidebarSimple,
  Star,
  Sun,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";
import type { NavTab } from "@shared/types/workspace";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { I18nKey } from "@shared/i18n";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  store: WorkspaceStore;
  onOpenLauncher: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  hasUpdate?: boolean;
}

interface NavGroup {
  id: string;
  labelZh: string;
  labelEn: string;
  items: { id: NavTab; labelKey: I18nKey; icon: PhosphorIcon }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: "focus",
    labelZh: "规划",
    labelEn: "FOCUS",
    items: [
      { id: "today", labelKey: "navToday", icon: Sun },
      { id: "calendar", labelKey: "navCalendar", icon: CalendarDots },
      { id: "tasks", labelKey: "navTasks", icon: CheckSquare },
      { id: "habits", labelKey: "navHabits", icon: Fire },
    ],
  },
  {
    id: "library",
    labelZh: "资料",
    labelEn: "LIBRARY",
    items: [
      { id: "notes", labelKey: "navNotes", icon: Notebook },
      { id: "rss", labelKey: "navRss", icon: Broadcast },
      { id: "vault", labelKey: "navVault", icon: Star },
    ],
  },
];

const COLLAPSE_KEY = "allset.sidebar.collapsed";

export function Sidebar({
  activeTab,
  onSelectTab,
  store,
  onOpenLauncher,
  mobileOpen = false,
  onCloseMobile,
  hasUpdate = false,
}: SidebarProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      if (typeof window !== "undefined" && window.innerWidth < 1180) return true;
      return localStorage.getItem(COLLAPSE_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1180) setCollapsed(true);
      else {
        try {
          setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
        } catch {
          setCollapsed(false);
        }
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleSelect = (tab: NavTab) => {
    onSelectTab(tab);
    onCloseMobile?.();
  };

  // On mobile drawer overlay, always render full labels (never icon-only)
  const effectiveCollapsed = mobileOpen ? false : collapsed;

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
    Icon: PhosphorIcon
  ) => {
    const active = activeTab === id;
    const badge = badgeFor(id);
    const label = t(labelKey);

    return (
      <button
        key={id}
        type="button"
        data-testid={`nav-${id}`}
        title={effectiveCollapsed ? label : undefined}
        onClick={() => handleSelect(id)}
        style={
          active
            ? {
                backgroundColor: "var(--as-nav-active-bg)",
                color: "var(--as-ink)",
              }
            : { color: "var(--as-ink-secondary)" }
        }
        className={`group relative flex w-full items-center rounded-[10px] text-[13.5px] transition ${
          effectiveCollapsed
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
            size={18}
            weight={active ? "fill" : "duotone"}
            className="shrink-0 transition-colors"
            style={{
              color: active ? "var(--as-accent)" : "var(--as-ink-muted)",
            }}
          />
          {!effectiveCollapsed && <span className="truncate">{label}</span>}
        </span>
        {!effectiveCollapsed && badge !== null && (
          <span
            className="tabular-nums text-[11px] font-medium"
            style={{ color: "var(--as-ink-muted)" }}
          >
            {badge}
          </span>
        )}
        {effectiveCollapsed && badge !== null && (
          <span
            className="absolute top-1.5 right-2 h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: "var(--as-accent)" }}
          />
        )}
      </button>
    );
  };

  const sidebarContent = (
    <aside
      className={`as-sidebar flex h-full shrink-0 flex-col border-r py-3.5 transition-[width] duration-200 ease-out select-none ${
        effectiveCollapsed ? "w-[60px] px-2" : "w-[212px] px-3"
      }`}
    >
      {/* Brand + Quick Search (draggable top strip in frameless desktop window) */}
      <div
        data-tauri-drag-region
        className={`mb-4 flex items-center ${
          effectiveCollapsed ? "justify-center" : "justify-between gap-2 px-1"
        }`}
      >
        <button
          type="button"
          onClick={() => (effectiveCollapsed ? toggleCollapsed() : handleSelect("today"))}
          title={effectiveCollapsed ? (isZh ? "展开侧边栏" : "Expand sidebar") : "All Set"}
          className="flex items-center gap-2"
        >
          <img
            src="/app-icon.png"
            alt="All Set"
            className="h-6 w-6 shrink-0 rounded-[7px] object-cover shadow-xs"
          />
          {!effectiveCollapsed && (
            <h1 className="text-[14px] font-semibold tracking-[-0.02em]">
              All Set
            </h1>
          )}
        </button>

        {!effectiveCollapsed && (
          <button
            type="button"
            data-testid="sidebar-launcher-btn"
            onClick={() => {
              onCloseMobile?.();
              onOpenLauncher();
            }}
            title={t("launcherTitle")}
            className="as-icon-btn flex items-center gap-0.5 rounded-md px-1.5 py-1 text-[11px] font-medium"
          >
            {/Mac|iPhone|iPad/i.test(navigator.platform) ? (
              <>
                <Command className="h-3 w-3" weight="bold" />
                <span>K</span>
              </>
            ) : (
              <span>Ctrl K</span>
            )}
          </button>
        )}
      </div>

      {/* Two Semantic Navigation Groups */}
      <nav className="flex-1 space-y-4">
        {NAV_GROUPS.map((group, gIdx) => (
          <div key={group.id}>
            {!effectiveCollapsed ? (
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
          effectiveCollapsed
            ? "flex flex-col items-center gap-1"
            : "flex items-center justify-between gap-1"
        }`}
        style={{ borderColor: "var(--as-hairline)" }}
      >
        <button
          type="button"
          data-testid="nav-settings"
          title={t("navSettings")}
          onClick={() => handleSelect("settings")}
          style={
            activeTab === "settings"
              ? {
                  backgroundColor: "var(--as-nav-active-bg)",
                  color: "var(--as-ink)",
                }
              : { color: "var(--as-ink-secondary)" }
          }
          className={`flex items-center rounded-[9px] text-[13px] transition hover:bg-[var(--as-nav-hover-bg)] hover:text-[var(--as-ink)] ${
            effectiveCollapsed
              ? "h-8 w-8 justify-center"
              : "flex-1 gap-2 px-2.5 py-1.5 font-medium"
          }`}
        >
          <GearSix
            size={17}
            weight={activeTab === "settings" ? "fill" : "duotone"}
            className="shrink-0"
            style={{
              color:
                activeTab === "settings"
                  ? "var(--as-accent)"
                  : "var(--as-ink-muted)",
            }}
          />
          {!effectiveCollapsed && <span className="truncate">{t("navSettings")}</span>}
          {hasUpdate && (
            <span
              className="ml-auto h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: "var(--as-accent)" }}
            />
          )}
        </button>

        {!mobileOpen && (
          <button
            type="button"
            data-testid="sidebar-collapse-btn"
            onClick={toggleCollapsed}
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
            <SidebarSimple
              className="h-[16px] w-[16px]"
              weight={collapsed ? "regular" : "duotone"}
            />
          </button>
        )}
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden h-full shrink-0 sm:flex">{sidebarContent}</div>
      {mobileOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 z-50 flex bg-black/45 backdrop-blur-[1px] sm:hidden"
        >
          <div onClick={(e) => e.stopPropagation()} className="h-full shadow-2xl">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
