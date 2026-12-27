import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, ArrowsClockwise, CalendarBlank, CalendarDots, CalendarPlus, CaretDown, CheckCircle, Circle,
  Clock, Columns, Eye, EyeSlash, ListBullets, MagnifyingGlass, Notebook, Play, Plus, Repeat, Tag, Trash, X,
} from "@phosphor-icons/react";
import { getLocalSecrets, parseEnvMap, runCliSkillSync } from "@shared/api/tauriBridge";
import { SelectMenu } from "@shared/components/SelectMenu";
import { ModalShell, pillStyle, PRIORITY_TONES, SegmentGroup } from "@shared/components/UiPrimitives";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { Priority, TaskItem, TaskStatus } from "@shared/types/workspace";
import { addDaysISO, createId, getTodayISO, getWeekDates } from "@shared/utils/date";
import { parseNaturalInput } from "@shared/utils/naturalInput";
import { formatRepeatLabel, REPEAT_OPTIONS } from "@shared/utils/recurrence";

interface TasksViewProps {
  store: WorkspaceStore;
  onOpenNote: (noteId: string) => void;
  onStartFocus?: (task: TaskItem) => void;
  activeFocusTaskId?: string;
}

const STATUS_FLOW: TaskStatus[] = ["todo", "in_progress", "done"];

