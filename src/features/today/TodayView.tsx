import { useState } from "react";
import {
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  Flame,
  Plus,
  Sparkles,
} from "lucide-react";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { EventColor, NavTab, Priority, TaskItem } from "@shared/types/workspace";
import { computeStreak, getTodayISO } from "@shared/utils/date";

interface TodayViewProps {
  store: WorkspaceStore;
  onNavigate: (tab: NavTab) => void;
  onOpenNote: (noteId: string) => void;
}

const EVENT_ACCENT: Record<EventColor, { bg: string; border: string; dot: string }> = {
  indigo: {
    bg: "var(--as-accent-soft)",
    border: "var(--as-accent-border)",
    dot: "var(--as-accent)",
  },
  emerald: {
    bg: "var(--as-sage-soft)",
    border: "rgba(46, 125, 91, 0.3)",
    dot: "var(--as-sage)",
  },
  amber: {
    bg: "var(--as-ochre-soft)",
    border: "rgba(181, 122, 28, 0.3)",
    dot: "var(--as-ochre)",
  },
  rose: {
    bg: "var(--as-warm-soft)",
    border: "var(--as-warm-border)",
    dot: "var(--as-warm)",
  },
};

export function TodayView({ store, onNavigate, onOpenNote }: TodayViewProps) {
  const { workspace, t } = store;
  const today = getTodayISO();

  const [quickTitle, setQuickTitle] = useState("");
  const [quickPriority, setQuickPriority] = useState<Priority>("high");
  const [noteInput, setNoteInput] = useState("");
  const [noteBlockType, setNoteBlockType] = useState<"todo" | "paragraph">("todo");
  const [scheduledToastId, setScheduledToastId] = useState<string | null>(null);

  const todayEvents = workspace.events
    .filter((ev) => ev.date === today)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  const priorityOrder: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
  const sortedTasks = [...workspace.tasks].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return priorityOrder[a.priority] - priorityOrder[b.priority];
  });

  const completedTasks = workspace.tasks.filter((item) => item.completed).length;
  const totalTasks = workspace.tasks.length;
  const taskRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const doneHabits = workspace.habits.filter((h) => h.completedDates.includes(today)).length;
  const totalHabits = workspace.habits.length;
  const habitRate = totalHabits > 0 ? Math.round((doneHabits / totalHabits) * 100) : 0;

  const primaryNote = workspace.notes[0] ?? null;

  const handleQuickAddTask = () => {
    if (!quickTitle.trim()) return;
    store.addTask({
      title: quickTitle.trim(),
      priority: quickPriority,
      dueDate: today,
    });
    setQuickTitle("");
  };

  const handleScheduleTask = (task: TaskItem) => {
    const busyHours = new Set(todayEvents.map((e) => Number(e.startTime.slice(0, 2))));
    let hour = 15;
    for (let h = 9; h <= 20; h++) {
      if (!busyHours.has(h)) {
        hour = h;
        break;
      }
    }
    const start = `${String(hour).padStart(2, "0")}:00`;
    const end = `${String(Math.min(hour + 1, 22)).padStart(2, "0")}:00`;
    store.scheduleTaskToEvent(task, today, start, end);
    setScheduledToastId(task.id);
    window.setTimeout(() => {
      setScheduledToastId((cur) => (cur === task.id ? null : cur));
    }, 1500);
  };

  const handleAppendQuickNote = () => {
    if (!primaryNote || !noteInput.trim()) return;
    store.appendNoteBlock(primaryNote.id, noteBlockType, noteInput.trim());
    setNoteInput("");
  };

  const priorityBadge = (priority: Priority) => {
    if (priority === "high") {
      return {
        label: t("priorityHigh"),
        bg: "var(--as-warm-soft)",
        color: "var(--as-warm)",
      };
    }
    if (priority === "medium") {
      return {
        label: t("priorityMedium"),
        bg: "var(--as-ochre-soft)",
        color: "var(--as-ochre)",
      };
    }
    return {
      label: t("priorityLow"),
      bg: "var(--as-surface-subtle)",
      color: "var(--as-ink-muted)",
    };
  };

  return (
    <div className="space-y-5">
      {/* 顶部三指标统计条 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="as-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: "var(--as-ink-muted)" }}>{t("todayStatTasks")}</span>
            <span
              className="tabular-nums font-semibold"
              style={{ color: "var(--as-accent)" }}
            >
              {taskRate}%
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-2xl font-bold">{completedTasks}</span>
            <span className="text-xs" style={{ color: "var(--as-ink-muted)" }}>
              / {totalTasks}
            </span>
          </div>
          <div
            className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: "var(--as-surface-subtle)" }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${taskRate}%`, backgroundColor: "var(--as-accent)" }}
            />
          </div>
        </div>

        <div className="as-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: "var(--as-ink-muted)" }}>{t("todayStatEvents")}</span>
            <CalendarClock className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-2xl font-bold">{todayEvents.length}</span>
            <span
              className="truncate text-xs"
              style={{ color: "var(--as-ink-muted)" }}
            >
              {todayEvents[0]
                ? `${todayEvents[0].startTime} ${todayEvents[0].title}`
                : t("goToCalendar")}
            </span>
          </div>
        </div>

        <div className="as-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: "var(--as-ink-muted)" }}>{t("todayStatHabits")}</span>
            <span
              className="tabular-nums font-semibold"
              style={{ color: "var(--as-warm)" }}
            >
              {habitRate}%
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-2xl font-bold">{doneHabits}</span>
            <span className="text-xs" style={{ color: "var(--as-ink-muted)" }}>
              / {totalHabits}
            </span>
          </div>
          <div
            className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: "var(--as-surface-subtle)" }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${habitRate}%`, backgroundColor: "var(--as-warm)" }}
            />
          </div>
        </div>
      </div>

      {/* 12 栅格三栏主工作台 */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* 左栏 5 格：今日优先任务 */}
        <section className="as-card flex flex-col rounded-2xl p-5 lg:col-span-5">
          <div className="mb-3.5 flex items-center justify-between">
            <h3 className="text-sm font-semibold">{t("todayPriorityTasks")}</h3>
            <button
              type="button"
              onClick={() => onNavigate("tasks")}
              className="flex items-center gap-1 text-xs font-medium hover:underline"
              style={{ color: "var(--as-accent)" }}
            >
              <span>{t("viewAll")}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="mb-3.5 flex items-center gap-1.5">
            <input
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleQuickAddTask()}
              placeholder={t("newTaskPlaceholder")}
              className="as-input min-w-0 flex-1 rounded-xl px-3 py-1.5 text-xs"
            />
            <select
              value={quickPriority}
              onChange={(e) => setQuickPriority(e.target.value as Priority)}
              className="as-input rounded-xl px-2 py-1.5 text-xs"
            >
              <option value="high">{t("priorityHigh")}</option>
              <option value="medium">{t("priorityMedium")}</option>
              <option value="low">{t("priorityLow")}</option>
            </select>
            <button
              type="button"
              onClick={handleQuickAddTask}
              className="as-btn-primary rounded-xl p-2"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-2">
            {sortedTasks.slice(0, 7).map((task) => {
              const p = priorityBadge(task.priority);
              const subDone = task.subtasks.filter((s) => s.completed).length;
              const linkedNote = task.linkedNoteId
                ? workspace.notes.find((n) => n.id === task.linkedNoteId)
                : null;
              return (
                <div
                  key={task.id}
                  className="rounded-xl border p-3 transition hover:border-[var(--as-border-strong)]"
                  style={{
                    borderColor: "var(--as-border)",
                    backgroundColor: task.completed
                      ? "var(--as-surface-subtle)"
                      : "var(--as-surface)",
                  }}
                >
                  <div className="flex items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        store.updateTask(task.id, { completed: !task.completed })
                      }
                      className="mt-0.5 shrink-0"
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
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`text-sm font-medium ${
                            task.completed ? "line-through opacity-55" : ""
                          }`}
                        >
                          {task.title}
                        </span>
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                          style={{ backgroundColor: p.bg, color: p.color }}
                        >
                          {p.label}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                        {task.scheduledTime && (
                          <span
                            className="tabular-nums inline-flex items-center gap-1"
                            style={{ color: "var(--as-ink-muted)" }}
                          >
                            <Clock className="h-3 w-3" />
                            {task.scheduledTime}
                          </span>
                        )}
                        {task.subtasks.length > 0 && (
                          <span
                            className="tabular-nums rounded px-1.5 py-0.5"
                            style={{
                              backgroundColor: "var(--as-surface-subtle)",
                              color: "var(--as-ink-secondary)",
                            }}
                          >
                            {subDone}/{task.subtasks.length}
                          </span>
                        )}
                        {linkedNote && (
                          <button
                            type="button"
                            onClick={() => onOpenNote(linkedNote.id)}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:underline"
                            style={{
                              backgroundColor: "var(--as-accent-soft)",
                              color: "var(--as-accent)",
                            }}
                          >
                            <FileText className="h-3 w-3" />
                            <span className="max-w-28 truncate">{linkedNote.title}</span>
                          </button>
                        )}
                        {!task.completed && (
                          <button
                            type="button"
                            onClick={() => handleScheduleTask(task)}
                            className="ml-auto rounded-md px-2 py-0.5 font-medium transition hover:opacity-85"
                            style={{
                              backgroundColor:
                                scheduledToastId === task.id
                                  ? "var(--as-sage-soft)"
                                  : "var(--as-surface-subtle)",
                              color:
                                scheduledToastId === task.id
                                  ? "var(--as-sage)"
                                  : "var(--as-ink-secondary)",
                            }}
                          >
                            {scheduledToastId === task.id
                              ? t("scheduledDone")
                              : t("scheduleToToday")}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 中栏 4 格：今日时间轴 */}
        <section className="as-card flex flex-col rounded-2xl p-5 lg:col-span-4">
          <div className="mb-3.5 flex items-center justify-between">
            <h3 className="text-sm font-semibold">{t("todayTimeline")}</h3>
            <button
              type="button"
              onClick={() => onNavigate("calendar")}
              className="flex items-center gap-1 text-xs font-medium hover:underline"
              style={{ color: "var(--as-accent)" }}
            >
              <span>{t("goToCalendar")}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          {todayEvents.length === 0 ? (
            <div
              className="as-subtle flex flex-1 flex-col items-center justify-center rounded-xl p-6 text-center text-xs"
              style={{ color: "var(--as-ink-muted)" }}
            >
              <p>{t("noEventsToday")}</p>
              <button
                type="button"
                onClick={() => onNavigate("calendar")}
                className="as-btn-primary mt-3 rounded-xl px-3.5 py-1.5 text-xs font-medium"
              >
                {t("goToCalendar")}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {todayEvents.map((ev) => {
                const st = EVENT_ACCENT[ev.color] ?? EVENT_ACCENT.indigo;
                const linkedNotes = ev.linkedNoteIds
                  .map((nid) => workspace.notes.find((n) => n.id === nid))
                  .filter(Boolean);
                return (
                  <div
                    key={ev.id}
                    className="rounded-xl border p-3.5"
                    style={{ backgroundColor: st.bg, borderColor: st.border }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-medium">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: st.dot }}
                        />
                        <span className="tabular-nums">
                          {ev.startTime} – {ev.endTime}
                        </span>
                      </div>
                      {ev.meetingUrl && (
                        <a
                          href={ev.meetingUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: "var(--as-surface)",
                            color: "var(--as-accent)",
                          }}
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>{t("joinMeeting")}</span>
                        </a>
                      )}
                    </div>
                    <div className="mt-1.5 text-sm font-semibold">{ev.title}</div>
                    {(ev.linkedTaskIds.length > 0 || linkedNotes.length > 0) && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {ev.linkedTaskIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onNavigate("tasks")}
                            className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor: "var(--as-surface)",
                              color: "var(--as-ink-secondary)",
                            }}
                          >
                            {store.locale === "zh-CN"
                              ? `${ev.linkedTaskIds.length} 项任务`
                              : `${ev.linkedTaskIds.length} ${ev.linkedTaskIds.length === 1 ? "task" : "tasks"}`}
                          </button>
                        )}
                        {linkedNotes.map(
                          (note) =>
                            note && (
                              <button
                                key={note.id}
                                type="button"
                                onClick={() => onOpenNote(note.id)}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
                                style={{
                                  backgroundColor: "var(--as-surface)",
                                  color: "var(--as-accent)",
                                }}
                              >
                                <FileText className="h-3 w-3" />
                                <span className="max-w-28 truncate">{note.title}</span>
                              </button>
                            )
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 右栏 3 格：习惯快捷打卡 + 今日速记 */}
        <div className="flex flex-col gap-5 lg:col-span-3">
          <section className="as-card rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t("todayHabits")}</h3>
              <button
                type="button"
                onClick={() => onNavigate("habits")}
                className="text-xs font-medium hover:underline"
                style={{ color: "var(--as-accent)" }}
              >
                {t("viewAll")}
              </button>
            </div>
            <div className="space-y-2">
              {workspace.habits.map((h) => {
                const checked = h.completedDates.includes(today);
                const { current } = computeStreak(h.completedDates, today);
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => store.toggleHabitDate(h.id, today)}
                    style={
                      checked
                        ? {
                            backgroundColor: "var(--as-sage-soft)",
                            borderColor: "rgba(46, 125, 91, 0.32)",
                          }
                        : { borderColor: "var(--as-border)" }
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition hover:border-[var(--as-border-strong)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold">{h.name}</div>
                      <div
                        className="mt-0.5 flex items-center gap-1 text-[11px] tabular-nums"
                        style={{ color: "var(--as-warm)" }}
                      >
                        <Flame className="h-3 w-3" />
                        <span>
                          {current} {t("streakDays")}
                        </span>
                      </div>
                    </div>
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                      style={
                        checked
                          ? { backgroundColor: "var(--as-sage)", color: "#fff" }
                          : {
                              backgroundColor: "var(--as-surface-subtle)",
                              color: "var(--as-ink-muted)",
                            }
                      }
                    >
                      <Check className="h-3.5 w-3.5" />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="as-card flex flex-1 flex-col rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" style={{ color: "var(--as-accent)" }} />
                <h3 className="text-sm font-semibold">{t("todayQuickNote")}</h3>
              </div>
              {primaryNote && (
                <button
                  type="button"
                  onClick={() => onOpenNote(primaryNote.id)}
                  className="text-xs font-medium hover:underline"
                  style={{ color: "var(--as-accent)" }}
                >
                  {t("openNote")}
                </button>
              )}
            </div>

            {primaryNote && (
              <>
                <div className="mb-2 flex gap-1">
                  {(["todo", "paragraph"] as const).map((bt) => (
                    <button
                      key={bt}
                      type="button"
                      onClick={() => setNoteBlockType(bt)}
                      style={
                        noteBlockType === bt
                          ? {
                              backgroundColor: "var(--as-accent-soft)",
                              color: "var(--as-accent)",
                            }
                          : { color: "var(--as-ink-muted)" }
                      }
                      className="rounded-lg px-2 py-0.5 text-[11px] font-medium"
                    >
                      {bt === "todo" ? t("appendTodo") : t("appendPara")}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAppendQuickNote()}
                    placeholder={t("quickNotePlaceholder")}
                    className="as-input min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleAppendQuickNote}
                    className="as-btn-primary rounded-xl p-1.5"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-3 space-y-1.5 text-xs">
                  {primaryNote.blocks.slice(-4).map((b) => (
                    <div
                      key={b.id}
                      className="truncate rounded-lg px-2 py-1"
                      style={{
                        backgroundColor: "var(--as-surface-subtle)",
                        color: "var(--as-ink-secondary)",
                      }}
                    >
                      {b.blockType === "todo" ? (b.checked ? "☑ " : "☐ ") : "• "}
                      {b.content || "..."}
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
