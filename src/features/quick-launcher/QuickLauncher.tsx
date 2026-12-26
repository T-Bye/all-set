import { useEffect, useMemo, useState } from "react";
import {
  Bot,
  CalendarDays,
  CheckSquare,
  Copy,
  FileText,
  Flame,
  Globe,
  Languages,
  Moon,
  Palette,
  PanelBottomOpen,
  Plus,
  Search,
  Sun,
} from "lucide-react";
import { DEFAULT_BOOKMARKS, DEFAULT_PROMPTS } from "@shared/api/seed";
import { COLOR_PALETTES } from "@shared/theme/palettes";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { NavTab } from "@shared/types/workspace";

interface QuickLauncherProps {
  open: boolean;
  onClose: () => void;
  store: WorkspaceStore;
  onNavigate: (tab: NavTab) => void;
  onOpenNote: (id: string) => void;
  onOpenAi: () => void;
  onToggleMiniTray: () => void;
}

interface LauncherRow {
  id: string;
  group: "action" | "result";
  label: string;
  sub?: string;
  icon: typeof Search;
  run: () => void;
}

export function QuickLauncher({
  open,
  onClose,
  store,
  onNavigate,
  onOpenNote,
  onOpenAi,
  onToggleMiniTray,
}: QuickLauncherProps) {
  const { workspace, settings, locale, t } = store;
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
    }
  }, [open]);

  const rows = useMemo<LauncherRow[]>(() => {
    const q = query.trim().toLowerCase();

    const actions: LauncherRow[] = [
      {
        id: "act-task",
        group: "action",
        label: q ? `${t("actNewTask")}: "${query.trim()}"` : t("actNewTask"),
        icon: Plus,
        run: () => {
          store.addTask({
            title: query.trim() || t("actNewTask"),
            priority: "medium",
          });
          onNavigate("tasks");
          onClose();
        },
      },
      {
        id: "act-note",
        group: "action",
        label: t("actNewNote"),
        icon: FileText,
        run: () => {
          const p = store.addNotePage(query.trim() || t("newNote"), "📝");
          onOpenNote(p.id);
          onClose();
        },
      },
      {
        id: "act-theme",
        group: "action",
        label: t("actToggleTheme"),
        icon: settings.theme === "dark" ? Sun : Moon,
        run: () => {
          store.updateSettings({
            theme: settings.theme === "dark" ? "light" : "dark",
          });
          onClose();
        },
      },
      {
        id: "act-palette",
        group: "action",
        label:
          locale === "zh-CN"
            ? "轮切下一套主题色（共 9 套精选风格）"
            : "Cycle Color Palette (9 Curated Themes)",
        icon: Palette,
        run: () => {
          const curIdx = COLOR_PALETTES.findIndex(
            (p) => p.id === (settings.palette ?? "porcelain")
          );
          const next = COLOR_PALETTES[(curIdx + 1) % COLOR_PALETTES.length];
          store.updateSettings({ palette: next.id });
          onClose();
        },
      },
      {
        id: "act-locale",
        group: "action",
        label: t("actToggleLocale"),
        icon: Languages,
        run: () => {
          store.updateSettings({
            locale: locale === "zh-CN" ? "en-US" : "zh-CN",
          });
          onClose();
        },
      },
      {
        id: "act-ai",
        group: "action",
        label: t("actOpenAi"),
        icon: Bot,
        run: () => {
          onClose();
          onOpenAi();
        },
      },
      {
        id: "act-tray",
        group: "action",
        label: t("actToggleTray"),
        icon: PanelBottomOpen,
        run: () => {
          onToggleMiniTray();
          onClose();
        },
      },
    ];

    const bookmarks = workspace.bookmarks ?? DEFAULT_BOOKMARKS;
    const prompts = workspace.prompts ?? DEFAULT_PROMPTS;
    const pinnedRows: LauncherRow[] = [];

    // 置顶网站 & 置顶提示语：不输字即可一键直达，输入时全局模糊匹配
    for (const bm of bookmarks) {
      const match =
        !q
          ? Boolean(bm.pinned)
          : bm.title.toLowerCase().includes(q) ||
            bm.url.toLowerCase().includes(q) ||
            bm.category.toLowerCase().includes(q);
      if (match) {
        pinnedRows.push({
          id: `r-bm-${bm.id}`,
          group: "result",
          label: bm.title,
          sub: locale === "zh-CN" ? `打开网站 · ${bm.category}` : `Open · ${bm.category}`,
          icon: Globe,
          run: () => {
            window.open(bm.url, "_blank", "noopener,noreferrer");
            onClose();
          },
        });
      }
    }

    for (const pr of prompts) {
      const match =
        !q
          ? Boolean(pr.pinned)
          : pr.title.toLowerCase().includes(q) ||
            pr.content.toLowerCase().includes(q) ||
            pr.category.toLowerCase().includes(q);
      if (match) {
        pinnedRows.push({
          id: `r-pr-${pr.id}`,
          group: "result",
          label: pr.title,
          sub: locale === "zh-CN" ? `回车复制 · ${pr.category}` : `Copy · ${pr.category}`,
          icon: Copy,
          run: () => {
            void navigator.clipboard?.writeText(pr.content).catch(() => {});
            store.bumpPromptUsage(pr.id);
            onClose();
          },
        });
      }
    }

    const results: LauncherRow[] = [...pinnedRows];
    for (const task of workspace.tasks) {
      if (!q || task.title.toLowerCase().includes(q)) {
        results.push({
          id: `r-t-${task.id}`,
          group: "result",
          label: task.title,
          sub: task.dueDate,
          icon: CheckSquare,
          run: () => {
            onNavigate("tasks");
            onClose();
          },
        });
      }
    }
    for (const ev of workspace.events) {
      if (!q || ev.title.toLowerCase().includes(q)) {
        results.push({
          id: `r-e-${ev.id}`,
          group: "result",
          label: ev.title,
          sub: `${ev.date} ${ev.startTime}`,
          icon: CalendarDays,
          run: () => {
            onNavigate("calendar");
            onClose();
          },
        });
      }
    }
    for (const note of workspace.notes) {
      if (
        !q ||
        note.title.toLowerCase().includes(q) ||
        note.blocks.some((b) => b.content.toLowerCase().includes(q))
      ) {
        results.push({
          id: `r-n-${note.id}`,
          group: "result",
          label: `${note.icon} ${note.title}`,
          icon: FileText,
          run: () => {
            onOpenNote(note.id);
            onClose();
          },
        });
      }
    }
    for (const habit of workspace.habits) {
      if (!q || habit.name.toLowerCase().includes(q)) {
        results.push({
          id: `r-h-${habit.id}`,
          group: "result",
          label: habit.name,
          icon: Flame,
          run: () => {
            onNavigate("habits");
            onClose();
          },
        });
      }
    }

    const filteredActions = q
      ? actions.filter((a) => a.id === "act-task" || a.label.toLowerCase().includes(q))
      : actions;

    return q
      ? [...results.slice(0, 12), ...filteredActions]
      : [...pinnedRows.slice(0, 8), ...filteredActions, ...results.slice(pinnedRows.length, pinnedRows.length + 6)];
  }, [query, workspace, settings.theme, locale, store, onNavigate, onOpenNote, onOpenAi, onToggleMiniTray, onClose, t]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => (rows.length > 0 ? (i + 1) % rows.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) =>
          rows.length > 0 ? (i - 1 + rows.length) % rows.length : 0
        );
      } else if (e.key === "Enter" && rows[activeIdx]) {
        e.preventDefault();
        rows[activeIdx].run();
      } else if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, rows, activeIdx, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-24 backdrop-blur-[1px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="as-card w-full max-w-xl overflow-hidden rounded-2xl shadow-2xl"
      >
        <div
          className="flex items-center gap-2.5 border-b px-4 py-3.5"
          style={{ borderColor: "var(--as-border)" }}
        >
          <Search className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            placeholder={t("launcherPlaceholder")}
            className="w-full bg-transparent text-sm outline-none"
          />
          <kbd
            className="rounded-md px-1.5 py-0.5 text-[10px]"
            style={{
              backgroundColor: "var(--as-surface-subtle)",
              color: "var(--as-ink-muted)",
            }}
          >
            ESC
          </kbd>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {rows.length === 0 ? (
            <div
              className="py-8 text-center text-xs"
              style={{ color: "var(--as-ink-muted)" }}
            >
              {t("launcherEmpty")}
            </div>
          ) : (
            rows.map((row, idx) => {
              const Icon = row.icon;
              const selected = idx === activeIdx;
              return (
                <button
                  key={row.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={row.run}
                  style={
                    selected
                      ? {
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent)",
                        }
                      : undefined
                  }
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate font-medium">{row.label}</span>
                  </span>
                  {row.sub && (
                    <span
                      className="tabular-nums shrink-0 text-[11px]"
                      style={{ color: "var(--as-ink-muted)" }}
                    >
                      {row.sub}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
