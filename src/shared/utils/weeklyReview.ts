import type {
  HabitColor,
  Locale,
  NoteBlock,
  TaskItem,
  WorkspaceSnapshot,
} from "@shared/types/workspace";
import { parseMinutes } from "./calendarLayout";
import {
  addDaysISO,
  computeStreak,
  createId,
  formatDateISO,
  getWeekDates,
} from "./date";
import { expandEventsForDates } from "./recurrence";

export interface WeeklyReviewEventItem {
  id: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
}

export interface WeeklyReviewHabitStat {
  id: string;
  name: string;
  color: HabitColor;
  checkins: number;
  currentStreak: number;
  bestStreak: number;
}

export interface WeeklyReviewNoteItem {
  id: string;
  icon: string;
  title: string;
  updatedAt: string;
}

export interface WeeklyReviewSummary {
  weekOffset: number;
  weekStart: string;
  weekEnd: string;
  weekDates: string[];
  completedTasksCount: number;
  completedTasks: TaskItem[];
  totalTasksCount: number;
  taskCompletionRate: number;
  eventCount: number;
  totalEventMinutes: number;
  events: WeeklyReviewEventItem[];
  habitCheckins: number;
  habitTargetTotal: number;
  habitCompletionRate: number;
  bestHabitStreak: number;
  bestHabitName?: string;
  habits: WeeklyReviewHabitStat[];
  notesCount: number;
  notes: WeeklyReviewNoteItem[];
}

function isIsoInRange(iso: string | undefined, start: string, end: string): boolean {
  if (!iso || iso.length < 10) return false;
  const day = iso.slice(0, 10);
  return day >= start && day <= end;
}

function updatedAtToDateISO(updatedAt: number | undefined): string | undefined {
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return undefined;
  // Treat realistic epoch millisecond timestamps (>= 2001-09-09) as real dates
  if (updatedAt < 1_000_000_000_000) return undefined;
  return formatDateISO(new Date(updatedAt));
}

/**
 * Pure weekly aggregation across Monday..Sunday for current week (weekOffset = 0)
 * or previous/future weeks (e.g. weekOffset = -1 for last week).
 */