export function TasksView({ store, onOpenNote, onStartFocus, activeFocusTaskId }: TasksViewProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const today = getTodayISO();
  const tomorrow = addDaysISO(today, 1);
  const weekDates = useMemo(() => getWeekDates(today), [today]);

  const [viewMode, setViewMode] = useState<"list" | "kanban">(() => {
    try {
      return localStorage.getItem("allset.tasks.viewMode") === "kanban" ? "kanban" : "list";
    } catch { return "list"; }
  });
  useEffect(() => {
    try { localStorage.setItem("allset.tasks.viewMode", viewMode); } catch { /* ignore */ }
  }, [viewMode]);
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<"all" | Priority>("all");
  const [tagFilter, setTagFilter] = useState("all");
  const [hideCompleted, setHideCompleted] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState<Priority>("medium");
  const [newDueDate, setNewDueDate] = useState(today);
  const [manualPriority, setManualPriority] = useState(false);
  const [manualDueDate, setManualDueDate] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [moreTagsOpen, setMoreTagsOpen] = useState(false);
  const [tagPopoverSearch, setTagPopoverSearch] = useState("");
  const moreTagsRef = useRef<HTMLDivElement | null>(null);
  const [syncingExt, setSyncingExt] = useState(false);
  const [extNotice, setExtNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!moreTagsOpen) return;
    const onDown = (e: MouseEvent) => { if (moreTagsRef.current && !moreTagsRef.current.contains(e.target as Node)) setMoreTagsOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMoreTagsOpen(false); };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [moreTagsOpen]);

  const enabledCliSkills = useMemo(
    () => (store.settings.mcpServers ?? []).filter((m) => m.enabled && (m.kind ?? "mcp") === "cli_skill" && m.command.trim()),
    [store.settings.mcpServers]
  );

  const handleSyncExternalTools = async () => {
    if (syncingExt || enabledCliSkills.length === 0) return;
    setSyncingExt(true);
    let total = 0, lastErr = "";
    try {
      const secrets = await getLocalSecrets();
      for (const srv of enabledCliSkills) {
        const res = await runCliSkillSync({ provider: srv.name, command: srv.command, envVars: parseEnvMap(secrets[`ext_env:${srv.id}`] ?? "") });
        if (res.ok) { store.mergeExternalEntities(res); total += res.tasks.length + res.events.length + res.notes.length; }
        else lastErr = res.message;
      }
      setExtNotice(total > 0 ? (isZh ? `已同步 ${total} 条外部事项` : `Synced ${total} items`) : lastErr || (isZh ? "同步完成" : "Synced"));
      window.setTimeout(() => setExtNotice(null), 3000);
    } finally { setSyncingExt(false); }
  };

  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    workspace.tasks.forEach((x) => x.tags.forEach((tg) => map.set(tg, (map.get(tg) ?? 0) + 1)));
    return map;
  }, [workspace.tasks]);

  const allTags = useMemo(() => Array.from(tagCounts.keys()).sort((a, b) => (tagCounts.get(b) ?? 0) - (tagCounts.get(a) ?? 0)), [tagCounts]);

  const { visibleTags, overflowTags } = useMemo(() => {
    if (allTags.length <= 4) return { visibleTags: allTags, overflowTags: [] as string[] };
    const head = allTags.slice(0, 4);
    if (tagFilter !== "all" && !head.includes(tagFilter) && allTags.includes(tagFilter)) head[3] = tagFilter;
    const headSet = new Set(head);
    return { visibleTags: head, overflowTags: allTags.filter((tg) => !headSet.has(tg)) };
  }, [allTags, tagFilter]);

  const completedCount = useMemo(() => workspace.tasks.filter((x) => x.completed).length, [workspace.tasks]);
  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.tasks.filter((x) => {
      if (hideCompleted && x.completed) return false;
      if (priorityFilter !== "all" && x.priority !== priorityFilter) return false;
      if (tagFilter !== "all" && !x.tags.includes(tagFilter)) return false;
      return !q || x.title.toLowerCase().includes(q) || x.tags.some((tg) => tg.toLowerCase().includes(q));
    });
  }, [workspace.tasks, search, priorityFilter, tagFilter, hideCompleted]);

  const selectedTask = useMemo(() => workspace.tasks.find((x) => x.id === selectedTaskId) ?? null, [workspace.tasks, selectedTaskId]);

  const parsedNewTask = useMemo(() => parseNaturalInput(newTitle), [newTitle]);
  const effectiveNewPriority: Priority = manualPriority ? newPriority : (parsedNewTask.priority ?? newPriority);
  const effectiveNewDueDate = manualDueDate ? newDueDate : (parsedNewTask.dueDate ?? newDueDate);

  const handleQuickCreate = () => {
    if (!newTitle.trim()) return;
    store.addTask({
      title: parsedNewTask.title || newTitle.trim(),
      priority: effectiveNewPriority,
      dueDate: effectiveNewDueDate,
      scheduledTime: parsedNewTask.startTime,
      tags: parsedNewTask.tags.length > 0 ? parsedNewTask.tags : undefined,
    });
    setNewTitle("");
    setManualPriority(false);
    setManualDueDate(false);
  };

  const handleAddSubtask = () => {
    if (!selectedTask || !newSubtaskTitle.trim()) return;
    store.updateTask(selectedTask.id, { subtasks: [...selectedTask.subtasks, { id: createId("st"), title: newSubtaskTitle.trim(), completed: false }] });
    setNewSubtaskTitle("");
  };

  const pLabel = (p: Priority) => (p === "high" ? t("priorityHigh") : p === "medium" ? t("priorityMedium") : t("priorityLow"));
  const dueBadge = (dueDate?: string, completed?: boolean) => {
    if (!dueDate) return null;
    if (dueDate === today) return { label: t("today"), bg: "var(--as-accent)", color: "var(--as-accent-fg)" };
    if (dueDate === tomorrow) return { label: isZh ? "明天" : "Tomorrow", bg: "var(--as-ochre-soft)", color: "var(--as-ochre)" };
    if (dueDate < today && !completed) return { label: `${dueDate.slice(5)} ${isZh ? "已过期" : "Overdue"}`, bg: "var(--as-warm-soft)", color: "var(--as-warm)" };
    if (weekDates.includes(dueDate)) return { label: isZh ? `本周 · ${dueDate.slice(5)}` : `Week · ${dueDate.slice(5)}`, bg: "var(--as-accent-soft)", color: "var(--as-accent)" };
    return { label: dueDate.slice(5), bg: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" };
  };

  const duePresets = [
    { id: "today", label: t("today"), value: today },
    { id: "tomorrow", label: isZh ? "明天" : "Tomorrow", value: tomorrow },
    { id: "week", label: isZh ? "本周" : "This Week", value: weekDates[6] },
  ];
  const prioOpts: { value: Priority; label: string; dot: string }[] = [
    { value: "high", label: t("priorityHigh"), dot: "var(--as-warm)" },
    { value: "medium", label: t("priorityMedium"), dot: "var(--as-ochre)" },
    { value: "low", label: t("priorityLow"), dot: "var(--as-ink-muted)" },
  ];
  const columns: { status: TaskStatus; title: string; dot: string }[] = [
    { status: "todo", title: t("statusTodo"), dot: "var(--as-ochre)" },
    { status: "in_progress", title: t("statusInProgress"), dot: "var(--as-accent)" },
    { status: "done", title: t("statusDone"), dot: "var(--as-sage)" },
  ];
  const hasFilters = priorityFilter !== "all" || tagFilter !== "all" || search.trim().length > 0 || hideCompleted;

  return (
    <div className="space-y-4">
      <div className="as-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl p-0.5" style={{ backgroundColor: "var(--as-surface-subtle)", border: "1px solid var(--as-border)" }}>
              {([{ key: "list", label: t("viewList"), Icon: ListBullets }, { key: "kanban", label: t("viewKanban"), Icon: Columns }] as const).map(({ key, label, Icon }) => (
                <button key={key} type="button" data-testid={`tasks-view-${key}`} onClick={() => setViewMode(key)} style={viewMode === key ? { backgroundColor: "var(--as-surface)", color: "var(--as-accent)" } : { color: "var(--as-ink-secondary)" }} className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition">
                  <Icon className="h-3.5 w-3.5" weight={viewMode === key ? "fill" : "duotone"} /><span>{label}</span>
                </button>
              ))}
            </div>
            <div className="relative">
              <MagnifyingGlass className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5" weight="bold" style={{ color: "var(--as-ink-muted)" }} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchTasksPlaceholder")} className="as-input w-44 rounded-xl py-1.5 pr-7 pl-8 text-xs" />
              {search && <button type="button" onClick={() => setSearch("")} className="absolute top-1.5 right-1.5 rounded p-0.5 hover:bg-[var(--as-surface-subtle)]" style={{ color: "var(--as-ink-muted)" }}><X className="h-3 w-3" /></button>}
            </div>
          </div>

          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleQuickCreate()} placeholder={t("newTaskPlaceholder")} className="as-input min-w-44 flex-1 rounded-xl px-3 py-1.5 text-xs sm:max-w-72" />
            <SegmentGroup<Priority>
              value={effectiveNewPriority}
              onChange={(p) => { setNewPriority(p); setManualPriority(true); }}
              options={prioOpts}
              testIdPrefix="tasks-new-priority"
            />
            <div className="hidden items-center rounded-xl p-0.5 xl:inline-flex" style={{ backgroundColor: "var(--as-surface-subtle)", border: "1px solid var(--as-border)" }}>
              {duePresets.map((p) => (
                <button key={p.id} type="button" data-testid={`tasks-new-due-${p.id}`} onClick={() => { setNewDueDate(p.value); setManualDueDate(true); }} className="rounded-lg px-2 py-1 text-[11px] font-medium transition" style={effectiveNewDueDate === p.value ? { backgroundColor: "var(--as-surface)", color: "var(--as-accent)", boxShadow: "0 1px 2px rgba(0,0,0,0.06)" } : { color: "var(--as-ink-muted)" }}>{p.label}</button>
              ))}
            </div>
            <button type="button" onClick={handleQuickCreate} className="as-btn-primary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"><Plus className="h-3.5 w-3.5" /><span>{t("add")}</span></button>
          </div>
        </div>

        {parsedNewTask.hasParsedMeta && (
          <div data-testid="tasks-nl-preview" className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
            <span style={{ color: "var(--as-ink-muted)" }}>{isZh ? "已识别：" : "Parsed:"}</span>
            {parsedNewTask.dueDate && (
              <span className="nl-chip tabular-nums inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>
                <CalendarBlank className="h-3 w-3" weight="duotone" />
                <span>{effectiveNewDueDate === today ? t("today") : effectiveNewDueDate === tomorrow ? (isZh ? "明天" : "Tomorrow") : effectiveNewDueDate.slice(5)}</span>
              </span>
            )}
            {parsedNewTask.startTime && (
              <span className="nl-chip tabular-nums inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}>
                <Clock className="h-3 w-3" weight="duotone" />
                <span>{parsedNewTask.endTime ? `${parsedNewTask.startTime}–${parsedNewTask.endTime}` : parsedNewTask.startTime}</span>
              </span>
            )}
            {parsedNewTask.priority && (
              <span className="nl-chip inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium" style={{ backgroundColor: PRIORITY_TONES[effectiveNewPriority].bg, color: PRIORITY_TONES[effectiveNewPriority].color }}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: PRIORITY_TONES[effectiveNewPriority].dot }} />
                <span>{pLabel(effectiveNewPriority)}</span>
              </span>
            )}
            {parsedNewTask.tags.map((tg) => (
              <span key={tg} className="nl-chip inline-flex items-center rounded-full px-2 py-0.5 font-medium" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>
                #{tg}
              </span>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t pt-3" style={{ borderColor: "var(--as-hairline)" }}>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            <SegmentGroup<"all" | Priority> value={priorityFilter} onChange={setPriorityFilter} testIdPrefix="tasks-filter-priority" options={[{ value: "all", label: t("all") }, ...prioOpts]} />
            {allTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag className="mr-0.5 h-3.5 w-3.5 shrink-0" weight="duotone" style={{ color: "var(--as-ink-muted)" }} />
                <button type="button" data-testid="tasks-filter-tag-all" onClick={() => setTagFilter("all")} className="shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition" style={pillStyle(tagFilter === "all")}>{t("all")}</button>
                {visibleTags.map((tg) => (
                  <button key={tg} type="button" data-testid={`tasks-filter-tag-${tg}`} onClick={() => setTagFilter(tagFilter === tg ? "all" : tg)} className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]" style={pillStyle(tagFilter === tg)}><span>{tg}</span></button>
                ))}
                {overflowTags.length > 0 && (
                  <div ref={moreTagsRef} className="relative inline-flex">
                    <button type="button" data-testid="tasks-filter-tags-more" onClick={() => { setMoreTagsOpen((v) => !v); setTagPopoverSearch(""); }} className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]" style={moreTagsOpen ? { backgroundColor: "var(--as-nav-active-bg)", borderColor: "var(--as-accent)", color: "var(--as-ink)" } : { backgroundColor: "var(--as-surface-subtle)", borderColor: "var(--as-hairline)", color: "var(--as-ink-secondary)" }}>
                      <span>+{overflowTags.length} {isZh ? "更多" : "more"}</span>
                      <CaretDown className={`h-3 w-3 transition-transform ${moreTagsOpen ? "rotate-180" : ""}`} weight="bold" />
                    </button>
                    {moreTagsOpen && (
                      <div data-testid="tasks-filter-tags-popover" className="as-sheet absolute top-full left-0 z-50 mt-1.5 w-60 rounded-2xl border p-2.5" style={{ borderColor: "var(--as-border-strong)", boxShadow: "var(--as-shadow-float)" }}>
                        {allTags.length > 6 && (
                          <div className="relative mb-2">
                            <MagnifyingGlass className="pointer-events-none absolute top-2 left-2.5 h-3 w-3" weight="bold" style={{ color: "var(--as-ink-muted)" }} />
                            <input autoFocus value={tagPopoverSearch} onChange={(e) => setTagPopoverSearch(e.target.value)} placeholder={isZh ? "筛选分类..." : "Filter tags..."} className="as-input w-full rounded-xl py-1 pr-2.5 pl-7 text-xs" />
                          </div>
                        )}
                        <div className="flex max-h-52 flex-wrap gap-1.5 overflow-y-auto">
                          {allTags.filter((tg) => !tagPopoverSearch.trim() || tg.toLowerCase().includes(tagPopoverSearch.trim().toLowerCase())).map((tg) => (
                            <button key={tg} type="button" onClick={() => { setTagFilter(tagFilter === tg ? "all" : tg); setMoreTagsOpen(false); }} className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition hover:border-[var(--as-border-strong)]" style={pillStyle(tagFilter === tg, true)}>
                              <span>{tg}</span><span className="tabular-nums text-[10px] opacity-65">{tagCounts.get(tg) ?? 0}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {extNotice && <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" }}>{extNotice}</span>}
            {enabledCliSkills.length > 0 && (
              <button type="button" data-testid="tasks-sync-ext-btn" disabled={syncingExt} onClick={() => void handleSyncExternalTools()} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition hover:border-[var(--as-accent)] disabled:opacity-50" style={{ borderColor: "var(--as-hairline)", color: "var(--as-ink-secondary)" }}>
                <ArrowsClockwise className={`h-3 w-3 ${syncingExt ? "animate-spin" : ""}`} weight="bold" /><span>{isZh ? "同步外部工具" : "Sync Tools"}</span>
              </button>
            )}
            <button type="button" data-testid="tasks-toggle-completed" onClick={() => setHideCompleted((v) => !v)} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition" style={pillStyle(hideCompleted)}>
              {hideCompleted ? <><Eye className="h-3.5 w-3.5" weight="duotone" /><span>{isZh ? `显示全部${completedCount ? ` (${completedCount})` : ""}` : `Show All${completedCount ? ` (${completedCount})` : ""}`}</span></> : <><EyeSlash className="h-3.5 w-3.5" weight="duotone" /><span>{isZh ? "隐藏已完成" : "Hide Done"}</span></>}
            </button>
          </div>
        </div>
      </div>

      {viewMode === "list" ? (
        <div className="as-card divide-y rounded-2xl" style={{ borderColor: "var(--as-border)" }}>
          {filteredTasks.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-xs" style={{ color: "var(--as-ink-muted)" }}>
              <span>{hasFilters ? (isZh ? "当前筛选下没有匹配的任务" : "No tasks match your filters") : (isZh ? "还没有任务，在上方写下第一条吧" : "No tasks yet")}</span>
              {hasFilters && <button type="button" onClick={() => { setPriorityFilter("all"); setTagFilter("all"); setSearch(""); setHideCompleted(false); }} className="as-btn-ghost rounded-lg px-3 py-1 text-xs font-medium">{isZh ? "清除筛选" : "Clear filters"}</button>}
            </div>
          ) : (
            filteredTasks.map((task) => {
              const p = PRIORITY_TONES[task.priority];
              const due = dueBadge(task.dueDate, task.completed);
              const subDone = task.subtasks.filter((s) => s.completed).length;
              const linkedNote = task.linkedNoteId ? workspace.notes.find((n) => n.id === task.linkedNoteId) : null;
              return (
                <div key={task.id} style={{ borderColor: "var(--as-hairline)" }} className="group flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition hover:bg-[var(--as-nav-hover-bg)]">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button type="button" onClick={() => store.updateTask(task.id, { completed: !task.completed })}>
                      {task.completed ? <CheckCircle className="h-4 w-4" weight="fill" style={{ color: "var(--as-sage)" }} /> : <Circle className="h-4 w-4" style={{ color: "var(--as-ink-muted)" }} />}
                    </button>
                    <button type="button" onClick={() => setSelectedTaskId(task.id)} className={`min-w-0 flex-1 truncate text-left text-sm font-medium hover:underline ${task.completed ? "line-through opacity-55" : ""}`}>{task.title}</button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {task.external && (
                      <a href={task.external.url || "#"} target="_blank" rel="noreferrer" onClick={(e) => { if (!task.external?.url) e.preventDefault(); }} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold hover:underline" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>
                        <span>{task.external.label ?? task.external.externalId}</span>{task.external.url && <span>↗</span>}
                      </a>
                    )}
                    {due && <span className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ backgroundColor: due.bg, color: due.color }}>{due.label}</span>}
                    {task.repeat && task.repeat !== "none" && (
                      <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>
                        <Repeat className="h-2.5 w-2.5" weight="bold" /><span>{formatRepeatLabel(task.repeat, locale)}</span>
                      </span>
                    )}
                    {task.subtasks.length > 0 && <span className="tabular-nums rounded-md px-2 py-0.5 text-[11px]" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{subDone}/{task.subtasks.length}</span>}
                    {task.tags.map((tg) => (
                      <button key={tg} type="button" onClick={() => setTagFilter(tagFilter === tg ? "all" : tg)} className="rounded-md px-2 py-0.5 text-[11px] hover:opacity-80" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>#{tg}</button>
                    ))}
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: p.color }}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: p.dot }} />
                      <span>{pLabel(task.priority)}</span>
                    </span>
                    {linkedNote && (
                      <button type="button" onClick={() => onOpenNote(linkedNote.id)} className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px]" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}>
                        <Notebook className="h-3 w-3" weight="duotone" /><span className="max-w-24 truncate">{linkedNote.title}</span>
                      </button>
                    )}
                    {!task.completed && onStartFocus && (
                      <button type="button" data-testid={`task-focus-btn-${task.id}`} title={isZh ? "专注此任务" : "Focus on task"} onClick={() => onStartFocus(task)} className={`rounded-lg p-1.5 transition ${activeFocusTaskId === task.id ? "opacity-100" : "as-btn-ghost opacity-75 group-hover:opacity-100"}`} style={activeFocusTaskId === task.id ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" } : undefined}>
                        <Play className="h-3.5 w-3.5" weight="fill" />
                      </button>
                    )}
                    {!task.completed && (
                      <button type="button" title={t("scheduleToToday")} onClick={() => store.scheduleTaskToEvent(task, today)} className="as-btn-ghost rounded-lg p-1.5"><CalendarPlus className="h-3.5 w-3.5" /></button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className={`grid grid-cols-1 gap-4 ${hideCompleted ? "md:grid-cols-2" : "md:grid-cols-3"}`}>
          {columns.filter((c) => !(hideCompleted && c.status === "done")).map((col) => {
            const items = filteredTasks.filter((x) => x.status === col.status);
            return (
              <div key={col.status} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (dragTaskId) { store.updateTask(dragTaskId, { status: col.status }); setDragTaskId(null); } }} className="as-card flex min-h-[260px] flex-col rounded-2xl p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: col.dot }} /><span className="text-sm font-semibold">{col.title}</span></div>
                  <span className="tabular-nums rounded-full px-2 py-0.5 text-xs font-semibold" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{items.length}</span>
                </div>
                <div className="flex-1 space-y-2.5">
                  {items.map((task) => {
                    const p = PRIORITY_TONES[task.priority];
                    const due = dueBadge(task.dueDate, task.completed);
                    const subDone = task.subtasks.filter((s) => s.completed).length;
                    const step = (d: -1 | 1) => store.updateTask(task.id, { status: STATUS_FLOW[Math.max(0, Math.min(2, STATUS_FLOW.indexOf(task.status) + d))] });
                    return (
                      <div key={task.id} draggable onDragStart={() => setDragTaskId(task.id)} className="cursor-grab rounded-xl border p-3 transition hover:border-[var(--as-accent)]" style={{ backgroundColor: "var(--as-surface-subtle)", borderColor: "var(--as-border)" }}>
                        <div className="flex items-start justify-between gap-2">
                          <button type="button" onClick={() => setSelectedTaskId(task.id)} className="text-left text-sm font-medium hover:underline">{task.title}</button>
                          <span className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: p.bg, color: p.color }}>{pLabel(task.priority)}</span>
                        </div>
                        <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5">
                            {due && <span className="tabular-nums rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: due.bg, color: due.color }}>{due.label}</span>}
                            {task.repeat && task.repeat !== "none" && <span className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--as-surface)", color: "var(--as-ink-secondary)" }}><Repeat className="h-2.5 w-2.5" /><span>{formatRepeatLabel(task.repeat, locale)}</span></span>}
                            {task.subtasks.length > 0 && <span className="tabular-nums" style={{ color: "var(--as-ink-muted)" }}>{subDone}/{task.subtasks.length}</span>}
                          </div>
                          <div className="flex items-center gap-1">
                            {!task.completed && onStartFocus && (
                              <button type="button" title={isZh ? "专注此任务" : "Focus on task"} onClick={() => onStartFocus(task)} className="as-btn-ghost rounded-md p-1" style={activeFocusTaskId === task.id ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" } : undefined}><Play className="h-3 w-3" /></button>
                            )}
                            {col.status !== "todo" && <button type="button" aria-label={isZh ? "移至上一列" : "Move left"} onClick={() => step(-1)} className="as-btn-ghost rounded-md p-1"><ArrowLeft className="h-3 w-3" /></button>}
                            {col.status !== "done" && <button type="button" aria-label={isZh ? "移至下一列" : "Move right"} onClick={() => step(1)} className="as-btn-ghost rounded-md p-1"><ArrowRight className="h-3 w-3" /></button>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedTask && (
        <ModalShell onClose={() => setSelectedTaskId(null)}>
          <div className="p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold">{t("taskDetail")}</h3>
              <button type="button" onClick={() => setSelectedTaskId(null)} className="rounded-lg p-1 hover:bg-[var(--as-surface-subtle)]"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3.5 text-xs">
              <input value={selectedTask.title} onChange={(e) => store.updateTask(selectedTask.id, { title: e.target.value })} className="as-input w-full rounded-xl px-3 py-2 text-sm font-semibold" />
              <textarea rows={2} value={selectedTask.description ?? ""} onChange={(e) => store.updateTask(selectedTask.id, { description: e.target.value })} placeholder={t("taskDesc")} className="as-input w-full resize-none rounded-xl px-3 py-2 text-xs" />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "状态" : "Status"}</div>
                  <SegmentGroup<TaskStatus> className="grid w-full grid-cols-3" value={selectedTask.status} onChange={(status) => store.updateTask(selectedTask.id, { status })} testIdPrefix="task-detail-status" options={columns.map((c) => ({ value: c.status, label: c.title, dot: c.dot }))} />
                </div>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "优先级" : "Priority"}</div>
                  <SegmentGroup<Priority> className="grid w-full grid-cols-3" value={selectedTask.priority} onChange={(priority) => store.updateTask(selectedTask.id, { priority })} testIdPrefix="task-detail-priority" options={prioOpts} />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-1 text-[11px] font-medium" style={{ color: "var(--as-ink-muted)" }}><CalendarDots className="h-3.5 w-3.5" weight="duotone" /><span>{isZh ? "到期时间" : "Due Date"}</span></div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    {duePresets.map((p) => (
                      <button key={p.id} type="button" data-testid={`task-detail-due-${p.id}`} onClick={() => store.updateTask(selectedTask.id, { dueDate: p.value })} className="rounded-full border px-2.5 py-1 text-xs font-medium transition" style={pillStyle(selectedTask.dueDate === p.value)}>{p.label}</button>
                    ))}
                  </div>
                  <input type="date" value={selectedTask.dueDate ?? ""} onChange={(e) => store.updateTask(selectedTask.id, { dueDate: e.target.value || undefined })} className="as-input ml-auto rounded-xl px-2.5 py-1.5 text-xs" />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-1 text-[11px] font-medium" style={{ color: "var(--as-ink-muted)" }}><Repeat className="h-3 w-3" /><span>{isZh ? "重复周期" : "Repeat"}</span></div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {REPEAT_OPTIONS.map((rule) => (
                    <button key={rule} type="button" data-testid={`task-repeat-${rule}`} onClick={() => store.updateTask(selectedTask.id, { repeat: rule === "none" ? undefined : rule })} className="rounded-full border px-2.5 py-1 text-xs font-medium transition" style={pillStyle((selectedTask.repeat ?? "none") === rule)}>
                      {formatRepeatLabel(rule, locale)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <input value={selectedTask.tags.join(", ")} onChange={(e) => store.updateTask(selectedTask.id, { tags: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} placeholder={t("taskTags")} className="as-input rounded-xl px-3 py-2 text-xs" />
                <SelectMenu value={selectedTask.linkedNoteId ?? ""} size="md" align="right" onChange={(val) => store.updateTask(selectedTask.id, { linkedNoteId: val || undefined })} options={[{ value: "", label: t("noLinkedNote") }, ...workspace.notes.map((n) => ({ value: n.id, label: `${n.icon} ${n.title}` }))]} />
              </div>

              <div className="rounded-xl border p-3" style={{ borderColor: "var(--as-border)" }}>
                <div className="mb-2 flex items-center justify-between font-semibold">
                  <span>{t("taskSubtasks")}</span>
                  <span className="tabular-nums" style={{ color: "var(--as-ink-muted)" }}>{selectedTask.subtasks.filter((s) => s.completed).length}/{selectedTask.subtasks.length}</span>
                </div>
                <div className="space-y-1.5">
                  {selectedTask.subtasks.map((st) => (
                    <div key={st.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-[var(--as-surface-subtle)]">
                      <button type="button" onClick={() => store.updateTask(selectedTask.id, { subtasks: selectedTask.subtasks.map((s) => (s.id === st.id ? { ...s, completed: !s.completed } : s)) })} className="flex flex-1 items-center gap-2 text-left">
                        {st.completed ? <CheckCircle className="h-3.5 w-3.5" weight="fill" style={{ color: "var(--as-sage)" }} /> : <Circle className="h-3.5 w-3.5" style={{ color: "var(--as-ink-muted)" }} />}
                        <span className={st.completed ? "line-through opacity-55" : ""}>{st.title}</span>
                      </button>
                      <button type="button" onClick={() => store.updateTask(selectedTask.id, { subtasks: selectedTask.subtasks.filter((s) => s.id !== st.id) })} style={{ color: "var(--as-warm)" }}><Trash className="h-3 w-3" /></button>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex gap-1.5">
                  <input value={newSubtaskTitle} onChange={(e) => setNewSubtaskTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleAddSubtask()} placeholder={t("addSubtaskPlaceholder")} className="as-input flex-1 rounded-lg px-2.5 py-1.5 text-xs" />
                  <button type="button" onClick={handleAddSubtask} className="as-btn-primary rounded-lg px-3 py-1.5 text-xs font-medium">{t("add")}</button>
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between">
              <button type="button" onClick={() => { store.deleteTask(selectedTask.id); setSelectedTaskId(null); }} className="flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium" style={{ backgroundColor: "var(--as-warm-soft)", color: "var(--as-warm)" }}><Trash className="h-3.5 w-3.5" weight="duotone" /><span>{t("delete")}</span></button>
              <button type="button" onClick={() => setSelectedTaskId(null)} className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium">{t("save")}</button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
