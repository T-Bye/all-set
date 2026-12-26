import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  CalendarPlus,
  Check,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Flame,
  Play,
  Plus,
  Repeat,
  Timer,
} from "lucide-react";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type {
  CalendarEvent,
  EventColor,
  NavTab,
  Priority,
  TaskItem,
} from "@shared/types/workspace";
import { computeStreak, getTodayISO } from "@shared/utils/date";
import { eventOccursOnDate, formatRepeatLabel } from "@shared/utils/recurrence";

interface TodayViewProps {
  store: WorkspaceStore;
  onNavigate: (tab: NavTab) => void;
  onOpenNote: (noteId: string) => void;
  onStartFocus?: (task: TaskItem) => void;
  activeFocusTaskId?: string;
  todayFocusMinutes?: number;
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
}

function formatHHMM(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatDuration(mins: number, isZh: boolean): string {
  if (mins < 60) return isZh ? `${mins} 分钟` : `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (m === 0) return isZh ? `${h} 小时` : `${h}h`;
  return isZh ? `${h} 小时 ${m} 分` : `${h}h ${m}m`;
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#+\s*/, "")
    .trim();
}

const EVENT_TONE: Record<EventColor, { bar: string; tint: string }> = {
  indigo: {
    bar: "var(--as-accent)",
    tint: "color-mix(in oklab, var(--as-accent) 10%, var(--as-surface))",
  },
  emerald: {
    bar: "var(--as-sage)",
    tint: "color-mix(in oklab, var(--as-sage) 11%, var(--as-surface))",
  },
  amber: {
    bar: "var(--as-ochre)",
    tint: "color-mix(in oklab, var(--as-ochre) 12%, var(--as-surface))",
  },
  rose: {
    bar: "var(--as-warm)",
    tint: "color-mix(in oklab, var(--as-warm) 11%, var(--as-surface))",
  },
};

type TimelineSegment =
  | { kind: "gap"; id: string; startMin: number; endMin: number }
  | { kind: "now"; id: string; minute: number }
  | { kind: "event"; id: string; event: CalendarEvent; isLive: boolean; isPast: boolean };

export function TodayView({
  store,
  onNavigate,
  onOpenNote,
  onStartFocus,
  activeFocusTaskId,
  todayFocusMinutes = 0,
}: TodayViewProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const today = getTodayISO();

  const [quickTitle, setQuickTitle] = useState("");
  const [quickPriority, setQuickPriority] = useState<Priority>("high");
  const [hideCompleted, setHideCompleted] = useState(false);
  const [noteInput, setNoteInput] = useState("");
  const [noteBlockType, setNoteBlockType] = useState<"todo" | "paragraph">("todo");
  const [scheduledToastId, setScheduledToastId] = useState<string | null>(null);
  const [nowMinutes, setNowMinutes] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const todayEvents = useMemo(
    () =>
      workspace.events
        .filter((ev) => eventOccursOnDate(ev, today))
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [workspace.events, today]
  );

  // Build smart zero-scroll timeline segments with collapsed free gaps & live "now" marker
  const timelineSegments = useMemo<TimelineSegment[]>(() => {
    const segs: TimelineSegment[] = [];
    if (todayEvents.length === 0) return segs;

    const DAY_START = 8 * 60;
    let cursor = DAY_START;
    let nowInserted = false;

    for (const ev of todayEvents) {
      const startMin = parseMinutes(ev.startTime);
      const endMin = Math.max(startMin + 30, parseMinutes(ev.endTime));

      // Collapse free gap >= 60 min before this event
      if (startMin - cursor >= 60) {
        if (!nowInserted && nowMinutes >= cursor && nowMinutes < startMin) {
          if (nowMinutes - cursor >= 60) {
            segs.push({
              kind: "gap",
              id: `gap-pre-${cursor}`,
              startMin: cursor,
              endMin: nowMinutes,
            });
          }
          segs.push({ kind: "now", id: "now-marker", minute: nowMinutes });
          nowInserted = true;
          if (startMin - nowMinutes >= 45) {
            segs.push({
              kind: "gap",
              id: `gap-post-${nowMinutes}`,
              startMin: nowMinutes,
              endMin: startMin,
            });
          }
        } else {
          segs.push({
            kind: "gap",
            id: `gap-${cursor}-${startMin}`,
            startMin: cursor,
            endMin: startMin,
          });
        }
      } else if (!nowInserted && nowMinutes < startMin) {
        segs.push({ kind: "now", id: "now-marker", minute: nowMinutes });
        nowInserted = true;
      }

      const isLive = nowMinutes >= startMin && nowMinutes < endMin;
      if (isLive) nowInserted = true;

      segs.push({
        kind: "event",
        id: ev.id,
        event: ev,
        isLive,
        isPast: nowMinutes >= endMin,
      });

      cursor = Math.max(cursor, endMin);
    }

    if (!nowInserted && nowMinutes <= 23 * 60) {
      if (nowMinutes - cursor >= 60) {
        segs.push({
          kind: "gap",
          id: `gap-tail-${cursor}`,
          startMin: cursor,
          endMin: nowMinutes,
        });
      }
      segs.push({ kind: "now", id: "now-marker", minute: nowMinutes });
    }

    return segs;
  }, [todayEvents, nowMinutes]);

  const priorityOrder: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
  const sortedTasks = [...workspace.tasks].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return priorityOrder[a.priority] - priorityOrder[b.priority];
  });
  const visibleTasks = hideCompleted
    ? sortedTasks.filter((item) => !item.completed)
    : sortedTasks;

  const completedTasks = workspace.tasks.filter((item) => item.completed).length;
  const totalTasks = workspace.tasks.length;
  const taskRatio = totalTasks > 0 ? completedTasks / totalTasks : 0;

  const doneHabits = workspace.habits.filter((h) => h.completedDates.includes(today)).length;
  const totalHabits = workspace.habits.length;

  const primaryNote = workspace.notes[0] ?? null;

  const nowDate = new Date();
  const dateHeading = isZh
    ? `${nowDate.getMonth() + 1} 月 ${nowDate.getDate()} 日`
    : nowDate.toLocaleDateString("en-US", { month: "long", day: "numeric" });
  const weekdayLabel = isZh
    ? ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][nowDate.getDay()]
    : nowDate.toLocaleDateString("en-US", { weekday: "long" });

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

  const priorityRingColor = (priority: Priority) => {
    if (priority === "high") return "var(--as-warm)";
    if (priority === "medium") return "var(--as-ochre)";
    return "var(--as-border-strong)";
  };

  const ringRadius = 7;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - taskRatio);

  return (
    <div className="space-y-6">
      {/* Editorial Date Hero */}
      <div className="flex flex-wrap items-end justify-between gap-4 px-0.5">
        <div className="flex items-center gap-2.5">
          <h1 className="text-[26px] font-semibold tracking-[-0.03em]">
            {dateHeading}
          </h1>
          <span
            className="rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold"
            style={{
              backgroundColor: "var(--as-accent)",
              color: "var(--as-accent-fg)",
            }}
          >
            {t("today")}
          </span>
          <span
            className="text-[14px] font-medium"
            style={{ color: "var(--as-ink-muted)" }}
          >
            {weekdayLabel}
          </span>
        </div>

        {/* Minimal inline summary with circular progress ring */}
        <div
          className="flex items-center gap-4 rounded-full border px-3.5 py-1.5 text-[12px]"
          style={{
            backgroundColor: "var(--as-surface)",
            borderColor: "var(--as-hairline)",
            color: "var(--as-ink-secondary)",
          }}
        >
          <button
            type="button"
            onClick={() => onNavigate("tasks")}
            className="flex items-center gap-2 transition hover:text-[var(--as-ink)]"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" className="-rotate-90">
              <circle
                cx="9"
                cy="9"
                r={ringRadius}
                fill="none"
                stroke="var(--as-border)"
                strokeWidth="2"
              />
              <circle
                cx="9"
                cy="9"
                r={ringRadius}
                fill="none"
                stroke="var(--as-accent)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="transition-all duration-300"
              />
            </svg>
            <span className="tabular-nums font-medium">
              {completedTasks}/{totalTasks} {t("navTasks")}
            </span>
          </button>

          <span
            className="h-3 w-px"
            style={{ backgroundColor: "var(--as-hairline)" }}
          />

          <button
            type="button"
            onClick={() => onNavigate("calendar")}
            className="tabular-nums transition hover:text-[var(--as-ink)]"
          >
            {todayEvents.length} {isZh ? "日程" : "Events"}
          </button>

          <span
            className="h-3 w-px"
            style={{ backgroundColor: "var(--as-hairline)" }}
          />

          <button
            type="button"
            onClick={() => onNavigate("habits")}
            className="tabular-nums transition hover:text-[var(--as-ink)]"
          >
            {doneHabits}/{totalHabits} {t("navHabits")}
          </button>

          {todayFocusMinutes > 0 && (
            <>
              <span
                className="h-3 w-px"
                style={{ backgroundColor: "var(--as-hairline)" }}
              />
              <span
                data-testid="today-focus-summary"
                className="tabular-nums inline-flex items-center gap-1 font-medium"
                style={{ color: "var(--as-accent)" }}
              >
                <Timer className="h-3 w-3" strokeWidth={1.8} />
                <span>
                  {isZh
                    ? `专注 ${todayFocusMinutes}m`
                    : `Focus ${todayFocusMinutes}m`}
                </span>
              </span>
            </>
          )}
        </div>
      </div>

      {/* 12-Col Calm Native Split Workspace */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        {/* Left (5 cols): Borderless Focus Task List */}
        <section className="as-sheet flex flex-col rounded-2xl p-5 md:col-span-6 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[13.5px] font-semibold tracking-[-0.01em]">
              {t("todayPriorityTasks")}
            </h3>
            <div className="flex items-center gap-2.5">
              {completedTasks > 0 && (
                <button
                  type="button"
                  data-testid="today-toggle-completed"
                  onClick={() => setHideCompleted((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition"
                  style={
                    hideCompleted
                      ? {
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent)",
                        }
                      : {
                          backgroundColor: "var(--as-surface-subtle)",
                          color: "var(--as-ink-muted)",
                        }
                  }
                >
                  {hideCompleted ? (
                    <>
                      <Eye className="h-3 w-3" />
                      <span>
                        {isZh
                          ? `显示已完成 (${completedTasks})`
                          : `Show done (${completedTasks})`}
                      </span>
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-3 w-3" />
                      <span>{isZh ? "隐藏已完成" : "Hide done"}</span>
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate("tasks")}
                className="flex items-center gap-0.5 text-[12px] font-medium transition hover:opacity-80"
                style={{ color: "var(--as-ink-muted)" }}
              >
                <span>{t("viewAll")}</span>
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.7} />
              </button>
            </div>
          </div>

          {/* Frameless Inline Task Composer */}
          <div
            className="mb-2 flex items-center gap-2 border-b pb-2.5"
            style={{ borderColor: "var(--as-hairline)" }}
          >
            <Plus
              className="h-4 w-4 shrink-0"
              strokeWidth={1.8}
              style={{ color: "var(--as-ink-muted)" }}
            />
            <input
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleQuickAddTask()}
              placeholder={t("newTaskPlaceholder")}
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--as-ink-muted)]"
            />
            <div
              className="inline-flex shrink-0 items-center rounded-lg p-0.5"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                border: "1px solid var(--as-hairline)",
              }}
              role="group"
              aria-label={isZh ? "优先级" : "Priority"}
            >
              {(
                [
                  { id: "high", color: "var(--as-warm)", label: t("priorityHigh") },
                  { id: "medium", color: "var(--as-ochre)", label: t("priorityMedium") },
                  { id: "low", color: "var(--as-ink-muted)", label: t("priorityLow") },
                ] as { id: Priority; color: string; label: string }[]
              ).map((opt) => {
                const active = quickPriority === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setQuickPriority(opt.id)}
                    className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--as-surface)",
                            color: opt.color,
                          }
                        : { color: "var(--as-ink-muted)" }
                    }
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{
                        backgroundColor: opt.color,
                        opacity: active ? 1 : 0.45,
                      }}
                    />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
            {quickTitle.trim() && (
              <button
                type="button"
                onClick={handleQuickAddTask}
                className="as-btn-primary rounded-lg px-2 py-0.5 text-[11px] font-medium"
              >
                {t("add")}
              </button>
            )}
          </div>

          {/* Hairline-divided borderless task rows */}
          <div className="flex-1 divide-y divide-[var(--as-hairline)]">
            {visibleTasks.length === 0 ? (
              <div
                className="flex flex-col items-center justify-center gap-2 py-10 text-center text-xs"
                style={{ color: "var(--as-ink-muted)" }}
              >
                <span>
                  {hideCompleted && completedTasks > 0
                    ? isZh
                      ? "今日待办已全部完成，松一口气吧"
                      : "All tasks done for today"
                    : isZh
                      ? "今天还没有待办，在上方写下一条吧"
                      : "No tasks yet"}
                </span>
                {hideCompleted && completedTasks > 0 && (
                  <button
                    type="button"
                    onClick={() => setHideCompleted(false)}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--as-surface-subtle)]"
                    style={{ color: "var(--as-accent)" }}
                  >
                    {isZh ? "查看已完成" : "Show completed"}
                  </button>
                )}
              </div>
            ) : (
              visibleTasks.slice(0, 8).map((task) => {
              const subDone = task.subtasks.filter((s) => s.completed).length;
              const linkedNote = task.linkedNoteId
                ? workspace.notes.find((n) => n.id === task.linkedNoteId)
                : null;
              const justScheduled = scheduledToastId === task.id;

              return (
                <div
                  key={task.id}
                  className="group -mx-2 flex items-start gap-3 rounded-xl px-2 py-2.5 transition hover:bg-[var(--as-nav-hover-bg)]"
                >
                  <button
                    type="button"
                    aria-label={task.title}
                    onClick={() =>
                      store.updateTask(task.id, { completed: !task.completed })
                    }
                    className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-[1.75px] transition"
                    style={
                      task.completed
                        ? {
                            backgroundColor: "var(--as-sage)",
                            borderColor: "var(--as-sage)",
                            color: "#fff",
                          }
                        : {
                            borderColor: priorityRingColor(task.priority),
                            backgroundColor: "transparent",
                          }
                    }
                  >
                    {task.completed && <Check className="h-3 w-3" strokeWidth={2.6} />}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`text-[13.5px] leading-snug ${
                          task.completed
                            ? "line-through opacity-45"
                            : "font-medium"
                        }`}
                      >
                        {task.title}
                      </span>

                      {!task.completed && (
                        <div className="flex shrink-0 items-center gap-1">
                          {onStartFocus && (
                            <button
                              type="button"
                              data-testid={`today-focus-btn-${task.id}`}
                              onClick={() => onStartFocus(task)}
                              title={isZh ? "专注此任务" : "Focus on task"}
                              className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition ${
                                activeFocusTaskId === task.id
                                  ? "opacity-100"
                                  : "opacity-0 group-hover:opacity-100"
                              }`}
                              style={{
                                backgroundColor:
                                  activeFocusTaskId === task.id
                                    ? "var(--as-accent-soft)"
                                    : "var(--as-nav-active-bg)",
                                color:
                                  activeFocusTaskId === task.id
                                    ? "var(--as-accent)"
                                    : "var(--as-ink-secondary)",
                              }}
                            >
                              <Play className="h-3 w-3" strokeWidth={2} />
                              <span>
                                {activeFocusTaskId === task.id
                                  ? isZh
                                    ? "专注中"
                                    : "Focusing"
                                  : isZh
                                    ? "专注"
                                    : "Focus"}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleScheduleTask(task)}
                            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition ${
                              justScheduled
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100"
                            }`}
                            style={{
                              backgroundColor: justScheduled
                                ? "var(--as-sage-soft)"
                                : "var(--as-nav-active-bg)",
                              color: justScheduled
                                ? "var(--as-sage)"
                                : "var(--as-ink-secondary)",
                            }}
                          >
                            <CalendarPlus className="h-3 w-3" strokeWidth={1.7} />
                            <span>
                              {justScheduled ? t("scheduledDone") : t("scheduleToToday")}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>

                    {(task.scheduledTime ||
                      task.subtasks.length > 0 ||
                      linkedNote ||
                      task.external ||
                      (task.repeat && task.repeat !== "none")) && (
                      <div
                        className="mt-1 flex flex-wrap items-center gap-2.5 text-[11.5px]"
                        style={{ color: "var(--as-ink-muted)" }}
                      >
                        {task.repeat && task.repeat !== "none" && (
                          <span
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[10.5px] font-medium"
                            style={{
                              backgroundColor: "var(--as-surface-subtle)",
                              color: "var(--as-ink-secondary)",
                            }}
                          >
                            <Repeat className="h-2.5 w-2.5" strokeWidth={1.8} />
                            <span>{formatRepeatLabel(task.repeat, locale)}</span>
                          </span>
                        )}
                        {task.external && (
                          <a
                            href={task.external.url || "#"}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => {
                              if (!task.external?.url) e.preventDefault();
                            }}
                            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 text-[10.5px] font-semibold transition hover:text-[var(--as-accent)]"
                            style={{
                              backgroundColor: "var(--as-surface-subtle)",
                              color: "var(--as-ink-secondary)",
                            }}
                          >
                            <span>{task.external.label ?? task.external.externalId}</span>
                            {task.external.url && <span>↗</span>}
                          </a>
                        )}
                        {task.scheduledTime && (
                          <span className="tabular-nums inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" strokeWidth={1.6} />
                            {task.scheduledTime}
                          </span>
                        )}
                        {task.subtasks.length > 0 && (
                          <span className="tabular-nums">
                            {subDone}/{task.subtasks.length}
                          </span>
                        )}
                        {linkedNote && (
                          <button
                            type="button"
                            onClick={() => onOpenNote(linkedNote.id)}
                            className="inline-flex items-center gap-1 transition hover:text-[var(--as-accent)]"
                          >
                            <FileText className="h-3 w-3" strokeWidth={1.6} />
                            <span className="max-w-36 truncate">{linkedNote.title}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            }))}
          </div>
        </section>

        {/* Center (4 cols): Smart Zero-Scroll Adaptive Day Timeline */}
        <section
          data-testid="today-smart-timeline"
          className="as-sheet flex flex-col rounded-2xl p-5 md:col-span-6 lg:col-span-4"
        >
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h3 className="text-[13.5px] font-semibold tracking-[-0.01em]">
                {t("todayTimeline")}
              </h3>
              <span
                className="tabular-nums text-[11px]"
                style={{ color: "var(--as-ink-muted)" }}
              >
                {formatHHMM(nowMinutes)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("calendar")}
              className="flex items-center gap-0.5 text-[12px] font-medium transition hover:opacity-80"
              style={{ color: "var(--as-ink-muted)" }}
            >
              <span>{t("goToCalendar")}</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
          </div>

          {todayEvents.length === 0 ? (
            <div
              className="flex flex-1 flex-col items-center justify-center rounded-xl py-12 text-center text-xs"
              style={{ color: "var(--as-ink-muted)" }}
            >
              <p>{t("noEventsToday")}</p>
              <button
                type="button"
                onClick={() => onNavigate("calendar")}
                className="as-btn-ghost mt-3 rounded-xl px-3.5 py-1.5 text-xs font-medium"
              >
                {t("goToCalendar")}
              </button>
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-2.5">
              {timelineSegments.map((seg) => {
                if (seg.kind === "gap") {
                  const dur = seg.endMin - seg.startMin;
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => onNavigate("calendar")}
                      className="group flex items-center gap-2.5 py-0.5 text-left transition"
                    >
                      <span
                        className="tabular-nums w-11 shrink-0 text-right text-[10.5px]"
                        style={{ color: "var(--as-ink-muted)" }}
                      >
                        {formatHHMM(seg.startMin)}
                      </span>
                      <div className="flex flex-1 items-center gap-2">
                        <div
                          className="h-px flex-1 border-t border-dashed transition-colors group-hover:border-[var(--as-accent)]"
                          style={{ borderColor: "var(--as-border-strong)" }}
                        />
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] transition group-hover:text-[var(--as-accent)]"
                          style={{
                            color: "var(--as-ink-muted)",
                            backgroundColor: "var(--as-surface-subtle)",
                          }}
                        >
                          {isZh
                            ? `空闲 ${formatDuration(dur, true)}`
                            : `${formatDuration(dur, false)} free`}
                        </span>
                        <div
                          className="h-px flex-1 border-t border-dashed transition-colors group-hover:border-[var(--as-accent)]"
                          style={{ borderColor: "var(--as-border-strong)" }}
                        />
                      </div>
                    </button>
                  );
                }

                if (seg.kind === "now") {
                  return (
                    <div
                      key={seg.id}
                      className="flex items-center gap-2.5 py-0.5"
                    >
                      <span
                        className="tabular-nums w-11 shrink-0 text-right text-[10.5px] font-semibold"
                        style={{ color: "var(--as-warm)" }}
                      >
                        {formatHHMM(seg.minute)}
                      </span>
                      <div className="flex flex-1 items-center">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: "var(--as-warm)" }}
                        />
                        <div
                          className="h-[1.5px] flex-1"
                          style={{ backgroundColor: "var(--as-warm)" }}
                        />
                      </div>
                    </div>
                  );
                }

                const ev = seg.event;
                const tone = EVENT_TONE[ev.color] ?? EVENT_TONE.indigo;
                const durMin = Math.max(
                  30,
                  parseMinutes(ev.endTime) - parseMinutes(ev.startTime)
                );
                const linkedNote = ev.linkedNoteIds
                  .map((nid) => workspace.notes.find((n) => n.id === nid))
                  .find(Boolean);

                return (
                  <div
                    key={seg.id}
                    className={`flex items-stretch gap-2.5 ${
                      seg.isPast ? "opacity-60" : ""
                    }`}
                  >
                    {/* Left time rail */}
                    <div className="tabular-nums flex w-11 shrink-0 flex-col justify-between py-1 text-right text-[10.5px]">
                      <span
                        className="font-semibold"
                        style={{
                          color: seg.isLive ? "var(--as-warm)" : "var(--as-ink-secondary)",
                        }}
                      >
                        {ev.startTime}
                      </span>
                      <span style={{ color: "var(--as-ink-muted)" }}>
                        {ev.endTime}
                      </span>
                    </div>

                    {/* Signature Woday 3px-accent-bar glass event card */}
                    <div
                      onClick={() => onNavigate("calendar")}
                      style={{
                        backgroundColor: tone.tint,
                        borderLeft: `3px solid ${tone.bar}`,
                        boxShadow: seg.isLive
                          ? `0 0 0 1px ${tone.bar}`
                          : undefined,
                      }}
                      className="group min-w-0 flex-1 cursor-pointer rounded-[11px] px-3 py-2.5 transition hover:brightness-[0.98]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {seg.isLive && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
                                style={{ backgroundColor: "var(--as-warm)" }}
                              />
                            )}
                            <span className="truncate text-[13px] font-semibold">
                              {ev.title}
                            </span>
                          </div>
                          <div
                            className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]"
                            style={{ color: "var(--as-ink-secondary)" }}
                          >
                            <span className="tabular-nums">
                              {formatDuration(durMin, isZh)}
                            </span>
                            {ev.repeat && ev.repeat !== "none" && (
                              <span className="inline-flex items-center gap-0.5 opacity-80">
                                <Repeat className="h-2.5 w-2.5" strokeWidth={1.8} />
                                <span>{formatRepeatLabel(ev.repeat, locale)}</span>
                              </span>
                            )}
                            {seg.isLive && (
                              <span
                                className="rounded-full px-1.5 py-0.2 font-semibold"
                                style={{
                                  backgroundColor: "var(--as-warm-soft)",
                                  color: "var(--as-warm)",
                                }}
                              >
                                {isZh ? "进行中" : "Now"}
                              </span>
                            )}
                            {linkedNote && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenNote(linkedNote.id);
                                }}
                                className="inline-flex items-center gap-1 transition hover:underline"
                                style={{ color: "var(--as-accent)" }}
                              >
                                <FileText className="h-2.5 w-2.5" />
                                <span className="max-w-32 truncate">
                                  {linkedNote.title}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>

                        {ev.meetingUrl && (
                          <a
                            href={ev.meetingUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-0.5 text-[11px] font-medium transition hover:opacity-80"
                            style={{
                              backgroundColor: "var(--as-surface)",
                              color: tone.bar,
                            }}
                          >
                            <ExternalLink className="h-2.5 w-2.5" />
                            <span>{t("joinMeeting")}</span>
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right (3 cols): Quiet Habits + Clean Scratchpad */}
        <div className="grid grid-cols-1 gap-5 md:col-span-12 md:grid-cols-2 lg:col-span-3 lg:flex lg:flex-col">
          {/* Habits */}
          <section className="as-sheet rounded-2xl p-5">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold tracking-[-0.01em]">
                {t("todayHabits")}
              </h3>
              <button
                type="button"
                onClick={() => onNavigate("habits")}
                className="text-[12px] font-medium transition hover:opacity-80"
                style={{ color: "var(--as-ink-muted)" }}
              >
                {t("viewAll")}
              </button>
            </div>
            <div className="divide-y divide-[var(--as-hairline)]">
              {workspace.habits.map((h) => {
                const checked = h.completedDates.includes(today);
                const { current } = computeStreak(h.completedDates, today);
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => store.toggleHabitDate(h.id, today)}
                    className="-mx-2 flex w-[calc(100%+16px)] items-center justify-between gap-2 rounded-xl px-2 py-2.5 text-left transition hover:bg-[var(--as-nav-hover-bg)]"
                  >
                    <div className="min-w-0">
                      <div
                        className={`truncate text-[13px] font-medium ${
                          checked ? "opacity-55" : ""
                        }`}
                      >
                        {h.name}
                      </div>
                      <div
                        className="mt-0.5 flex items-center gap-1 text-[11px] tabular-nums"
                        style={{ color: "var(--as-ink-muted)" }}
                      >
                        <Flame
                          className="h-3 w-3"
                          strokeWidth={1.7}
                          style={{ color: current > 0 ? "var(--as-warm)" : undefined }}
                        />
                        <span>
                          {current} {t("streakDays")}
                        </span>
                      </div>
                    </div>
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition"
                      style={
                        checked
                          ? {
                              backgroundColor: "var(--as-sage)",
                              borderColor: "var(--as-sage)",
                              color: "#fff",
                            }
                          : {
                              borderColor: "var(--as-border-strong)",
                              color: "transparent",
                            }
                      }
                    >
                      <Check className="h-3 w-3" strokeWidth={2.5} />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Clean Scratchpad */}
          <section className="as-sheet flex flex-1 flex-col rounded-2xl p-5">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold tracking-[-0.01em]">
                {t("todayQuickNote")}
              </h3>
              {primaryNote && (
                <button
                  type="button"
                  onClick={() => onOpenNote(primaryNote.id)}
                  className="flex items-center gap-0.5 text-[12px] font-medium transition hover:opacity-80"
                  style={{ color: "var(--as-ink-muted)" }}
                >
                  <span>{t("openNote")}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.7} />
                </button>
              )}
            </div>

            {primaryNote && (
              <>
                <div
                  className="mb-3 flex items-center gap-1.5 border-b pb-2"
                  style={{ borderColor: "var(--as-hairline)" }}
                >
                  <input
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAppendQuickNote()}
                    placeholder={t("quickNotePlaceholder")}
                    className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-[var(--as-ink-muted)]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setNoteBlockType((prev) =>
                        prev === "todo" ? "paragraph" : "todo"
                      )
                    }
                    className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition"
                    style={{
                      backgroundColor: "var(--as-nav-active-bg)",
                      color: "var(--as-ink-secondary)",
                    }}
                  >
                    {noteBlockType === "todo" ? t("appendTodo") : t("appendPara")}
                  </button>
                </div>

                <div className="space-y-1.5 text-[12.5px] leading-relaxed">
                  {primaryNote.blocks.slice(-5).map((b) => {
                    const clean = stripInlineMarkdown(b.content || "");
                    if (!clean) return null;
                    return (
                      <div
                        key={b.id}
                        className="flex items-start gap-2 py-0.5"
                        style={{ color: "var(--as-ink-secondary)" }}
                      >
                        <span className="mt-1 flex h-4 w-4 shrink-0 items-center justify-center">
                          {b.blockType === "todo" ? (
                            <span
                              className="flex h-3.5 w-3.5 items-center justify-center rounded-[4px] border"
                              style={
                                b.checked
                                  ? {
                                      backgroundColor: "var(--as-accent)",
                                      borderColor: "var(--as-accent)",
                                      color: "var(--as-accent-fg)",
                                    }
                                  : { borderColor: "var(--as-border-strong)" }
                              }
                            >
                              {b.checked && <Check className="h-2.5 w-2.5" strokeWidth={2.5} />}
                            </span>
                          ) : (
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: "var(--as-ink-muted)" }}
                            />
                          )}
                        </span>
                        <span
                          className={`line-clamp-2 ${
                            b.blockType === "todo" && b.checked
                              ? "line-through opacity-50"
                              : ""
                          }`}
                        >
                          {clean}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
