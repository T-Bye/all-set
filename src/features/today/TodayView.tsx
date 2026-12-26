import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  CalendarPlus,
  Check,
  Clock,
  ExternalLink,
  FileText,
  Flame,
  Plus,
} from "lucide-react";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { EventColor, NavTab, Priority, TaskItem } from "@shared/types/workspace";
import { computeStreak, getTodayISO } from "@shared/utils/date";

interface TodayViewProps {
  store: WorkspaceStore;
  onNavigate: (tab: NavTab) => void;
  onOpenNote: (noteId: string) => void;
}

const START_HOUR = 8;
const END_HOUR = 21;
const HOUR_HEIGHT = 44;
const HOURS = Array.from(
  { length: END_HOUR - START_HOUR + 1 },
  (_, i) => START_HOUR + i
);

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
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

export function TodayView({ store, onNavigate, onOpenNote }: TodayViewProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const today = getTodayISO();

  const [quickTitle, setQuickTitle] = useState("");
  const [quickPriority, setQuickPriority] = useState<Priority>("high");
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

  const nowTopPx = ((nowMinutes - START_HOUR * 60) / 60) * HOUR_HEIGHT;
  const showNowLine =
    nowMinutes >= START_HOUR * 60 && nowMinutes <= (END_HOUR + 1) * 60;

  const ringRadius = 7;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - taskRatio);

  return (
    <div className="mx-auto max-w-[1360px] space-y-6">
      {/* Editorial Date Hero — replaces noisy KPI dashboard cards */}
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
        </div>
      </div>

      {/* 12-Col Calm Native Split Workspace */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        {/* Left (5 cols): Borderless Focus Task List */}
        <section className="as-sheet flex flex-col rounded-2xl p-5 md:col-span-6 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[13.5px] font-semibold tracking-[-0.01em]">
              {t("todayPriorityTasks")}
            </h3>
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
            <div className="flex items-center gap-1" title={isZh ? "优先级" : "Priority"}>
              {(
                [
                  { id: "high", color: "var(--as-warm)", label: t("priorityHigh") },
                  { id: "medium", color: "var(--as-ochre)", label: t("priorityMedium") },
                  { id: "low", color: "var(--as-ink-muted)", label: t("priorityLow") },
                ] as { id: Priority; color: string; label: string }[]
              ).map((dot) => {
                const active = quickPriority === dot.id;
                return (
                  <button
                    key={dot.id}
                    type="button"
                    onClick={() => setQuickPriority(dot.id)}
                    title={dot.label}
                    className="flex h-5 w-5 items-center justify-center rounded-full transition"
                    style={{
                      backgroundColor: active
                        ? "var(--as-nav-active-bg)"
                        : "transparent",
                    }}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        backgroundColor: dot.color,
                        opacity: active ? 1 : 0.35,
                      }}
                    />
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
            {sortedTasks.slice(0, 8).map((task) => {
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
                      )}
                    </div>

                    {(task.scheduledTime || task.subtasks.length > 0 || linkedNote) && (
                      <div
                        className="mt-1 flex flex-wrap items-center gap-2.5 text-[11.5px]"
                        style={{ color: "var(--as-ink-muted)" }}
                      >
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
            })}
          </div>
        </section>

        {/* Center (4 cols): Proportional Visual Day Timeline */}
        <section className="as-sheet flex flex-col rounded-2xl p-5 md:col-span-6 lg:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[13.5px] font-semibold tracking-[-0.01em]">
              {t("todayTimeline")}
            </h3>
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

          <div className="relative max-h-[540px] flex-1 overflow-y-auto pt-2.5 pr-1 pb-2">
            <div
              className="relative"
              style={{ height: `${HOURS.length * HOUR_HEIGHT}px` }}
            >
              {/* Subtle hourly hairlines */}
              {HOURS.map((h, idx) => (
                <div
                  key={h}
                  onClick={() => onNavigate("calendar")}
                  className="absolute inset-x-0 flex cursor-pointer items-start"
                  style={{ top: `${idx * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px` }}
                >
                  <span
                    className="tabular-nums -mt-1.5 w-11 shrink-0 pr-2.5 text-right text-[10.5px] font-medium"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    {String(h).padStart(2, "0")}:00
                  </span>
                  <div
                    className="h-full flex-1 border-t transition-colors hover:bg-[var(--as-nav-hover-bg)]"
                    style={{ borderColor: "var(--as-hairline)" }}
                  />
                </div>
              ))}

              {/* Live current-time indicator (line sits behind event text, dot sits cleanly on the rail) */}
              {showNowLine && (
                <>
                  <span
                    className="pointer-events-none absolute left-9 z-20 h-2 w-2 -translate-x-1 -translate-y-1 rounded-full"
                    style={{ top: `${nowTopPx}px`, backgroundColor: "var(--as-warm)" }}
                  />
                  <div
                    className="pointer-events-none absolute right-0 left-10 z-[5] h-[1.5px] opacity-75"
                    style={{ top: `${nowTopPx}px`, backgroundColor: "var(--as-warm)" }}
                  />
                </>
              )}

              {/* Woday-style translucent glass event blocks with 3px accent bar */}
              {todayEvents.map((ev) => {
                const startMin = parseMinutes(ev.startTime);
                const endMin = Math.max(startMin + 30, parseMinutes(ev.endTime));
                const topPx = ((startMin - START_HOUR * 60) / 60) * HOUR_HEIGHT;
                const heightPx = Math.max(
                  42,
                  ((endMin - startMin) / 60) * HOUR_HEIGHT - 3
                );
                if (topPx < -20 || topPx > HOURS.length * HOUR_HEIGHT) return null;
                const tone = EVENT_TONE[ev.color] ?? EVENT_TONE.indigo;
                const linkedNote = ev.linkedNoteIds
                  .map((nid) => workspace.notes.find((n) => n.id === nid))
                  .find(Boolean);

                return (
                  <div
                    key={ev.id}
                    onClick={() => onNavigate("calendar")}
                    style={{
                      top: `${Math.max(0, topPx) + 1}px`,
                      height: `${heightPx}px`,
                      backgroundColor: tone.tint,
                      borderLeft: `3px solid ${tone.bar}`,
                    }}
                    className="group absolute right-0.5 left-12 z-10 flex cursor-pointer flex-col justify-between overflow-hidden rounded-[9px] px-2.5 py-1.5 transition hover:brightness-[0.98]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] font-semibold leading-tight">
                          {ev.title}
                        </span>
                        {ev.meetingUrl && (
                          <a
                            href={ev.meetingUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] font-medium transition hover:opacity-80"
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
                      <div
                        className="tabular-nums mt-0.5 text-[11px]"
                        style={{ color: "var(--as-ink-secondary)" }}
                      >
                        {ev.startTime} – {ev.endTime}
                      </div>
                    </div>

                    {heightPx >= 56 && linkedNote && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenNote(linkedNote.id);
                        }}
                        className="inline-flex w-fit items-center gap-1 text-[11px] transition hover:underline"
                        style={{ color: "var(--as-ink-secondary)" }}
                      >
                        <FileText className="h-2.5 w-2.5" />
                        <span className="max-w-36 truncate">{linkedNote.title}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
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
                        {b.blockType === "todo" ? (
                          <span
                            className="mt-1 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border"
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
                            className="mt-2 h-1 w-1 shrink-0 rounded-full"
                            style={{ backgroundColor: "var(--as-ink-muted)" }}
                          />
                        )}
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
