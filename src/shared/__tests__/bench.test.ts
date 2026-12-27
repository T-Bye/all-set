import { describe, it, expect } from "vitest";
import { addDaysISO, computeStreak, getWeekDates } from "@shared/utils/date";
import { expandEventsForDates } from "@shared/utils/recurrence";
import { layoutDayEvents } from "@shared/utils/calendarLayout";
import { mergeWorkspaceSnapshots } from "@shared/api/tauriBridge";
import type { CalendarEvent, WorkspaceSnapshot } from "@shared/types/workspace";

describe("baseline benchmarks", () => {
  it("measures hot-path timings", () => {
    // 1. Streak calculation (5000 calls over 365 days)
    const yearDates = Array.from({ length: 365 }, (_, i) => addDaysISO("2026-01-01", i));
    const t0 = performance.now();
    let acc = 0;
    for (let i = 0; i < 2000; i++) {
      const r = computeStreak(yearDates, "2026-12-31");
      acc += r.current + r.best;
    }
    const streakMs = performance.now() - t0;

    // 2. Recurrence expansion (200 events x 42 month grid x 200 renders)
    const monthGrid = Array.from({ length: 42 }, (_, i) => addDaysISO("2026-11-30", i));
    const events: CalendarEvent[] = Array.from({ length: 200 }, (_, i) => ({
      id: `e-${i}`,
      title: `Event ${i}`,
      date: addDaysISO("2026-11-01", i % 60),
      startTime: `${String(8 + (i % 12)).padStart(2, "0")}:00`,
      endTime: `${String(9 + (i % 12)).padStart(2, "0")}:00`,
      color: "indigo",
      repeat: i % 10 === 0 ? "weekly" : i % 15 === 0 ? "daily" : undefined,
      linkedTaskIds: [],
      linkedNoteIds: [],
    }));
    const t1 = performance.now();
    for (let i = 0; i < 200; i++) {
      const m = expandEventsForDates(events, monthGrid);
      acc += m.size;
    }
    const expandMs = performance.now() - t1;

    // 3. Date stepping (100,000 addDaysISO calls)
    const t2 = performance.now();
    let d = "2026-01-01";
    for (let i = 0; i < 100_000; i++) {
      d = addDaysISO(d, 1);
    }
    const addDaysMs = performance.now() - t2;

    // 4. Snapshot merge (1000 tasks + 1000 events x 20 merges)
    const makeSnap = (dev: string, offset: number): WorkspaceSnapshot => ({
      schemaVersion: 3,
      deviceId: dev,
      lastModifiedAt: 1000 + offset,
      tasks: Array.from({ length: 1000 }, (_, i) => ({
        id: `t-${i}`,
        title: `Task ${i}`,
        status: "todo",
        completed: false,
        priority: "medium",
        tags: [`tag-${i % 5}`, dev],
        subtasks: [],
        updatedAt: 1000 + ((i + offset) % 10),
        deviceId: dev,
      })),
      events: events,
      habits: [],
      notes: [],
    });
    const sA = makeSnap("dev-a", 0);
    const sB = makeSnap("dev-b", 3);
    const t3 = performance.now();
    for (let i = 0; i < 20; i++) {
      acc += mergeWorkspaceSnapshots(sA, sB).tasks.length;
    }
    const mergeMs = performance.now() - t3;

    // 5. Overlap layout (50 overlapping events x 500 frames)
    const dayEvs = Array.from({ length: 50 }, (_, i) => ({
      id: `d-${i}`,
      sourceEventId: `d-${i}`,
      isRecurringInstance: false,
      title: `Ev ${i}`,
      date: "2026-12-26",
      startTime: `${String(8 + (i % 10)).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}`,
      endTime: `${String(9 + (i % 10)).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}`,
      color: "indigo" as const,
      linkedTaskIds: [],
      linkedNoteIds: [],
    }));
    const t4 = performance.now();
    for (let i = 0; i < 500; i++) {
      acc += layoutDayEvents(dayEvs).length;
    }
    const layoutMs = performance.now() - t4;

    console.log(
      JSON.stringify({
        streak_2000x365_ms: +streakMs.toFixed(2),
        expand_200x200x42_ms: +expandMs.toFixed(2),
        addDays_100k_ms: +addDaysMs.toFixed(2),
        merge_20x1000_ms: +mergeMs.toFixed(2),
        layout_500x50_ms: +layoutMs.toFixed(2),
        sink: acc + d.length + getWeekDates("2026-12-26").length,
      })
    );
    expect(acc).toBeGreaterThan(0);
  });
});