export function buildWeeklyReview(
  snapshot: WorkspaceSnapshot,
  weekOffset = 0,
  now: Date = new Date()
): WeeklyReviewSummary {
  const todayISO = formatDateISO(now);
  const anchorISO = addDaysISO(todayISO, weekOffset * 7);
  const weekDates = getWeekDates(anchorISO);
  const weekStart = weekDates[0];
  const weekEnd = weekDates[6];
  const weekSet = new Set(weekDates);

  // 1. Tasks
  const activeTasks = snapshot.tasks.filter((t) => !t.deletedAt);
  const completedTasks: TaskItem[] = [];
  const inScopeIds = new Set<string>();

  for (let i = 0; i < activeTasks.length; i++) {
    const task = activeTasks[i];
    const isDone = Boolean(task.completed || task.status === "done");
    const dueInWeek = isIsoInRange(task.dueDate, weekStart, weekEnd);
    const updatedISO = updatedAtToDateISO(task.updatedAt);
    const updatedInWeek = isIsoInRange(updatedISO, weekStart, weekEnd);

    const countedCompleted =
      isDone &&
      (updatedInWeek ||
        dueInWeek ||
        (weekOffset === 0 && !task.dueDate && !updatedISO));

    if (countedCompleted) {
      completedTasks.push(task);
      inScopeIds.add(task.id);
    } else if (dueInWeek) {
      inScopeIds.add(task.id);
    } else if (weekOffset === 0 && !isDone && !task.dueDate) {
      inScopeIds.add(task.id);
    }
  }

  const totalTasksCount = Math.max(completedTasks.length, inScopeIds.size);
  const taskCompletionRate =
    totalTasksCount > 0
      ? Math.min(100, Math.round((completedTasks.length / totalTasksCount) * 100))
      : 0;

  // 2. Calendar events (including recurring instances in Monday..Sunday)
  const activeEvents = snapshot.events.filter((e) => !e.deletedAt);
  const expandedByDate = expandEventsForDates(activeEvents, weekDates);
  const events: WeeklyReviewEventItem[] = [];
  let totalEventMinutes = 0;

  for (let i = 0; i < weekDates.length; i++) {
    const dayEvents = expandedByDate.get(weekDates[i]) ?? [];
    for (let j = 0; j < dayEvents.length; j++) {
      const ev = dayEvents[j];
      const dur = Math.max(0, parseMinutes(ev.endTime) - parseMinutes(ev.startTime));
      totalEventMinutes += dur;
      events.push({
        id: ev.id,
        title: ev.title,
        date: ev.date,
        startTime: ev.startTime,
        endTime: ev.endTime,
        durationMinutes: dur,
      });
    }
  }

  // 3. Habits
  const activeHabits = snapshot.habits.filter((h) => !h.deletedAt);
  const streakRefISO = weekOffset === 0 ? todayISO : weekEnd;
  let habitCheckins = 0;
  let bestHabitStreak = 0;
  let bestHabitName: string | undefined;
  const habits: WeeklyReviewHabitStat[] = [];

  for (let i = 0; i < activeHabits.length; i++) {
    const h = activeHabits[i];
    const uniqueInWeek = new Set<string>();
    for (let j = 0; j < h.completedDates.length; j++) {
      const d = h.completedDates[j];
      if (weekSet.has(d)) uniqueInWeek.add(d);
    }
    const checkins = uniqueInWeek.size;
    habitCheckins += checkins;

    const streak = computeStreak(h.completedDates, streakRefISO);
    if (streak.best > bestHabitStreak) {
      bestHabitStreak = streak.best;
      bestHabitName = h.name;
    }

    habits.push({
      id: h.id,
      name: h.name,
      color: h.color,
      checkins,
      currentStreak: streak.current,
      bestStreak: streak.best,
    });
  }

  const habitTargetTotal = activeHabits.length * 7;
  const habitCompletionRate =
    habitTargetTotal > 0
      ? Math.min(100, Math.round((habitCheckins / habitTargetTotal) * 100))
      : 0;

  // 4. Notes created/updated in this week
  const activeNotes = snapshot.notes.filter((n) => !n.deletedAt);
  const notes: WeeklyReviewNoteItem[] = [];
  for (let i = 0; i < activeNotes.length; i++) {
    const n = activeNotes[i];
    if (isIsoInRange(n.updatedAt, weekStart, weekEnd)) {
      notes.push({
        id: n.id,
        icon: n.icon,
        title: n.title,
        updatedAt: n.updatedAt,
      });
    }
  }

  return {
    weekOffset,
    weekStart,
    weekEnd,
    weekDates,
    completedTasksCount: completedTasks.length,
    completedTasks,
    totalTasksCount,
    taskCompletionRate,
    eventCount: events.length,
    totalEventMinutes,
    events,
    habitCheckins,
    habitTargetTotal,
    habitCompletionRate,
    bestHabitStreak,
    ...(bestHabitName ? { bestHabitName } : {}),
    habits,
    notesCount: notes.length,
    notes,
  };
}

export function formatMinutesLabel(minutes: number, locale: Locale = "zh-CN"): string {
  const isZh = locale === "zh-CN";
  const safe = Math.max(0, Math.round(minutes));
  if (safe < 60) return isZh ? `${safe} 分钟` : `${safe}m`;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (m === 0) return isZh ? `${h} 小时` : `${h}h`;
  return isZh ? `${h} 小时 ${m} 分钟` : `${h}h ${m}m`;
}

export function formatWeeklyReviewTitle(
  summary: WeeklyReviewSummary,
  locale: Locale = "zh-CN"
): string {
  const isZh = locale === "zh-CN";
  const range = `${summary.weekStart} ~ ${summary.weekEnd}`;
  return isZh ? `周复盘 · ${range}` : `Weekly Review · ${range}`;
}

/**
 * Generates structured NoteBlock[] ready to be saved as a weekly review note.
 */
