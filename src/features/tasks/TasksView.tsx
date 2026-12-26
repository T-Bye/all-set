import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  Circle,
  Columns3,
  Eye,
  EyeOff,
  FileText,
  ListTodo,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  getLocalSecrets,
  parseEnvMap,
  runCliSkillSync,
} from "@shared/api/tauriBridge";
import { SelectMenu } from "@shared/components/SelectMenu";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { Priority, TaskItem, TaskStatus } from "@shared/types/workspace";
import {
  addDaysISO,
  createId,
  getTodayISO,
  getWeekDates,
} from "@shared/utils/date";
import { formatRepeatLabel, REPEAT_OPTIONS } from "@shared/utils/recurrence";

interface TasksViewProps {
  store: WorkspaceStore;
  onOpenNote: (noteId: string) => void;
  onStartFocus?: (task: TaskItem) => void;
  activeFocusTaskId?: string;
}

const STATUS_FLOW: TaskStatus[] = ["todo", "in_progress", "done"];

export function TasksView({
  store,
  onOpenNote,
  onStartFocus,
  activeFocusTaskId,
}: TasksViewProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const today = getTodayISO();
  const tomorrow = addDaysISO(today, 1);
  const weekDates = useMemo(() => getWeekDates(today), [today]);
  const endOfWeek = weekDates[6];

  const [viewMode, setViewMode] = useState<"list" | "kanban">("list");
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<"all" | Priority>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [hideCompleted, setHideCompleted] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState<Priority>("medium");
  const [newDueDate, setNewDueDate] = useState<string>(today);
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
    const onDown = (e: MouseEvent) => {
      if (moreTagsRef.current && !moreTagsRef.current.contains(e.target as Node)) {
        setMoreTagsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreTagsOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [moreTagsOpen]);

  const enabledCliSkills = useMemo(
    () =>
      (store.settings.mcpServers ?? []).filter(
        (m) => m.enabled && (m.kind ?? "mcp") === "cli_skill" && m.command.trim()
      ),
    [store.settings.mcpServers]
  );

  const handleSyncExternalTools = async () => {
    if (syncingExt || enabledCliSkills.length === 0) return;
    setSyncingExt(true);
    let totalItems = 0;
    let lastErr = "";
    try {
      const secrets = await getLocalSecrets();
      for (const srv of enabledCliSkills) {
        const res = await runCliSkillSync({
          provider: srv.name,
          command: srv.command,
          envVars: parseEnvMap(secrets[`ext_env:${srv.id}`] ?? ""),
        });
        if (res.ok) {
          store.mergeExternalEntities({
            tasks: res.tasks,
            events: res.events,
            notes: res.notes,
          });
          totalItems += res.tasks.length + res.events.length + res.notes.length;
        } else {
          lastErr = res.message;
        }
      }
      setExtNotice(
        totalItems > 0
          ? isZh
            ? `已同步 ${totalItems} 条外部事项`
            : `Synced ${totalItems} items`
          : lastErr || (isZh ? "同步完成" : "Synced")
      );
      window.setTimeout(() => setExtNotice(null), 3000);
    } finally {
      setSyncingExt(false);
    }
  };

  // Count tasks per tag and sort most-used first so high-frequency categories always stay visible
  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    workspace.tasks.forEach((item) =>
      item.tags.forEach((tg) => map.set(tg, (map.get(tg) ?? 0) + 1))
    );
    return map;
  }, [workspace.tasks]);

  const allTags = useMemo(
    () =>
      Array.from(tagCounts.keys()).sort(
        (a, b) => (tagCounts.get(b) ?? 0) - (tagCounts.get(a) ?? 0)
      ),
    [tagCounts]
  );

  const MAX_INLINE_TAGS = 4;
  const { visibleTags, overflowTags } = useMemo(() => {
    if (allTags.length <= MAX_INLINE_TAGS) {
      return { visibleTags: allTags, overflowTags: [] as string[] };
    }
    const head = allTags.slice(0, MAX_INLINE_TAGS);
    if (tagFilter !== "all" && !head.includes(tagFilter) && allTags.includes(tagFilter)) {
      head[MAX_INLINE_TAGS - 1] = tagFilter;
    }
    const headSet = new Set(head);
    return {
      visibleTags: head,
      overflowTags: allTags.filter((tg) => !headSet.has(tg)),
    };
  }, [allTags, tagFilter]);

  const completedCount = useMemo(
    () => workspace.tasks.filter((item) => item.completed).length,
    [workspace.tasks]
  );

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.tasks.filter((item) => {
      if (hideCompleted && item.completed) return false;
      if (priorityFilter !== "all" && item.priority !== priorityFilter) return false;
      if (tagFilter !== "all" && !item.tags.includes(tagFilter)) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.tags.some((tg) => tg.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [workspace.tasks, search, priorityFilter, tagFilter, hideCompleted]);

  const selectedTask = useMemo(
    () => workspace.tasks.find((item) => item.id === selectedTaskId) ?? null,
    [workspace.tasks, selectedTaskId]
  );

  const handleQuickCreate = () => {
    if (!newTitle.trim()) return;
    store.addTask({
      title: newTitle.trim(),
      priority: newPriority,
      dueDate: newDueDate,
    });
    setNewTitle("");
  };

  const handleStepStatus = (task: TaskItem, delta: -1 | 1) => {
    const idx = STATUS_FLOW.indexOf(task.status);
    const nextIdx = Math.max(0, Math.min(STATUS_FLOW.length - 1, idx + delta));
    store.updateTask(task.id, { status: STATUS_FLOW[nextIdx] });
  };

  const handleAddSubtask = () => {
    if (!selectedTask || !newSubtaskTitle.trim()) return;
    store.updateTask(selectedTask.id, {
      subtasks: [
        ...selectedTask.subtasks,
        { id: createId("st"), title: newSubtaskTitle.trim(), completed: false },
      ],
    });
    setNewSubtaskTitle("");
  };

  const priorityMeta = (p: Priority) => {
    if (p === "high")
      return {
        label: t("priorityHigh"),
        bg: "var(--as-warm-soft)",
        color: "var(--as-warm)",
        dot: "var(--as-warm)",
      };
    if (p === "medium")
      return {
        label: t("priorityMedium"),
        bg: "var(--as-ochre-soft)",
        color: "var(--as-ochre)",
        dot: "var(--as-ochre)",
      };
    return {
      label: t("priorityLow"),
      bg: "var(--as-surface-subtle)",
      color: "var(--as-ink-muted)",
      dot: "var(--as-ink-muted)",
    };
  };

  const dueDateBadge = (dueDate?: string, completed?: boolean) => {
    if (!dueDate) return null;
    if (dueDate === today) {
      return {
        label: t("today"),
        bg: "var(--as-accent)",
        color: "var(--as-accent-fg)",
      };
    }
    if (dueDate === tomorrow) {
      return {
        label: isZh ? "明天" : "Tomorrow",
        bg: "var(--as-ochre-soft)",
        color: "var(--as-ochre)",
      };
    }
    if (dueDate < today && !completed) {
      return {
        label: `${dueDate.slice(5)} ${isZh ? "已过期" : "Overdue"}`,
        bg: "var(--as-warm-soft)",
        color: "var(--as-warm)",
      };
    }
    if (weekDates.includes(dueDate)) {
      return {
        label: isZh ? `本周 · ${dueDate.slice(5)}` : `Week · ${dueDate.slice(5)}`,
        bg: "var(--as-accent-soft)",
        color: "var(--as-accent)",
      };
    }
    return {
      label: dueDate.slice(5),
      bg: "var(--as-surface-subtle)",
      color: "var(--as-ink-secondary)",
    };
  };

  const duePresets = [
    { id: "today", label: t("today"), value: today },
    { id: "tomorrow", label: isZh ? "明天" : "Tomorrow", value: tomorrow },
    { id: "week", label: isZh ? "本周" : "This Week", value: endOfWeek },
  ];

  const columns: { status: TaskStatus; title: string; dot: string }[] = [
    { status: "todo", title: t("statusTodo"), dot: "var(--as-ochre)" },
    { status: "in_progress", title: t("statusInProgress"), dot: "var(--as-accent)" },
    { status: "done", title: t("statusDone"), dot: "var(--as-sage)" },
  ];

  const hasActiveFilters =
    priorityFilter !== "all" ||
    tagFilter !== "all" ||
    search.trim().length > 0 ||
    hideCompleted;

  return (
    <div className="space-y-4">
      {/* 顶部工具栏：第一行视图/搜索/快速新建；第二行一键胶囊筛选条 */}
      <div className="as-card space-y-3 rounded-2xl p-4">
        {/* 第一行：视图切换 + 搜索 + 快速新建（含紧凑优先级与到期胶囊） */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-xl p-0.5"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                border: "1px solid var(--as-border)",
              }}
            >
              <button
                type="button"
                data-testid="tasks-view-list"
                onClick={() => setViewMode("list")}
                style={
                  viewMode === "list"
                    ? { backgroundColor: "var(--as-surface)", color: "var(--as-accent)" }
                    : { color: "var(--as-ink-secondary)" }
                }
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition"
              >
                <ListTodo className="h-3.5 w-3.5" />
                <span>{t("viewList")}</span>
              </button>
              <button
                type="button"
                data-testid="tasks-view-kanban"
                onClick={() => setViewMode("kanban")}
                style={
                  viewMode === "kanban"
                    ? { backgroundColor: "var(--as-surface)", color: "var(--as-accent)" }
                    : { color: "var(--as-ink-secondary)" }
                }
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition"
              >
                <Columns3 className="h-3.5 w-3.5" />
                <span>{t("viewKanban")}</span>
              </button>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5"
                style={{ color: "var(--as-ink-muted)" }}
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("searchTasksPlaceholder")}
                className="as-input w-44 rounded-xl py-1.5 pr-7 pl-8 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute top-1.5 right-1.5 rounded p-0.5 hover:bg-[var(--as-surface-subtle)]"
                  style={{ color: "var(--as-ink-muted)" }}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* 快速新建栏 */}
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleQuickCreate()}
              placeholder={t("newTaskPlaceholder")}
              className="as-input min-w-44 flex-1 rounded-xl px-3 py-1.5 text-xs sm:max-w-72"
            />

            {/* 3 个紧凑直觉优先级胶囊 */}
            <div
              className="inline-flex items-center rounded-xl p-0.5"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                border: "1px solid var(--as-border)",
              }}
              role="group"
              aria-label={isZh ? "新建任务优先级" : "New task priority"}
            >
              {(["high", "medium", "low"] as Priority[]).map((p) => {
                const meta = priorityMeta(p);
                const active = newPriority === p;
                return (
                  <button
                    key={p}
                    type="button"
                    data-testid={`tasks-new-priority-${p}`}
                    onClick={() => setNewPriority(p)}
                    className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--as-surface)",
                            color: meta.color,
                            boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
                          }
                        : { color: "var(--as-ink-muted)" }
                    }
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{
                        backgroundColor: meta.dot,
                        opacity: active ? 1 : 0.45,
                      }}
                    />
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>

            {/* 到期快捷标签 */}
            <div
              className="hidden items-center rounded-xl p-0.5 xl:inline-flex"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                border: "1px solid var(--as-border)",
              }}
              role="group"
              aria-label={isZh ? "快捷到期日" : "Quick due date"}
            >
              {duePresets.map((preset) => {
                const active = newDueDate === preset.value;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`tasks-new-due-${preset.id}`}
                    onClick={() => setNewDueDate(preset.value)}
                    className="rounded-lg px-2 py-1 text-[11px] font-medium transition"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--as-surface)",
                            color: "var(--as-accent)",
                            boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
                          }
                        : { color: "var(--as-ink-muted)" }
                    }
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleQuickCreate}
              className="as-btn-primary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("add")}</span>
            </button>
          </div>
        </div>

        {/* 第二行：一键横向胶囊筛选条（优先级分段 + 精简 Top 4 分类胶囊 + 更多收纳浮层 + 隐藏已完成） */}
        <div
          className="flex flex-wrap items-center justify-between gap-2.5 border-t pt-3"
          style={{ borderColor: "var(--as-hairline)" }}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            {/* 优先级分段胶囊：全部 | 高 | 中 | 低 */}
            <div
              className="inline-flex shrink-0 items-center rounded-xl p-0.5"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                border: "1px solid var(--as-border)",
              }}
              role="group"
              aria-label={isZh ? "按优先级筛选" : "Filter by priority"}
            >
              {(
                [
                  { value: "all", label: t("all"), dot: undefined },
                  { value: "high", label: t("priorityHigh"), dot: "var(--as-warm)" },
                  { value: "medium", label: t("priorityMedium"), dot: "var(--as-ochre)" },
                  { value: "low", label: t("priorityLow"), dot: "var(--as-ink-muted)" },
                ] as { value: "all" | Priority; label: string; dot?: string }[]
              ).map((opt) => {
                const active = priorityFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={`tasks-filter-priority-${opt.value}`}
                    onClick={() => setPriorityFilter(opt.value)}
                    className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--as-surface)",
                            color: opt.dot ?? "var(--as-accent)",
                            boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
                          }
                        : { color: "var(--as-ink-secondary)" }
                    }
                  >
                    {opt.dot && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor: opt.dot,
                          opacity: active ? 1 : 0.65,
                        }}
                      />
                    )}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {/* 精简分类胶囊：仅展示最常用的前 4 个，其余收纳进「+N 更多」精致浮层，彻底告别长条与滚动条 */}
            {allTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag
                  className="mr-0.5 h-3.5 w-3.5 shrink-0"
                  strokeWidth={1.7}
                  style={{ color: "var(--as-ink-muted)" }}
                />
                <button
                  type="button"
                  data-testid="tasks-filter-tag-all"
                  onClick={() => setTagFilter("all")}
                  className="shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition"
                  style={
                    tagFilter === "all"
                      ? {
                          backgroundColor: "var(--as-accent-soft)",
                          borderColor: "var(--as-accent-border)",
                          color: "var(--as-accent)",
                        }
                      : {
                          backgroundColor: "transparent",
                          borderColor: "var(--as-hairline)",
                          color: "var(--as-ink-secondary)",
                        }
                  }
                >
                  {t("all")}
                </button>
                {visibleTags.map((tg) => {
                  const active = tagFilter === tg;
                  return (
                    <button
                      key={tg}
                      type="button"
                      data-testid={`tasks-filter-tag-${tg}`}
                      onClick={() => setTagFilter(active ? "all" : tg)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]"
                      style={
                        active
                          ? {
                              backgroundColor: "var(--as-accent-soft)",
                              borderColor: "var(--as-accent-border)",
                              color: "var(--as-accent)",
                            }
                          : {
                              backgroundColor: "transparent",
                              borderColor: "var(--as-hairline)",
                              color: "var(--as-ink-secondary)",
                            }
                      }
                    >
                      <span>{tg}</span>
                    </button>
                  );
                })}

                {overflowTags.length > 0 && (
                  <div ref={moreTagsRef} className="relative inline-flex">
                    <button
                      type="button"
                      data-testid="tasks-filter-tags-more"
                      onClick={() => {
                        setMoreTagsOpen((v) => !v);
                        setTagPopoverSearch("");
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]"
                      style={
                        moreTagsOpen
                          ? {
                              backgroundColor: "var(--as-nav-active-bg)",
                              borderColor: "var(--as-accent)",
                              color: "var(--as-ink)",
                            }
                          : {
                              backgroundColor: "var(--as-surface-subtle)",
                              borderColor: "var(--as-hairline)",
                              color: "var(--as-ink-secondary)",
                            }
                      }
                    >
                      <span>
                        +{overflowTags.length} {isZh ? "更多" : "more"}
                      </span>
                      <ChevronDown
                        className={`h-3 w-3 transition-transform ${
                          moreTagsOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {moreTagsOpen && (
                      <div
                        data-testid="tasks-filter-tags-popover"
                        className="as-sheet absolute top-full left-0 z-50 mt-1.5 w-60 rounded-2xl border p-2.5"
                        style={{
                          borderColor: "var(--as-border-strong)",
                          boxShadow: "var(--as-shadow-float)",
                        }}
                      >
                        {allTags.length > 6 && (
                          <div className="relative mb-2">
                            <Search
                              className="pointer-events-none absolute top-2 left-2.5 h-3 w-3"
                              style={{ color: "var(--as-ink-muted)" }}
                            />
                            <input
                              autoFocus
                              value={tagPopoverSearch}
                              onChange={(e) => setTagPopoverSearch(e.target.value)}
                              placeholder={isZh ? "筛选分类..." : "Filter tags..."}
                              className="as-input w-full rounded-xl py-1 pr-2.5 pl-7 text-xs"
                            />
                          </div>
                        )}
                        <div className="flex max-h-52 flex-wrap gap-1.5 overflow-y-auto">
                          {allTags
                            .filter((tg) =>
                              !tagPopoverSearch.trim()
                                ? true
                                : tg
                                    .toLowerCase()
                                    .includes(tagPopoverSearch.trim().toLowerCase())
                            )
                            .map((tg) => {
                              const active = tagFilter === tg;
                              const cnt = tagCounts.get(tg) ?? 0;
                              return (
                                <button
                                  key={tg}
                                  type="button"
                                  onClick={() => {
                                    setTagFilter(active ? "all" : tg);
                                    setMoreTagsOpen(false);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition hover:border-[var(--as-border-strong)]"
                                  style={
                                    active
                                      ? {
                                          backgroundColor: "var(--as-accent-soft)",
                                          borderColor: "var(--as-accent-border)",
                                          color: "var(--as-accent)",
                                        }
                                      : {
                                          backgroundColor: "var(--as-surface-subtle)",
                                          borderColor: "var(--as-hairline)",
                                          color: "var(--as-ink-secondary)",
                                        }
                                  }
                                >
                                  <span>{tg}</span>
                                  <span className="tabular-nums text-[10px] opacity-65">
                                    {cnt}
                                  </span>
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {extNotice && (
              <span
                className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: "var(--as-accent-soft)",
                  color: "var(--as-accent)",
                }}
              >
                {extNotice}
              </span>
            )}
            {enabledCliSkills.length > 0 && (
              <button
                type="button"
                data-testid="tasks-sync-ext-btn"
                disabled={syncingExt}
                onClick={() => void handleSyncExternalTools()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition hover:border-[var(--as-accent)] disabled:opacity-50"
                style={{
                  borderColor: "var(--as-hairline)",
                  color: "var(--as-ink-secondary)",
                }}
              >
                <RefreshCw className={`h-3 w-3 ${syncingExt ? "animate-spin" : ""}`} />
                <span>{isZh ? "同步外部工具" : "Sync Tools"}</span>
              </button>
            )}
            {/* 一键切换：隐藏已完成 / 显示全部 */}
            <button
              type="button"
              data-testid="tasks-toggle-completed"
              onClick={() => setHideCompleted((v) => !v)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition"
              style={
                hideCompleted
                  ? {
                      backgroundColor: "var(--as-accent-soft)",
                      borderColor: "var(--as-accent-border)",
                      color: "var(--as-accent)",
                    }
                  : {
                      backgroundColor: "transparent",
                      borderColor: "var(--as-hairline)",
                      color: "var(--as-ink-secondary)",
                    }
              }
            >
              {hideCompleted ? (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  <span>
                    {isZh
                      ? `显示全部${completedCount > 0 ? ` (${completedCount})` : ""}`
                      : `Show All${completedCount > 0 ? ` (${completedCount})` : ""}`}
                  </span>
                </>
              ) : (
                <>
                  <EyeOff className="h-3.5 w-3.5" />
                  <span>{isZh ? "隐藏已完成" : "Hide Done"}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* 清单视图 */}
      {viewMode === "list" ? (
        <div className="as-card divide-y rounded-2xl" style={{ borderColor: "var(--as-border)" }}>
          {filteredTasks.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center gap-2 py-14 text-xs"
              style={{ color: "var(--as-ink-muted)" }}
            >
              <span>
                {hasActiveFilters
                  ? isZh
                    ? "当前筛选下没有匹配的任务"
                    : "No tasks match your filters"
                  : isZh
                    ? "还没有任务，在上方写下第一条吧"
                    : "No tasks yet"}
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setPriorityFilter("all");
                    setTagFilter("all");
                    setSearch("");
                    setHideCompleted(false);
                  }}
                  className="as-btn-ghost rounded-lg px-3 py-1 text-xs font-medium"
                >
                  {isZh ? "清除筛选" : "Clear filters"}
                </button>
              )}
            </div>
          ) : (
            filteredTasks.map((task) => {
              const p = priorityMeta(task.priority);
              const due = dueDateBadge(task.dueDate, task.completed);
              const subDone = task.subtasks.filter((s) => s.completed).length;
              const linkedNote = task.linkedNoteId
                ? workspace.notes.find((n) => n.id === task.linkedNoteId)
                : null;
              return (
                <div
                  key={task.id}
                  style={{ borderColor: "var(--as-hairline)" }}
                  className="group flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition hover:bg-[var(--as-nav-hover-bg)]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        store.updateTask(task.id, { completed: !task.completed })
                      }
                    >
                      {task.completed ? (
                        <CheckCircle2
                          className="h-4 w-4"
                          style={{ color: "var(--as-sage)" }}
                        />
                      ) : (
                        <Circle
                          className="h-4 w-4"
                          style={{ color: "var(--as-ink-muted)" }}
                        />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedTaskId(task.id)}
                      className={`min-w-0 flex-1 truncate text-left text-sm font-medium hover:underline ${
                        task.completed ? "line-through opacity-55" : ""
                      }`}
                    >
                      {task.title}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {task.external && (
                      <a
                        href={task.external.url || "#"}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          if (!task.external?.url) e.preventDefault();
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold hover:underline"
                        style={{
                          backgroundColor: "var(--as-surface-subtle)",
                          color: "var(--as-ink-secondary)",
                        }}
                      >
                        <span>{task.external.label ?? task.external.externalId}</span>
                        {task.external.url && <span>↗</span>}
                      </a>
                    )}
                    {due && (
                      <span
                        className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: due.bg,
                          color: due.color,
                        }}
                      >
                        {due.label}
                      </span>
                    )}
                    {task.repeat && task.repeat !== "none" && (
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: "var(--as-surface-subtle)",
                          color: "var(--as-ink-secondary)",
                        }}
                      >
                        <Repeat className="h-2.5 w-2.5" strokeWidth={1.8} />
                        <span>{formatRepeatLabel(task.repeat, locale)}</span>
                      </span>
                    )}
                    {task.subtasks.length > 0 && (
                      <span
                        className="tabular-nums rounded-md px-2 py-0.5 text-[11px]"
                        style={{
                          backgroundColor: "var(--as-surface-subtle)",
                          color: "var(--as-ink-secondary)",
                        }}
                      >
                        {subDone}/{task.subtasks.length}
                      </span>
                    )}
                    {task.tags.map((tg) => (
                      <button
                        key={tg}
                        type="button"
                        onClick={() => setTagFilter(tagFilter === tg ? "all" : tg)}
                        className="rounded-md px-2 py-0.5 text-[11px] transition hover:opacity-80"
                        style={{
                          backgroundColor: "var(--as-surface-subtle)",
                          color: "var(--as-ink-secondary)",
                        }}
                      >
                        #{tg}
                      </button>
                    ))}
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                      style={{ backgroundColor: p.bg, color: p.color }}
                    >
                      {p.label}
                    </span>
                    {linkedNote && (
                      <button
                        type="button"
                        onClick={() => onOpenNote(linkedNote.id)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px]"
                        style={{
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent)",
                        }}
                      >
                        <FileText className="h-3 w-3" />
                        <span className="max-w-24 truncate">{linkedNote.title}</span>
                      </button>
                    )}
                    {!task.completed && onStartFocus && (
                      <button
                        type="button"
                        data-testid={`task-focus-btn-${task.id}`}
                        title={isZh ? "专注此任务" : "Focus on task"}
                        onClick={() => onStartFocus(task)}
                        className={`rounded-lg p-1.5 transition ${
                          activeFocusTaskId === task.id
                            ? "opacity-100"
                            : "as-btn-ghost opacity-75 group-hover:opacity-100"
                        }`}
                        style={
                          activeFocusTaskId === task.id
                            ? {
                                backgroundColor: "var(--as-accent-soft)",
                                color: "var(--as-accent)",
                              }
                            : undefined
                        }
                      >
                        <Play className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    )}
                    <button
                      type="button"
                      title={t("scheduleToToday")}
                      onClick={() => store.scheduleTaskToEvent(task, today)}
                      className="as-btn-ghost rounded-lg p-1.5"
                    >
                      <CalendarPlus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* 三列看板视图 */
        <div
          className={`grid grid-cols-1 gap-4 ${
            hideCompleted ? "md:grid-cols-2" : "md:grid-cols-3"
          }`}
        >
          {columns
            .filter((col) => !(hideCompleted && col.status === "done"))
            .map((col) => {
              const items = filteredTasks.filter((item) => item.status === col.status);
              return (
                <div
                  key={col.status}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragTaskId) {
                      store.updateTask(dragTaskId, { status: col.status });
                      setDragTaskId(null);
                    }
                  }}
                  className="as-card flex min-h-[260px] flex-col rounded-2xl p-4"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: col.dot }}
                      />
                      <span className="text-sm font-semibold">{col.title}</span>
                    </div>
                    <span
                      className="tabular-nums rounded-full px-2 py-0.5 text-xs font-semibold"
                      style={{
                        backgroundColor: "var(--as-surface-subtle)",
                        color: "var(--as-ink-secondary)",
                      }}
                    >
                      {items.length}
                    </span>
                  </div>

                  <div className="flex-1 space-y-2.5">
                    {items.map((task) => {
                      const p = priorityMeta(task.priority);
                      const due = dueDateBadge(task.dueDate, task.completed);
                      const subDone = task.subtasks.filter((s) => s.completed).length;
                      return (
                        <div
                          key={task.id}
                          draggable
                          onDragStart={() => setDragTaskId(task.id)}
                          className="cursor-grab rounded-xl border p-3 transition hover:border-[var(--as-accent)]"
                          style={{
                            backgroundColor: "var(--as-surface-subtle)",
                            borderColor: "var(--as-border)",
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedTaskId(task.id)}
                              className="text-left text-sm font-medium hover:underline"
                            >
                              {task.title}
                            </button>
                            <span
                              className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                              style={{ backgroundColor: p.bg, color: p.color }}
                            >
                              {p.label}
                            </span>
                          </div>

                          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5">
                              {due && (
                                <span
                                  className="tabular-nums rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{ backgroundColor: due.bg, color: due.color }}
                                >
                                  {due.label}
                                </span>
                              )}
                              {task.repeat && task.repeat !== "none" && (
                                <span
                                  className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{
                                    backgroundColor: "var(--as-surface)",
                                    color: "var(--as-ink-secondary)",
                                  }}
                                >
                                  <Repeat className="h-2.5 w-2.5" />
                                  <span>{formatRepeatLabel(task.repeat, locale)}</span>
                                </span>
                              )}
                              {task.subtasks.length > 0 && (
                                <span
                                  className="tabular-nums"
                                  style={{ color: "var(--as-ink-muted)" }}
                                >
                                  {subDone}/{task.subtasks.length}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              {!task.completed && onStartFocus && (
                                <button
                                  type="button"
                                  title={isZh ? "专注此任务" : "Focus on task"}
                                  onClick={() => onStartFocus(task)}
                                  className="as-btn-ghost rounded-md p-1"
                                  style={
                                    activeFocusTaskId === task.id
                                      ? {
                                          backgroundColor: "var(--as-accent-soft)",
                                          color: "var(--as-accent)",
                                        }
                                      : undefined
                                  }
                                >
                                  <Play className="h-3 w-3" />
                                </button>
                              )}
                              {col.status !== "todo" && (
                                <button
                                  type="button"
                                  aria-label={isZh ? "移至上一列" : "Move left"}
                                  onClick={() => handleStepStatus(task, -1)}
                                  className="as-btn-ghost rounded-md p-1"
                                >
                                  <ArrowLeft className="h-3 w-3" />
                                </button>
                              )}
                              {col.status !== "done" && (
                                <button
                                  type="button"
                                  aria-label={isZh ? "移至下一列" : "Move right"}
                                  onClick={() => handleStepStatus(task, 1)}
                                  className="as-btn-ghost rounded-md p-1"
                                >
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              )}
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

      {/* 任务详情弹窗 */}
      {selectedTask && (
        <div
          onClick={() => setSelectedTaskId(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="as-card w-full max-w-lg rounded-2xl p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold">{t("taskDetail")}</h3>
              <button
                type="button"
                onClick={() => setSelectedTaskId(null)}
                className="rounded-lg p-1 hover:bg-[var(--as-surface-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <input
                value={selectedTask.title}
                onChange={(e) =>
                  store.updateTask(selectedTask.id, { title: e.target.value })
                }
                className="as-input w-full rounded-xl px-3 py-2 text-sm font-semibold"
              />

              <textarea
                rows={2}
                value={selectedTask.description ?? ""}
                onChange={(e) =>
                  store.updateTask(selectedTask.id, { description: e.target.value })
                }
                placeholder={t("taskDesc")}
                className="as-input w-full resize-none rounded-xl px-3 py-2 text-xs"
              />

              {/* 状态分段按钮 + 优先级分段按钮 */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div
                    className="text-[11px] font-medium"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    {isZh ? "状态" : "Status"}
                  </div>
                  <div
                    className="grid grid-cols-3 rounded-xl p-0.5"
                    style={{
                      backgroundColor: "var(--as-surface-subtle)",
                      border: "1px solid var(--as-border)",
                    }}
                  >
                    {(
                      [
                        { value: "todo", label: t("statusTodo"), dot: "var(--as-ochre)" },
                        {
                          value: "in_progress",
                          label: t("statusInProgress"),
                          dot: "var(--as-accent)",
                        },
                        { value: "done", label: t("statusDone"), dot: "var(--as-sage)" },
                      ] as { value: TaskStatus; label: string; dot: string }[]
                    ).map((st) => {
                      const active = selectedTask.status === st.value;
                      return (
                        <button
                          key={st.value}
                          type="button"
                          data-testid={`task-detail-status-${st.value}`}
                          onClick={() =>
                            store.updateTask(selectedTask.id, { status: st.value })
                          }
                          className="flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition"
                          style={
                            active
                              ? {
                                  backgroundColor: "var(--as-surface)",
                                  color: st.dot,
                                  boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
                                }
                              : { color: "var(--as-ink-secondary)" }
                          }
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              backgroundColor: st.dot,
                              opacity: active ? 1 : 0.45,
                            }}
                          />
                          <span>{st.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div
                    className="text-[11px] font-medium"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    {isZh ? "优先级" : "Priority"}
                  </div>
                  <div
                    className="grid grid-cols-3 rounded-xl p-0.5"
                    style={{
                      backgroundColor: "var(--as-surface-subtle)",
                      border: "1px solid var(--as-border)",
                    }}
                  >
                    {(["high", "medium", "low"] as Priority[]).map((p) => {
                      const meta = priorityMeta(p);
                      const active = selectedTask.priority === p;
                      return (
                        <button
                          key={p}
                          type="button"
                          data-testid={`task-detail-priority-${p}`}
                          onClick={() =>
                            store.updateTask(selectedTask.id, { priority: p })
                          }
                          className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition"
                          style={
                            active
                              ? {
                                  backgroundColor: "var(--as-surface)",
                                  color: meta.color,
                                  boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
                                }
                              : { color: "var(--as-ink-secondary)" }
                          }
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              backgroundColor: meta.dot,
                              opacity: active ? 1 : 0.45,
                            }}
                          />
                          <span>{meta.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 到期日 + 快捷日期标签（今天 / 明天 / 本周） */}
              <div className="space-y-1.5">
                <div
                  className="flex items-center gap-1 text-[11px] font-medium"
                  style={{ color: "var(--as-ink-muted)" }}
                >
                  <CalendarDays className="h-3 w-3" />
                  <span>{isZh ? "到期时间" : "Due Date"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    {duePresets.map((preset) => {
                      const active = selectedTask.dueDate === preset.value;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-testid={`task-detail-due-${preset.id}`}
                          onClick={() =>
                            store.updateTask(selectedTask.id, {
                              dueDate: preset.value,
                            })
                          }
                          className="rounded-full border px-2.5 py-1 text-xs font-medium transition"
                          style={
                            active
                              ? {
                                  backgroundColor: "var(--as-accent-soft)",
                                  borderColor: "var(--as-accent-border)",
                                  color: "var(--as-accent)",
                                }
                              : {
                                  backgroundColor: "transparent",
                                  borderColor: "var(--as-hairline)",
                                  color: "var(--as-ink-secondary)",
                                }
                          }
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="date"
                    value={selectedTask.dueDate ?? ""}
                    onChange={(e) =>
                      store.updateTask(selectedTask.id, {
                        dueDate: e.target.value || undefined,
                      })
                    }
                    className="as-input ml-auto rounded-xl px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              {/* 周期重复一键胶囊 */}
              <div className="space-y-1.5">
                <div
                  className="flex items-center gap-1 text-[11px] font-medium"
                  style={{ color: "var(--as-ink-muted)" }}
                >
                  <Repeat className="h-3 w-3" />
                  <span>{isZh ? "重复周期" : "Repeat"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {REPEAT_OPTIONS.map((rule) => {
                    const currentRule = selectedTask.repeat ?? "none";
                    const active = currentRule === rule;
                    return (
                      <button
                        key={rule}
                        type="button"
                        data-testid={`task-repeat-${rule}`}
                        onClick={() =>
                          store.updateTask(selectedTask.id, {
                            repeat: rule === "none" ? undefined : rule,
                          })
                        }
                        className="rounded-full border px-2.5 py-1 text-xs font-medium transition"
                        style={
                          active
                            ? {
                                backgroundColor: "var(--as-accent-soft)",
                                borderColor: "var(--as-accent-border)",
                                color: "var(--as-accent)",
                              }
                            : {
                                backgroundColor: "transparent",
                                borderColor: "var(--as-hairline)",
                                color: "var(--as-ink-secondary)",
                              }
                        }
                      >
                        {formatRepeatLabel(rule, locale)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 标签与关联笔记 */}
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={selectedTask.tags.join(", ")}
                  onChange={(e) =>
                    store.updateTask(selectedTask.id, {
                      tags: e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder={t("taskTags")}
                  className="as-input rounded-xl px-3 py-2 text-xs"
                />
                <SelectMenu
                  value={selectedTask.linkedNoteId ?? ""}
                  size="md"
                  align="right"
                  onChange={(val) =>
                    store.updateTask(selectedTask.id, {
                      linkedNoteId: val || undefined,
                    })
                  }
                  options={[
                    { value: "", label: t("noLinkedNote") },
                    ...workspace.notes.map((n) => ({
                      value: n.id,
                      label: `${n.icon} ${n.title}`,
                    })),
                  ]}
                />
              </div>

              {/* 子任务清单 */}
              <div
                className="rounded-xl border p-3"
                style={{ borderColor: "var(--as-border)" }}
              >
                <div className="mb-2 flex items-center justify-between font-semibold">
                  <span>{t("taskSubtasks")}</span>
                  <span className="tabular-nums" style={{ color: "var(--as-ink-muted)" }}>
                    {selectedTask.subtasks.filter((s) => s.completed).length}/
                    {selectedTask.subtasks.length}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {selectedTask.subtasks.map((st) => (
                    <div
                      key={st.id}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-[var(--as-surface-subtle)]"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          store.updateTask(selectedTask.id, {
                            subtasks: selectedTask.subtasks.map((s) =>
                              s.id === st.id ? { ...s, completed: !s.completed } : s
                            ),
                          })
                        }
                        className="flex flex-1 items-center gap-2 text-left"
                      >
                        {st.completed ? (
                          <CheckCircle2
                            className="h-3.5 w-3.5"
                            style={{ color: "var(--as-sage)" }}
                          />
                        ) : (
                          <Circle
                            className="h-3.5 w-3.5"
                            style={{ color: "var(--as-ink-muted)" }}
                          />
                        )}
                        <span className={st.completed ? "line-through opacity-55" : ""}>
                          {st.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          store.updateTask(selectedTask.id, {
                            subtasks: selectedTask.subtasks.filter((s) => s.id !== st.id),
                          })
                        }
                        style={{ color: "var(--as-warm)" }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex gap-1.5">
                  <input
                    value={newSubtaskTitle}
                    onChange={(e) => setNewSubtaskTitle(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAddSubtask()}
                    placeholder={t("addSubtaskPlaceholder")}
                    className="as-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleAddSubtask}
                    className="as-btn-primary rounded-lg px-3 py-1.5 text-xs font-medium"
                  >
                    {t("add")}
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  store.deleteTask(selectedTask.id);
                  setSelectedTaskId(null);
                }}
                className="flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: "var(--as-warm-soft)",
                  color: "var(--as-warm)",
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t("delete")}</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedTaskId(null)}
                className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium"
              >
                {t("save")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
