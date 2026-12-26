import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  Circle,
  Columns3,
  FileText,
  ListTodo,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { SelectMenu } from "@shared/components/SelectMenu";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { Priority, TaskItem, TaskStatus } from "@shared/types/workspace";
import { createId, getTodayISO } from "@shared/utils/date";

interface TasksViewProps {
  store: WorkspaceStore;
  onOpenNote: (noteId: string) => void;
}

const STATUS_FLOW: TaskStatus[] = ["todo", "in_progress", "done"];

export function TasksView({ store, onOpenNote }: TasksViewProps) {
  const { workspace, t } = store;
  const [viewMode, setViewMode] = useState<"list" | "kanban">("list");
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<"all" | Priority>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState<Priority>("medium");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    workspace.tasks.forEach((item) => item.tags.forEach((tg) => set.add(tg)));
    return Array.from(set);
  }, [workspace.tasks]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.tasks.filter((item) => {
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
  }, [workspace.tasks, search, priorityFilter, tagFilter]);

  const selectedTask = useMemo(
    () => workspace.tasks.find((item) => item.id === selectedTaskId) ?? null,
    [workspace.tasks, selectedTaskId]
  );

  const handleQuickCreate = () => {
    if (!newTitle.trim()) return;
    store.addTask({ title: newTitle.trim(), priority: newPriority });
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
      return { label: t("priorityHigh"), bg: "var(--as-warm-soft)", color: "var(--as-warm)" };
    if (p === "medium")
      return { label: t("priorityMedium"), bg: "var(--as-ochre-soft)", color: "var(--as-ochre)" };
    return {
      label: t("priorityLow"),
      bg: "var(--as-surface-subtle)",
      color: "var(--as-ink-muted)",
    };
  };

  const columns: { status: TaskStatus; title: string; dot: string }[] = [
    { status: "todo", title: t("statusTodo"), dot: "var(--as-ochre)" },
    { status: "in_progress", title: t("statusInProgress"), dot: "var(--as-accent)" },
    { status: "done", title: t("statusDone"), dot: "var(--as-sage)" },
  ];

  return (
    <div className="space-y-5">
      {/* 工具栏 */}
      <div className="as-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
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
              className="as-input w-48 rounded-xl py-1.5 pr-3 pl-8 text-xs"
            />
          </div>

          <SelectMenu<"all" | Priority>
            value={priorityFilter}
            onChange={setPriorityFilter}
            options={[
              { value: "all", label: t("all") },
              { value: "high", label: t("priorityHigh"), dotColor: "var(--as-warm)" },
              { value: "medium", label: t("priorityMedium"), dotColor: "var(--as-ochre)" },
              { value: "low", label: t("priorityLow"), dotColor: "var(--as-ink-muted)" },
            ]}
          />

          {allTags.length > 0 && (
            <SelectMenu
              value={tagFilter}
              onChange={setTagFilter}
              options={[
                { value: "all", label: `#${t("all")}` },
                ...allTags.map((tg) => ({ value: tg, label: `#${tg}` })),
              ]}
            />
          )}
        </div>

        <div className="flex flex-1 items-center justify-end gap-2">
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleQuickCreate()}
            placeholder={t("newTaskPlaceholder")}
            className="as-input min-w-44 flex-1 rounded-xl px-3 py-1.5 text-xs sm:max-w-72"
          />
          <SelectMenu<Priority>
            value={newPriority}
            onChange={setNewPriority}
            align="right"
            options={[
              { value: "high", label: t("priorityHigh"), dotColor: "var(--as-warm)" },
              { value: "medium", label: t("priorityMedium"), dotColor: "var(--as-ochre)" },
              { value: "low", label: t("priorityLow"), dotColor: "var(--as-ink-muted)" },
            ]}
          />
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

      {/* 清单视图 */}
      {viewMode === "list" ? (
        <div className="as-card divide-y rounded-2xl" style={{ borderColor: "var(--as-border)" }}>
          {filteredTasks.map((task) => {
            const p = priorityMeta(task.priority);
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
                  {task.dueDate === getTodayISO() && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: "var(--as-accent)",
                        color: "var(--as-accent-fg)",
                      }}
                    >
                      {t("today")}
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
                    <span
                      key={tg}
                      className="rounded-md px-2 py-0.5 text-[11px]"
                      style={{
                        backgroundColor: "var(--as-surface-subtle)",
                        color: "var(--as-ink-secondary)",
                      }}
                    >
                      #{tg}
                    </span>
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
                  <button
                    type="button"
                    title={t("scheduleToToday")}
                    onClick={() => store.scheduleTaskToEvent(task, getTodayISO())}
                    className="as-btn-ghost rounded-lg p-1.5"
                  >
                    <CalendarPlus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* 三列看板视图 */
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {columns.map((col) => {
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
                className="as-card flex min-h-[460px] flex-col rounded-2xl p-4"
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

                        <div className="mt-2.5 flex items-center justify-between text-[11px]">
                          <span style={{ color: "var(--as-ink-muted)" }}>
                            {task.subtasks.length > 0
                              ? `${subDone}/${task.subtasks.length}`
                              : task.dueDate ?? ""}
                          </span>
                          <div className="flex items-center gap-1">
                            {col.status !== "todo" && (
                              <button
                                type="button"
                                aria-label={
                                  store.locale === "zh-CN" ? "移至上一列" : "Move left"
                                }
                                onClick={() => handleStepStatus(task, -1)}
                                className="as-btn-ghost rounded-md p-1"
                              >
                                <ArrowLeft className="h-3 w-3" />
                              </button>
                            )}
                            {col.status !== "done" && (
                              <button
                                type="button"
                                aria-label={
                                  store.locale === "zh-CN" ? "移至下一列" : "Move right"
                                }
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

            <div className="space-y-3 text-xs">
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

              <div className="grid grid-cols-3 gap-2">
                <SelectMenu<TaskStatus>
                  value={selectedTask.status}
                  size="md"
                  onChange={(status) =>
                    store.updateTask(selectedTask.id, { status })
                  }
                  options={[
                    { value: "todo", label: t("statusTodo"), dotColor: "var(--as-ink-muted)" },
                    { value: "in_progress", label: t("statusInProgress"), dotColor: "var(--as-accent)" },
                    { value: "done", label: t("statusDone"), dotColor: "var(--as-sage)" },
                  ]}
                />
                <SelectMenu<Priority>
                  value={selectedTask.priority}
                  size="md"
                  onChange={(priority) =>
                    store.updateTask(selectedTask.id, { priority })
                  }
                  options={[
                    { value: "high", label: t("priorityHigh"), dotColor: "var(--as-warm)" },
                    { value: "medium", label: t("priorityMedium"), dotColor: "var(--as-ochre)" },
                    { value: "low", label: t("priorityLow"), dotColor: "var(--as-ink-muted)" },
                  ]}
                />
                <input
                  type="date"
                  value={selectedTask.dueDate ?? ""}
                  onChange={(e) =>
                    store.updateTask(selectedTask.id, { dueDate: e.target.value })
                  }
                  className="as-input rounded-xl px-2.5 py-2 text-xs"
                />
              </div>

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