export function formatWeeklyReviewBlocks(
  summary: WeeklyReviewSummary,
  locale: Locale = "zh-CN"
): NoteBlock[] {
  const isZh = locale === "zh-CN";
  const blocks: NoteBlock[] = [];
  const push = (blockType: NoteBlock["blockType"], content: string, checked?: boolean) => {
    blocks.push({
      id: createId("blk"),
      blockType,
      content,
      ...(checked !== undefined ? { checked } : {}),
    });
  };

  // Heading
  push("h1", formatWeeklyReviewTitle(summary, locale));

  // Key metrics callout
  const durationText = formatMinutesLabel(summary.totalEventMinutes, locale);
  const calloutContent = isZh
    ? `本周关键指标：完成待办 ${summary.completedTasksCount}/${summary.totalTasksCount} 项（完成率 ${summary.taskCompletionRate}%） · 安排日程 ${summary.eventCount} 场（共 ${durationText}） · 习惯打卡 ${summary.habitCheckins} 次（达标率 ${summary.habitCompletionRate}%，最佳连胜 ${summary.bestHabitStreak} 天） · 沉淀笔记 ${summary.notesCount} 篇`
    : `Key Metrics: ${summary.completedTasksCount}/${summary.totalTasksCount} tasks completed (${summary.taskCompletionRate}%) · ${summary.eventCount} events (${durationText}) · ${summary.habitCheckins} habit check-ins (${summary.habitCompletionRate}%, best streak ${summary.bestHabitStreak}d) · ${summary.notesCount} notes updated`;
  push("callout", calloutContent);

  // Completed highlights
  push("h2", isZh ? "已完成重点清单" : "Completed Highlights");
  if (summary.completedTasks.length === 0) {
    push(
      "paragraph",
      isZh
        ? "本周暂未勾选完成的待办事项，可以从最轻的一件开始推进。"
        : "No completed tasks recorded for this week yet."
    );
  } else {
    for (let i = 0; i < summary.completedTasks.length; i++) {
      const task = summary.completedTasks[i];
      const tagSuffix = task.tags.length > 0 ? ` (${task.tags.map((t) => `#${t}`).join(" ")})` : "";
      push("todo", `${task.title}${tagSuffix}`, true);
    }
  }

  // Habits & schedule summary
  push("h2", isZh ? "习惯与日程小结" : "Habits & Schedule Summary");
  push(
    "bullet",
    isZh
      ? `日程节奏：共安排 ${summary.eventCount} 场日程，总计 ${durationText}。`
      : `Schedule: ${summary.eventCount} events totaling ${durationText}.`
  );
  if (summary.habits.length > 0) {
    const habitLines = summary.habits
      .map((h) => (isZh ? `${h.name} ${h.checkins}/7 天` : `${h.name} ${h.checkins}/7d`))
      .join(" · ");
    push(
      "bullet",
      isZh
        ? `习惯打卡：${habitLines}（达标率 ${summary.habitCompletionRate}%，最佳连胜 ${summary.bestHabitStreak} 天）。`
        : `Habits: ${habitLines} (${summary.habitCompletionRate}%, best streak ${summary.bestHabitStreak}d).`
    );
  } else {
    push(
      "bullet",
      isZh ? "习惯打卡：暂未设置习惯项。" : "Habits: No active habits tracked yet."
    );
  }
  if (summary.notes.length > 0) {
    const titles = summary.notes.map((n) => `[[${n.title}]]`).join("、");
    push(
      "bullet",
      isZh
        ? `笔记沉淀（${summary.notesCount} 篇）：${titles}`
        : `Notes updated (${summary.notesCount}): ${summary.notes.map((n) => `[[${n.title}]]`).join(", ")}`
    );
  }

  // Next week reflection prompts
  push("divider", "");
  push("h2", isZh ? "下周反思与计划" : "Next Week Reflection");
  push(
    "quote",
    isZh
      ? "本周最有成就感的一件事是什么？是什么让它顺利发生？"
      : "What felt most meaningful this week, and what helped it happen?"
  );
  push(
    "quote",
    isZh
      ? "有哪些事情消耗了过多精力，下周可以减少或调整节奏？"
      : "What drained unnecessary energy, and what can be simplified next week?"
  );
  push("todo", isZh ? "写下下周最想推进的 1–3 件核心事项" : "Define 1–3 core priorities for next week", false);

  return blocks;
}
