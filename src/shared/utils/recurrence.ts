import type { CalendarEvent, Locale, RepeatRule } from "@shared/types/workspace";
import { addDaysISO, formatDateISO, parseDateISO } from "./date";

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
  if (rule === "none") return false;
  if (dateISO < ev.date) return false;

  const base = parseDateISO(ev.date);
  const target = parseDateISO(dateISO);

  if (rule === "daily") return true;
  if (rule === "weekdays") {
    const dow = target.getDay();
    return dow >= 1 && dow <= 5;
  }
  if (rule === "weekly") {
    return target.getDay() === base.getDay();
  }
  if (rule === "monthly") {
    const baseDay = base.getDate();
    const lastDayOfTargetMonth = new Date(
      target.getFullYear(),
      target.getMonth() + 1,
      0
    ).getDate();
    const expectedDay = Math.min(baseDay, lastDayOfTargetMonth);
    return target.getDate() === expectedDay;
  }
  return false;
}

export interface ExpandedCalendarEvent extends CalendarEvent {
  /** Original master event id (equals id for non-expanded or anchor date) */
  sourceEventId: string;
  /** True when this occurrence is dynamically projected from a repeat rule */
  isRecurringInstance: boolean;
}

/** Expand recurring events across a specific list of YYYY-MM-DD dates. */
export function expandEventsForDates(
  events: CalendarEvent[],
  dateISOs: string[]
): Map<string, ExpandedCalendarEvent[]> {
  const map = new Map<string, ExpandedCalendarEvent[]>();
  for (const iso of dateISOs) {
    map.set(iso, []);
  }

  for (const ev of events) {
    for (const iso of dateISOs) {
      if (eventOccursOnDate(ev, iso)) {
        const list = map.get(iso)!;
        const isInstance = iso !== ev.date;
        list.push({
          ...ev,
          id: isInstance ? `${ev.id}__${iso}` : ev.id,
          date: iso,
          sourceEventId: ev.id,
          isRecurringInstance: isInstance,
        });
      }
    }
  }

  for (const [, list] of map) {
    list.sort((a, b) => a.startTime.localeCompare(b.startTime));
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
    let next = addDaysISO(currentISO, 1);
    let dt = parseDateISO(next);
    while (dt.getDay() === 0 || dt.getDay() === 6) {
      next = addDaysISO(next, 1);
      dt = parseDateISO(next);
    }
    return next;
  }
  if (rule === "monthly") {
    const base = parseDateISO(currentISO);
    const nextYear = base.getFullYear() + (base.getMonth() === 11 ? 1 : 0);
    const nextMonth = (base.getMonth() + 1) % 12;
    const lastDay = new Date(nextYear, nextMonth + 1, 0).getDate();
    const clampedDay = Math.min(base.getDate(), lastDay);
    return formatDateISO(new Date(nextYear, nextMonth, clampedDay));
  }
  return currentISO;
}
