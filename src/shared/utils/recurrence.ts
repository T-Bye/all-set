import type { CalendarEvent, Locale, RepeatRule, TaskItem } from "@shared/types/workspace";
import {
  addDaysISO,
  civilFromDays,
  daysFromCivil,
  daysInMonth,
  epochDayToDow,
  epochDayToISO,
  isoToEpochDay,
} from "./date";

export const REPEAT_OPTIONS: RepeatRule[] = [
  "none",
  "daily",
  "weekdays",
  "weekly",
  "monthly",
];

export function formatRepeatLabel(
  rule: RepeatRule | undefined,
  locale: Locale = "zh-CN"
): string {
  const isZh = locale === "zh-CN";
  switch (rule) {
    case "daily":
      return isZh ? "每天" : "Daily";
    case "weekdays":
      return isZh ? "工作日" : "Weekdays";
    case "weekly":
      return isZh ? "每周" : "Weekly";
    case "monthly":
      return isZh ? "每月" : "Monthly";
    default:
      return isZh ? "不重复" : "Never";
  }
}

export function eventOccursOnDate(ev: CalendarEvent, dateISO: string): boolean {
  if (ev.date === dateISO) return true;
  const rule = ev.repeat ?? "none";
  if (rule === "none" || dateISO < ev.date) return false;
  if (rule === "daily") return true;

  const targetZ = isoToEpochDay(dateISO);
  if (rule === "weekdays") {
    const dow = epochDayToDow(targetZ);
    return dow >= 1 && dow <= 5;
  }
  if (rule === "weekly") {
    return (targetZ - isoToEpochDay(ev.date)) % 7 === 0;
  }
  if (rule === "monthly") {
    const baseDay = Number(ev.date.slice(8, 10));
    const [ty, tm, td] = civilFromDays(targetZ);
    const expectedDay = Math.min(baseDay, daysInMonth(ty, tm));
    return td === expectedDay;
  }
  return false;
}

export interface ExpandedCalendarEvent extends CalendarEvent {
  sourceEventId: string;
  isRecurringInstance: boolean;
}

interface ParsedTargetDate {
  iso: string;
  z: number;
  dow: number;
  day: number;
  monthMaxDay: number;
  list: ExpandedCalendarEvent[];
}

/**
 * O(E + R*D) recurrence expansion:
 * - Non-recurring events insert directly in O(1) via Map lookup (zero Date objects).
 * - Recurring events test pre-parsed integer dates (zero Date allocations).
 */
export function expandEventsForDates(
  events: CalendarEvent[],
  dateISOs: string[]
): Map<string, ExpandedCalendarEvent[]> {
  const map = new Map<string, ExpandedCalendarEvent[]>();
  const targets: ParsedTargetDate[] = [];

  for (let i = 0; i < dateISOs.length; i++) {
    const iso = dateISOs[i];
    if (map.has(iso)) continue;
    const list: ExpandedCalendarEvent[] = [];
    map.set(iso, list);
    const z = isoToEpochDay(iso);
    const [y, m, d] = civilFromDays(z);
    targets.push({
      iso,
      z,
      dow: epochDayToDow(z),
      day: d,
      monthMaxDay: daysInMonth(y, m),
      list,
    });
  }

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const rule = ev.repeat ?? "none";

    if (rule === "none") {
      const bucket = map.get(ev.date);
      if (bucket) {
        bucket.push({
          ...ev,
          sourceEventId: ev.id,
          isRecurringInstance: false,
        });
      }
      continue;
    }

    const baseZ = isoToEpochDay(ev.date);
    const baseDow = epochDayToDow(baseZ);
    const baseDay = Number(ev.date.slice(8, 10));

    for (let j = 0; j < targets.length; j++) {
      const t = targets[j];
      if (t.z < baseZ) continue;
      let match = t.z === baseZ;
      if (!match) {
        if (rule === "daily") match = true;
        else if (rule === "weekdays") match = t.dow >= 1 && t.dow <= 5;
        else if (rule === "weekly") match = t.dow === baseDow;
        else if (rule === "monthly") match = t.day === Math.min(baseDay, t.monthMaxDay);
      }
      if (match) {
        const isInstance = t.z !== baseZ;
        t.list.push({
          ...ev,
          id: isInstance ? `${ev.id}__${t.iso}` : ev.id,
          date: t.iso,
          sourceEventId: ev.id,
          isRecurringInstance: isInstance,
        });
      }
    }
  }

  for (let i = 0; i < targets.length; i++) {
    const list = targets[i].list;
    if (list.length > 1) {
      list.sort((a, b) => (a.startTime < b.startTime ? -1 : a.startTime > b.startTime ? 1 : 0));
    }
  }

  return map;
}

/** Compute the next due date ISO for a recurring task when the current one is completed. */
export function computeNextRepeatDate(
  currentISO: string,
  rule: RepeatRule
): string {
  if (rule === "daily") return addDaysISO(currentISO, 1);
  if (rule === "weekly") return addDaysISO(currentISO, 7);
  if (rule === "weekdays") {
    let z = isoToEpochDay(currentISO) + 1;
    let dow = epochDayToDow(z);
    while (dow === 0 || dow === 6) {
      z++;
      dow = epochDayToDow(z);
    }
    return epochDayToISO(z);
  }
  if (rule === "monthly") {
    const [y, m, d] = civilFromDays(isoToEpochDay(currentISO));
    const nextYear = m === 12 ? y + 1 : y;
    const nextMonth = m === 12 ? 1 : m + 1;
    const clampedDay = Math.min(d, daysInMonth(nextYear, nextMonth));
    return epochDayToISO(daysFromCivil(nextYear, nextMonth, clampedDay));
  }
  return currentISO;
}

/** Tasks belonging to Today: overdue, due today, or undated (strictly excluding future-dated tasks). */
export function selectTodayTasks(tasks: TaskItem[], todayISO: string): TaskItem[] {
  return tasks.filter((t) => !t.dueDate || t.dueDate <= todayISO);
}

/** Open tasks that are NOT yet linked to any calendar event (prevents duplicate scheduling). */
export function selectUnscheduledTasks(tasks: TaskItem[], events: CalendarEvent[]): TaskItem[] {
  const linked = new Set<string>();
  for (let i = 0; i < events.length; i++) {
    const ids = events[i].linkedTaskIds;
    for (let j = 0; j < ids.length; j++) linked.add(ids[j]);
  }
  return tasks.filter((t) => !t.completed && !linked.has(t.id));
}
