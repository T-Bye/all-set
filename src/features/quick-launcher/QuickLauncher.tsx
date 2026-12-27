import { type ComponentType, useEffect, useMemo, useState } from "react";
import { CalendarBlank, CalendarDots, CalendarPlus, CheckSquare, Clock, Copy, Fire, Globe, MagnifyingGlass, Moon, Notebook, PlugsConnected, Plus, Sun } from "@phosphor-icons/react";
import { AiSpriteIcon, PRIORITY_TONES } from "@shared/components/UiPrimitives";
import { DEFAULT_BOOKMARKS, DEFAULT_PROMPTS, DEFAULT_SAVED_TOOLS } from "@shared/api/seed";
import { copyTextNative, openExternalUrl } from "@shared/api/tauriBridge";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { NavTab } from "@shared/types/workspace";
import { searchMemoryGraph } from "@shared/utils/brain";
import { addDaysISO, getTodayISO } from "@shared/utils/date";
import { parseNaturalInput } from "@shared/utils/naturalInput";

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
  const isZh = locale === "zh-CN";
  const today = getTodayISO();
  const tomorrow = addDaysISO(today, 1);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => { if (open) { setQuery(""); setActiveIdx(0); } }, [open]);

  const parsed = useMemo(() => parseNaturalInput(query), [query]);

  const formatNlDate = (iso: string) => {
    if (iso === today) return t("today");
    if (iso === tomorrow) return isZh ? "明天" : "Tomorrow";
    return iso.slice(5);
  };

  const formatNlPriority = (p: "high" | "medium" | "low") =>
    p === "high" ? t("priorityHigh") : p === "medium" ? t("priorityMedium") : t("priorityLow");

  const rows = useMemo<LauncherRow[]>(() => {
    const q = query.trim().toLowerCase();
    const hit = (...fields: (string | undefined)[]) => !q || fields.some((f) => f?.toLowerCase().includes(q));
    const go = (tab: NavTab) => () => { onNavigate(tab); onClose(); };

    const nlRows: LauncherRow[] = [];
    if (query.trim() && parsed.hasParsedMeta) {
      const targetDate = parsed.dueDate ?? today;
      const dateHint = formatNlDate(targetDate);
      if (parsed.suggestedKind === "event" && parsed.startTime && parsed.endTime) {
        nlRows.push({
          id: "act-nl-event",
          label: isZh ? `创建日程：${parsed.title}` : `Create Event: ${parsed.title}`,
          sub: `${dateHint} ${parsed.startTime}–${parsed.endTime}`,
          icon: CalendarPlus,
          run: () => {
            store.addEvent({
              title: parsed.title,
              date: targetDate,
              startTime: parsed.startTime!,
              endTime: parsed.endTime!,
              color: parsed.priority === "high" ? "rose" : "indigo",
              linkedTaskIds: [],
              linkedNoteIds: [],
            });
            onNavigate("calendar");
            onClose();
          },
        });
        nlRows.push({
          id: "act-nl-task-only",
          label: isZh ? `仅建为待办：${parsed.title}` : `Add as Task only: ${parsed.title}`,
          sub: `${dateHint} ${parsed.startTime}`,
          icon: Plus,
          run: () => {
            store.addTask({
              title: parsed.title,
              priority: parsed.priority ?? "medium",
              dueDate: targetDate,
              scheduledTime: parsed.startTime,
              tags: parsed.tags.length > 0 ? parsed.tags : undefined,
            });
            onNavigate("tasks");
            onClose();
          },
        });
      } else {
        const subParts: string[] = [];
        if (parsed.dueDate) subParts.push(formatNlDate(parsed.dueDate));
        if (parsed.priority) subParts.push(formatNlPriority(parsed.priority));
        if (parsed.tags.length > 0) subParts.push(parsed.tags.map((tg) => `#${tg}`).join(" "));
        nlRows.push({
          id: "act-nl-task",
          label: isZh ? `记一件待办：${parsed.title}` : `New Task: ${parsed.title}`,
          sub: subParts.join(" · ") || undefined,
          icon: Plus,
          run: () => {
            store.addTask({
              title: parsed.title,
              priority: parsed.priority ?? "medium",
              dueDate: parsed.dueDate ?? today,
              tags: parsed.tags.length > 0 ? parsed.tags : undefined,
            });
            onNavigate("tasks");
            onClose();
          },
        });
      }
    }

    const actions: LauncherRow[] = [
      { id: "act-task", label: q ? `${t("actNewTask")}: "${parsed.title || query.trim()}"` : t("actNewTask"), icon: Plus, run: () => { store.addTask({ title: parsed.title || query.trim() || t("actNewTask"), priority: parsed.priority ?? "medium", dueDate: parsed.dueDate ?? today, scheduledTime: parsed.startTime, tags: parsed.tags.length > 0 ? parsed.tags : undefined }); onNavigate("tasks"); onClose(); } },
      { id: "act-note", label: t("actNewNote"), icon: Notebook, run: () => { const p = store.addNotePage(query.trim() || t("newNote"), "📝"); onOpenNote(p.id); onClose(); } },
      { id: "act-theme", label: t("actToggleTheme"), icon: settings.theme === "dark" ? Sun : Moon, run: () => { store.updateSettings({ theme: settings.theme === "dark" ? "light" : "dark" }); onClose(); } },
      { id: "act-ai", label: t("actOpenAi"), icon: AiSpriteIcon, run: () => { onClose(); onOpenAi(); } },
    ];

    const pinnedRows: LauncherRow[] = [
      ...(workspace.bookmarks ?? DEFAULT_BOOKMARKS)
        .filter((bm) => (!q ? Boolean(bm.pinned) : hit(bm.title, bm.url, bm.category)))
        .map((bm) => ({ id: `r-bm-${bm.id}`, label: bm.title, sub: isZh ? `打开网站 · ${bm.category}` : `Open · ${bm.category}`, icon: Globe, run: () => { void openExternalUrl(bm.url); onClose(); } })),
      ...(workspace.prompts ?? DEFAULT_PROMPTS)
        .filter((pr) => (!q ? Boolean(pr.pinned) : hit(pr.title, pr.content, pr.category)))
        .map((pr) => ({ id: `r-pr-${pr.id}`, label: pr.title, sub: isZh ? `回车复制 · ${pr.category}` : `Copy · ${pr.category}`, icon: Copy, run: () => { void copyTextNative(pr.content); store.bumpPromptUsage(pr.id); onClose(); } })),
      ...(workspace.savedTools ?? DEFAULT_SAVED_TOOLS)
        .filter((st) => (!q ? Boolean(st.pinned) : hit(st.name, st.description, st.command, st.category, st.kind)))
        .map((st) => ({ id: `r-st-${st.id}`, label: st.name, sub: isZh ? `回车复制 ${st.kind.toUpperCase()} · ${st.category}` : `Copy ${st.kind.toUpperCase()} · ${st.category}`, icon: PlugsConnected, run: () => { void copyTextNative(st.command); store.bumpSavedToolUsage(st.id); onClose(); } })),
    ];

    const entityRows: LauncherRow[] = q
      ? searchMemoryGraph(workspace, q, 10).map((hitItem) => {
          const relHint = hitItem.relations[0] ? ` · ${isZh ? "关联" : "linked"} ${hitItem.relations[0].title}` : "";
          const sub = `${hitItem.snippet.slice(0, 36)}${relHint}`;
          if (hitItem.kind === "note") return { id: `r-n-${hitItem.id}`, label: hitItem.title, sub, icon: Notebook, run: () => { onOpenNote(hitItem.id); onClose(); } };
          if (hitItem.kind === "task") return { id: `r-t-${hitItem.id}`, label: hitItem.title, sub, icon: CheckSquare, run: go("tasks") };
          if (hitItem.kind === "event") return { id: `r-e-${hitItem.id}`, label: hitItem.title, sub, icon: CalendarDots, run: go("calendar") };
          if (hitItem.kind === "habit") return { id: `r-h-${hitItem.id}`, label: hitItem.title, sub, icon: Fire, run: go("habits") };
          return { id: `r-r-${hitItem.id}`, label: hitItem.title, sub, icon: Globe, run: go("rss") };
        })
      : [
          ...workspace.tasks.slice(0, 3).map((x) => ({ id: `r-t-${x.id}`, label: x.title, sub: x.dueDate, icon: CheckSquare, run: go("tasks") })),
          ...workspace.events.slice(0, 2).map((x) => ({ id: `r-e-${x.id}`, label: x.title, sub: `${x.date} ${x.startTime}`, icon: CalendarDots, run: go("calendar") })),
          ...workspace.notes.slice(0, 2).map((x) => ({ id: `r-n-${x.id}`, label: `${x.icon} ${x.title}`, icon: Notebook, run: () => { onOpenNote(x.id); onClose(); } })),
        ];

    if (nlRows.length > 0) {
      const otherActions = actions.filter((a) => a.id !== "act-task" && a.label.toLowerCase().includes(q));
      return [...nlRows, ...pinnedRows, ...entityRows].slice(0, 12).concat(otherActions);
    }

    const filteredActions = q ? actions.filter((a) => a.id === "act-task" || a.label.toLowerCase().includes(q)) : actions;
    return q ? [...pinnedRows, ...entityRows].slice(0, 12).concat(filteredActions) : [...pinnedRows.slice(0, 8), ...filteredActions, ...entityRows.slice(0, 6)];
  }, [query, parsed, today, tomorrow, isZh, workspace, settings.theme, store, onNavigate, onOpenNote, onOpenAi, onClose, t]);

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
        {parsed.hasParsedMeta && (
          <div
            data-testid="launcher-nl-preview"
            className="flex flex-wrap items-center gap-1.5 border-b px-4 py-2 text-[11px]"
            style={{ borderColor: "var(--as-hairline)", backgroundColor: "var(--as-surface-subtle)" }}
          >
            <span
              className="nl-chip inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium"
              style={{
                backgroundColor: parsed.suggestedKind === "event" ? "var(--as-accent-soft)" : "var(--as-surface)",
                color: parsed.suggestedKind === "event" ? "var(--as-accent-text, var(--as-accent))" : "var(--as-ink-secondary)",
                border: "1px solid var(--as-hairline)",
              }}
            >
              {parsed.suggestedKind === "event" ? <CalendarPlus className="h-3 w-3" weight="duotone" /> : <CheckSquare className="h-3 w-3" weight="duotone" />}
              <span>{parsed.suggestedKind === "event" ? (isZh ? "识别为日程" : "Event") : (isZh ? "识别为待办" : "Task")}</span>
            </span>
            {parsed.dueDate && (
              <span
                className="nl-chip tabular-nums inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium"
                style={{ backgroundColor: "var(--as-surface)", color: "var(--as-ink-secondary)", border: "1px solid var(--as-hairline)" }}
              >
                <CalendarBlank className="h-3 w-3" weight="duotone" />
                <span>{formatNlDate(parsed.dueDate)}</span>
              </span>
            )}
            {parsed.startTime && (
              <span
                className="nl-chip tabular-nums inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium"
                style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))", border: "1px solid var(--as-accent-border)" }}
              >
                <Clock className="h-3 w-3" weight="duotone" />
                <span>{parsed.endTime ? `${parsed.startTime}–${parsed.endTime}` : parsed.startTime}</span>
              </span>
            )}
            {parsed.priority && (
              <span
                className="nl-chip inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium"
                style={{ backgroundColor: PRIORITY_TONES[parsed.priority].bg, color: PRIORITY_TONES[parsed.priority].color }}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: PRIORITY_TONES[parsed.priority].dot }} />
                <span>{formatNlPriority(parsed.priority)}</span>
              </span>
            )}
            {parsed.tags.map((tg) => (
              <span
                key={tg}
                className="nl-chip inline-flex items-center rounded-full px-2 py-0.5 font-medium"
                style={{ backgroundColor: "var(--as-surface)", color: "var(--as-ink-secondary)", border: "1px solid var(--as-hairline)" }}
              >
                #{tg}
              </span>
            ))}
          </div>
        )}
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
