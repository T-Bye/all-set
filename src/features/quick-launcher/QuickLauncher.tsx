import { type ComponentType, useEffect, useMemo, useState } from "react";
import { CalendarDots, CheckSquare, Copy, Fire, Globe, MagnifyingGlass, Moon, Notebook, PlugsConnected, Plus, Sun } from "@phosphor-icons/react";
import { AiSpriteIcon } from "@shared/components/UiPrimitives";
import { DEFAULT_BOOKMARKS, DEFAULT_PROMPTS, DEFAULT_SAVED_TOOLS } from "@shared/api/seed";
import { copyTextNative, openExternalUrl } from "@shared/api/tauriBridge";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { NavTab } from "@shared/types/workspace";
import { searchMemoryGraph } from "@shared/utils/brain";

interface QuickLauncherProps {
  open: boolean;
  onClose: () => void;
  store: WorkspaceStore;
  onNavigate: (tab: NavTab) => void;
  onOpenNote: (id: string) => void;
  onOpenAi: () => void;
}

interface LauncherRow { id: string; label: string; sub?: string; icon: ComponentType<{ className?: string }>; run: () => void; }

export function QuickLauncher({ open, onClose, store, onNavigate, onOpenNote, onOpenAi }: QuickLauncherProps) {
  const { workspace, settings, locale, t } = store;
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => { if (open) { setQuery(""); setActiveIdx(0); } }, [open]);

  const rows = useMemo<LauncherRow[]>(() => {
    const q = query.trim().toLowerCase();
    const hit = (...fields: (string | undefined)[]) => !q || fields.some((f) => f?.toLowerCase().includes(q));
    const go = (tab: NavTab) => () => { onNavigate(tab); onClose(); };

    const actions: LauncherRow[] = [
      { id: "act-task", label: q ? `${t("actNewTask")}: "${query.trim()}"` : t("actNewTask"), icon: Plus, run: () => { store.addTask({ title: query.trim() || t("actNewTask"), priority: "medium" }); onNavigate("tasks"); onClose(); } },
      { id: "act-note", label: t("actNewNote"), icon: Notebook, run: () => { const p = store.addNotePage(query.trim() || t("newNote"), "📝"); onOpenNote(p.id); onClose(); } },
      { id: "act-theme", label: t("actToggleTheme"), icon: settings.theme === "dark" ? Sun : Moon, run: () => { store.updateSettings({ theme: settings.theme === "dark" ? "light" : "dark" }); onClose(); } },
      { id: "act-ai", label: t("actOpenAi"), icon: AiSpriteIcon, run: () => { onClose(); onOpenAi(); } },
    ];

    const pinnedRows: LauncherRow[] = [
      ...(workspace.bookmarks ?? DEFAULT_BOOKMARKS)
        .filter((bm) => (!q ? Boolean(bm.pinned) : hit(bm.title, bm.url, bm.category)))
        .map((bm) => ({ id: `r-bm-${bm.id}`, label: bm.title, sub: locale === "zh-CN" ? `打开网站 · ${bm.category}` : `Open · ${bm.category}`, icon: Globe, run: () => { void openExternalUrl(bm.url); onClose(); } })),
      ...(workspace.prompts ?? DEFAULT_PROMPTS)
        .filter((pr) => (!q ? Boolean(pr.pinned) : hit(pr.title, pr.content, pr.category)))
        .map((pr) => ({ id: `r-pr-${pr.id}`, label: pr.title, sub: locale === "zh-CN" ? `回车复制 · ${pr.category}` : `Copy · ${pr.category}`, icon: Copy, run: () => { void copyTextNative(pr.content); store.bumpPromptUsage(pr.id); onClose(); } })),
      ...(workspace.savedTools ?? DEFAULT_SAVED_TOOLS)
        .filter((st) => (!q ? Boolean(st.pinned) : hit(st.name, st.description, st.command, st.category, st.kind)))
        .map((st) => ({ id: `r-st-${st.id}`, label: st.name, sub: locale === "zh-CN" ? `回车复制 ${st.kind.toUpperCase()} · ${st.category}` : `Copy ${st.kind.toUpperCase()} · ${st.category}`, icon: PlugsConnected, run: () => { void copyTextNative(st.command); store.bumpSavedToolUsage(st.id); onClose(); } })),
    ];

    const entityRows: LauncherRow[] = q
      ? searchMemoryGraph(workspace, q, 10).map((hit) => {
          const relHint = hit.relations[0] ? ` · ${locale === "zh-CN" ? "关联" : "linked"} ${hit.relations[0].title}` : "";
          const sub = `${hit.snippet.slice(0, 36)}${relHint}`;
          if (hit.kind === "note") return { id: `r-n-${hit.id}`, label: hit.title, sub, icon: Notebook, run: () => { onOpenNote(hit.id); onClose(); } };
          if (hit.kind === "task") return { id: `r-t-${hit.id}`, label: hit.title, sub, icon: CheckSquare, run: go("tasks") };
          if (hit.kind === "event") return { id: `r-e-${hit.id}`, label: hit.title, sub, icon: CalendarDots, run: go("calendar") };
          if (hit.kind === "habit") return { id: `r-h-${hit.id}`, label: hit.title, sub, icon: Fire, run: go("habits") };
          return { id: `r-r-${hit.id}`, label: hit.title, sub, icon: Globe, run: go("rss") };
        })
      : [
          ...workspace.tasks.slice(0, 3).map((x) => ({ id: `r-t-${x.id}`, label: x.title, sub: x.dueDate, icon: CheckSquare, run: go("tasks") })),
          ...workspace.events.slice(0, 2).map((x) => ({ id: `r-e-${x.id}`, label: x.title, sub: `${x.date} ${x.startTime}`, icon: CalendarDots, run: go("calendar") })),
          ...workspace.notes.slice(0, 2).map((x) => ({ id: `r-n-${x.id}`, label: `${x.icon} ${x.title}`, icon: Notebook, run: () => { onOpenNote(x.id); onClose(); } })),
        ];

    const filteredActions = q ? actions.filter((a) => a.id === "act-task" || a.label.toLowerCase().includes(q)) : actions;
    return q ? [...pinnedRows, ...entityRows].slice(0, 12).concat(filteredActions) : [...pinnedRows.slice(0, 8), ...filteredActions, ...entityRows.slice(0, 6)];
  }, [query, workspace, settings.theme, locale, store, onNavigate, onOpenNote, onOpenAi, onClose, t]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") { e.preventDefault(); setActiveIdx((i) => (rows.length ? (i + 1) % rows.length : 0)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIdx((i) => (rows.length ? (i - 1 + rows.length) % rows.length : 0)); }
      else if (e.key === "Enter" && rows[activeIdx]) { e.preventDefault(); rows[activeIdx].run(); }
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, rows, activeIdx, onClose]);

  if (!open) return null;

  return (
    <div role="dialog" aria-modal="true" onClick={onClose} className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-24 backdrop-blur-[1px]">
      <div onClick={(e) => e.stopPropagation()} className="as-card w-full max-w-xl overflow-hidden rounded-2xl shadow-2xl">
        <div className="flex items-center gap-2.5 border-b px-4 py-3.5" style={{ borderColor: "var(--as-border)" }}>
          <MagnifyingGlass className="h-4 w-4" weight="bold" style={{ color: "var(--as-accent)" }} />
          <input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setActiveIdx(0); }} placeholder={t("launcherPlaceholder")} className="w-full bg-transparent text-sm outline-none" />
          <kbd className="rounded-md px-1.5 py-0.5 text-[10px]" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-muted)" }}>ESC</kbd>
        </div>
        <div className="max-h-96 overflow-y-auto p-2">
          {rows.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: "var(--as-ink-muted)" }}>{t("launcherEmpty")}</div>
          ) : (
            rows.map((row, idx) => {
              const Icon = row.icon;
              return (
                <button
                  key={row.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={row.run}
                  style={idx === activeIdx ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" } : undefined}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition"
                >
                  <span className="flex min-w-0 items-center gap-2.5"><Icon className="h-4 w-4 shrink-0" /><span className="truncate font-medium">{row.label}</span></span>
                  {row.sub && <span className="tabular-nums shrink-0 text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{row.sub}</span>}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
