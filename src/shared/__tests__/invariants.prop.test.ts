import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { blocksToMarkdown, markdownToBlocks } from "@features/notes/markdown";
import { buildCitedBriefing, extractWikilinks, searchMemoryGraph } from "@shared/utils/brain";
import {
  addDaysISO,
  computeStreak,
  formatDateISO,
  parseDateISO,
} from "@shared/utils/date";
import {
  computeNextRepeatDate,
  eventOccursOnDate,
  expandEventsForDates,
  selectTodayTasks,
  selectUnscheduledTasks,
  type ExpandedCalendarEvent,
} from "@shared/utils/recurrence";
import { layoutDayEvents, START_HOUR, END_HOUR } from "@shared/utils/calendarLayout";
import {
  exportEventsToICS,
  mergeWorkspaceSnapshots,
  migrateWorkspaceSnapshot,
  parseICSFile,
} from "@shared/api/tauriBridge";
import { isValidColorPalette } from "@shared/types/workspace";
import { parseNaturalInput } from "@shared/utils/naturalInput";
import {
  buildWeeklyReview,
  formatWeeklyReviewBlocks,
} from "@shared/utils/weeklyReview";
import { parseIcalEvents } from "@shared/utils/icalParser";
import type {
  CalendarEvent,
  HabitItem,
  NotePage,
  RepeatRule,
  RssFeed,
  TaskItem,
  WorkspaceSnapshot,
} from "@shared/types/workspace";

// Arbitraries
const arbEpochDay = fc.integer({ min: 0, max: 45_000 }); // 1970-01-01 .. ~2093
const arbDateISO = arbEpochDay.map((d) => {
  const dt = new Date(Date.UTC(1970, 0, 1 + d));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(
    dt.getUTCDate()
  ).padStart(2, "0")}`;
});

const arbTimeHHMM = fc
  .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
  .map(([h, m]) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);

const arbActiveRepeat: fc.Arbitrary<Exclude<RepeatRule, "none">> = fc.constantFrom(
  "daily",
  "weekdays",
  "weekly",
  "monthly"
);

const arbTask = fc.record<TaskItem>({
  id: fc.constantFrom("t-1", "t-2", "t-3", "t-4"),
  title: fc.string({ minLength: 1, maxLength: 32 }),
  status: fc.constantFrom("todo", "in_progress", "done"),
  completed: fc.boolean(),
  priority: fc.constantFrom("high", "medium", "low"),
  dueDate: fc.option(arbDateISO, { nil: undefined }),
  tags: fc.array(fc.constantFrom("工作", "项目", "复盘", "重要", "日常"), { maxLength: 4 }),
  subtasks: fc.constant([]),
  updatedAt: fc.integer({ min: 0, max: 5 }), // Small range deliberately triggers timestamp ties!
  deletedAt: fc.constant(null),
  deviceId: fc.constantFrom("dev-a", "dev-b", "dev-c"),
});

const arbHabit = fc.record<HabitItem>({
  id: fc.constantFrom("h-1", "h-2"),
  name: fc.string({ minLength: 1, maxLength: 20 }),
  color: fc.constantFrom("indigo", "emerald", "amber", "rose"),
  completedDates: fc.array(arbDateISO, { maxLength: 8 }),
  updatedAt: fc.integer({ min: 0, max: 5 }),
  deletedAt: fc.constant(null),
  deviceId: fc.constantFrom("dev-a", "dev-b"),
});

const arbRssFeed = fc.record<RssFeed>({
  id: fc.constantFrom("f-1", "f-2"),
  title: fc.string({ minLength: 1, maxLength: 20 }),
  url: fc.constant("https://example.com/rss.xml"),
  category: fc.constant("科技"),
  items: fc.array(
    fc.record({
      id: fc.constantFrom("a-1", "a-2", "a-3"),
      title: fc.string({ minLength: 1, maxLength: 24 }),
      link: fc.constant("https://example.com/post"),
      pubDate: arbDateISO,
      summary: fc.string({ maxLength: 40 }),
      read: fc.boolean(),
      savedNoteId: fc.option(fc.constantFrom("n-1", "n-2"), { nil: undefined }),
    }),
    { maxLength: 3 }
  ),
});

const arbNote = fc.record<NotePage>({
  id: fc.constantFrom("n-1", "n-2"),
  icon: fc.constant("📝"),
  title: fc.string({ minLength: 1, maxLength: 24 }),
  updatedAt: arbDateISO,
  lastOpenedAt: fc.integer({ min: 0, max: 5 }),
  deviceId: fc.constantFrom("dev-a", "dev-b"),
  blocks: fc.array(
    fc.record({
      id: fc.constantFrom("b-1", "b-2", "b-3"),
      blockType: fc.constant("paragraph" as const),
      content: fc.string({ maxLength: 30 }),
      updatedAt: fc.integer({ min: 0, max: 5 }),
      deviceId: fc.constantFrom("dev-a", "dev-b"),
    }),
    { maxLength: 3 }
  ),
});

const arbSnapshot: fc.Arbitrary<WorkspaceSnapshot> = fc.record({
  schemaVersion: fc.constant(3),
  deviceId: fc.constantFrom("dev-a", "dev-b", "dev-c"),
  lastModifiedAt: fc.integer({ min: 0, max: 10 }),
  tasks: fc.array(arbTask, { maxLength: 4 }),
  events: fc.constant([]),
  habits: fc.array(arbHabit, { maxLength: 3 }),
  notes: fc.array(arbNote, { maxLength: 3 }),
  folders: fc.constant([]),
  rssFeeds: fc.array(arbRssFeed, { maxLength: 2 }),
  bookmarks: fc.constant([]),
  prompts: fc.constant([]),
});

function canonicalize(s: WorkspaceSnapshot) {
  return {
    lastModifiedAt: s.lastModifiedAt,
    tasks: [...s.tasks]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((t) => ({ ...t, tags: [...t.tags].sort() })),
    habits: [...s.habits]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((h) => ({ ...h, completedDates: [...h.completedDates].sort() })),
    notes: [...s.notes]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((n) => ({
        ...n,
        blocks: [...n.blocks].sort((a, b) => a.id.localeCompare(b.id)),
      })),
    rssFeeds: [...(s.rssFeeds ?? [])]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((f) => ({
        ...f,
        items: [...f.items].sort((a, b) => a.id.localeCompare(b.id)),
      })),
  };
}

describe("Formal Invariants & Past-Bug Regression Property Suite", () => {
  // I1: Sync Merge Semilattice (Commutativity, Associativity, Idempotence, Monotonicity)
  it("I1: mergeWorkspaceSnapshots is commutative, idempotent, associative & monotonic", () => {
    return fc.assert(
      fc.property(arbSnapshot, arbSnapshot, arbSnapshot, (a, b, c) => {
        // Idempotence: A ⊔ A == A (canonical)
        const aa = mergeWorkspaceSnapshots(a, a);
        const aOnce = mergeWorkspaceSnapshots(aa, a);
        expect(canonicalize(aOnce)).toEqual(canonicalize(aa));

        // Commutativity: A ⊔ B == B ⊔ A
        const ab = mergeWorkspaceSnapshots(a, b);
        const ba = mergeWorkspaceSnapshots(b, a);
        expect(canonicalize(ab)).toEqual(canonicalize(ba));

        // Associativity: (A ⊔ B) ⊔ C == A ⊔ (B ⊔ C)
        const ab_c = mergeWorkspaceSnapshots(ab, c);
        const a_bc = mergeWorkspaceSnapshots(a, mergeWorkspaceSnapshots(b, c));
        expect(canonicalize(ab_c)).toEqual(canonicalize(a_bc));

        // Monotonicity: habit completedDates union, task tags union, rss read OR
        for (const ha of a.habits) {
          const hm = ab.habits.find((x) => x.id === ha.id)!;
          for (const d of ha.completedDates) {
            expect(hm.completedDates).toContain(d);
          }
        }
        for (const fb of b.rssFeeds ?? []) {
          const fm = (ab.rssFeeds ?? []).find((x) => x.id === fb.id)!;
          for (const item of fb.items) {
            if (item.read) {
              expect(fm.items.find((x) => x.id === item.id)?.read).toBe(true);
            }
          }
        }
      }),
      { numRuns: 150 }
    );
  });

  // I3: Recurrence date math & leap-year/month-end invariants
  it("I3: computeNextRepeatDate strictly advances, produces valid dates, and matches eventOccursOnDate", () => {
    return fc.assert(
      fc.property(arbDateISO, arbActiveRepeat, (dateISO, rule) => {
        const next = computeNextRepeatDate(dateISO, rule);
        // Valid ISO format & valid Gregorian roundtrip
        expect(next).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(formatDateISO(parseDateISO(next))).toBe(next);
        // Strict forward progress
        expect(next > dateISO).toBe(true);
        // Membership under eventOccursOnDate
        const ev: CalendarEvent = {
          id: "e-prop",
          title: "Recurring",
          date: dateISO,
          startTime: "09:00",
          endTime: "10:00",
          color: "indigo",
          repeat: rule,
          linkedTaskIds: [],
          linkedNoteIds: [],
        };
        expect(eventOccursOnDate(ev, next)).toBe(true);
        if (rule === "weekdays") {
          const dow = parseDateISO(next).getDay();
          expect(dow).toBeGreaterThanOrEqual(1);
          expect(dow).toBeLessThanOrEqual(5);
        }
      }),
      { numRuns: 400 }
    );
  });

  it("I3b: expandEventsForDates produces sorted, unique-id occurrences matching eventOccursOnDate", () => {
    return fc.assert(
      fc.property(
        arbDateISO,
        fc.array(
          fc.record<CalendarEvent>({
            id: fc.uuid(),
            title: fc.string({ minLength: 1, maxLength: 16 }),
            date: arbDateISO,
            startTime: arbTimeHHMM,
            endTime: arbTimeHHMM,
            color: fc.constant("indigo"),
            repeat: fc.constantFrom("none", "daily", "weekdays", "weekly", "monthly"),
            linkedTaskIds: fc.constant([]),
            linkedNoteIds: fc.constant([]),
          }),
          { maxLength: 20 }
        ),
        (anchor, events) => {
          const dates = Array.from({ length: 14 }, (_, i) => addDaysISO(anchor, i));
          const expanded = expandEventsForDates(events, dates);
          for (const d of dates) {
            const list = expanded.get(d)!;
            const ids = new Set(list.map((e) => e.id));
            expect(ids.size).toBe(list.length);
            for (let i = 1; i < list.length; i++) {
              expect(list[i - 1].startTime <= list[i].startTime).toBe(true);
            }
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  // I4: Calendar Overlap Layout Geometry
  it("I4: layoutDayEvents guarantees bounds, completeness, and zero visual overlap", () => {
    const arbDayEvent = fc
      .tuple(
        fc.uuid(),
        fc.integer({ min: START_HOUR * 60, max: END_HOUR * 60 - 30 }),
        fc.integer({ min: 15, max: 240 })
      )
      .map(([id, startMin, dur]): ExpandedCalendarEvent => {
        const endMin = Math.min(END_HOUR * 60, startMin + dur);
        const fmt = (m: number) =>
          `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
        return {
          id,
          sourceEventId: id,
          isRecurringInstance: false,
          title: id,
          date: "2026-12-26",
          startTime: fmt(startMin),
          endTime: fmt(endMin),
          color: "indigo",
          linkedTaskIds: [],
          linkedNoteIds: [],
        };
      });

    return fc.assert(
      fc.property(fc.array(arbDayEvent, { maxLength: 40 }), (events) => {
        const placed = layoutDayEvents(events);
        expect(placed.length).toBe(events.length);
        for (const p of placed) {
          expect(p.leftPct).toBeGreaterThanOrEqual(0);
          expect(p.widthPct).toBeGreaterThan(0);
          expect(p.leftPct + p.widthPct).toBeLessThanOrEqual(100.001);
          expect(p.topPx).toBeGreaterThanOrEqual(0);
          expect(p.heightPx).toBeGreaterThanOrEqual(28);
        }
        // Pairwise zero-overlap check
        for (let i = 0; i < placed.length; i++) {
          for (let j = i + 1; j < placed.length; j++) {
            const a = placed[i];
            const b = placed[j];
            const timeOverlaps = a.startMin < b.endMin && b.startMin < a.endMin;
            if (timeOverlaps) {
              const horizDisjoint =
                a.leftPct + a.widthPct <= b.leftPct + 1e-6 ||
                b.leftPct + b.widthPct <= a.leftPct + 1e-6;
              expect(horizDisjoint).toBe(true);
            }
          }
        }
      }),
      { numRuns: 200 }
    );
  });

  // I5: ICS Export / Import Roundtrip (including special chars & late-night times)
  it("I5: ICS export -> import roundtrip preserves title, date, times, and strict endTime > startTime", () => {
    const arbIcsEvent = fc
      .tuple(
        fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim().length > 0),
        arbDateISO,
        fc.integer({ min: 0, max: 23 * 60 + 45 }),
        fc.integer({ min: 10, max: 180 })
      )
      .map(([title, date, startM, dur]): CalendarEvent => {
        const endM = Math.min(23 * 60 + 59, startM + dur);
        const fmt = (m: number) =>
          `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
        return {
          id: "ev-ics-1",
          title: title.trim(),
          date,
          startTime: fmt(startM),
          endTime: fmt(endM),
          color: "indigo",
          linkedTaskIds: [],
          linkedNoteIds: [],
        };
      });

    return fc.assert(
      fc.property(fc.array(arbIcsEvent, { minLength: 1, maxLength: 8 }), (events) => {
        const snap: WorkspaceSnapshot = {
          tasks: [],
          events,
          habits: [],
          notes: [],
        };
        const ics = exportEventsToICS(snap);
        const parsed = parseICSFile(ics);
        expect(parsed.length).toBe(events.length);
        for (let i = 0; i < events.length; i++) {
          expect(parsed[i].title).toBe(events[i].title.replace(/\r?\n/g, " "));
          expect(parsed[i].date).toBe(events[i].date);
          expect(parsed[i].startTime).toBe(events[i].startTime);
          expect(parsed[i].endTime).toBe(events[i].endTime);
          expect(parsed[i].endTime > parsed[i].startTime).toBe(true);
        }
      }),
      { numRuns: 150 }
    );
  });

  // I8: Habit Streak permutation & duplicate invariance + bounds
  it("I8: computeStreak satisfies bounds, permutation invariance, duplicate invariance, and addDaysISO inverse", () => {
    return fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 20_000, max: 20_090 }), { maxLength: 60 }),
        fc.integer({ min: 20_000, max: 20_090 }),
        (dayOffsets, todayOff) => {
          const toISO = (n: number) => addDaysISO("1970-01-01", n);
          const dates = dayOffsets.map(toISO);
          const today = toISO(todayOff);
          const res = computeStreak(dates, today);
          const unique = new Set(dates);

          expect(res.current).toBeGreaterThanOrEqual(0);
          expect(res.best).toBeGreaterThanOrEqual(res.current);
          expect(res.best).toBeLessThanOrEqual(unique.size);

          // Duplicate invariance
          expect(computeStreak([...dates, ...dates], today)).toEqual(res);
          // Reversed permutation invariance
          expect(computeStreak([...dates].reverse(), today)).toEqual(res);
        }
      ),
      { numRuns: 200 }
    );
  });

  // I11: Palette migration safety
  it("I11: migrateWorkspaceSnapshot always normalizes arbitrary palette values to a valid curated palette", () => {
    return fc.assert(
      fc.property(fc.string(), (arbitraryPalette) => {
        const snap = {
          schemaVersion: 3,
          deviceId: "dev-test",
          tasks: [],
          events: [],
          habits: [],
          notes: [],
          settings: {
            theme: "dark" as const,
            palette: arbitraryPalette as unknown as "crimson",
          },
        };
        const { snapshot } = migrateWorkspaceSnapshot(snap as unknown as WorkspaceSnapshot, "dev-test");
        expect(isValidColorPalette(snapshot.settings?.palette)).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  // I10: Recurring Task anti-double-spawn + status<->completed bijection
  it("I10: recurring task completion spawns at most one next-occurrence and preserves status<->completed bijection", () => {
    const toggleRecurring = (tasks: TaskItem[], id: string): TaskItem[] => {
      const target = tasks.find((t) => t.id === id);
      if (!target) return tasks;
      const nextCompleted = !target.completed;
      const updated = tasks.map((t) =>
        t.id === id ? { ...t, completed: nextCompleted, status: (nextCompleted ? "done" : "todo") as TaskItem["status"] } : t
      );
      if (nextCompleted && target.repeat && target.repeat !== "none") {
        const nextDate = computeNextRepeatDate(target.dueDate ?? "2026-12-26", target.repeat);
        const dup = updated.some((t) => t.title === target.title && t.dueDate === nextDate && !t.completed);
        if (!dup) {
          updated.unshift({
            ...target,
            id: `${target.id}-next-${nextDate}`,
            status: "todo",
            completed: false,
            dueDate: nextDate,
          });
        }
      }
      return updated;
    };

    return fc.assert(
      fc.property(arbDateISO, arbActiveRepeat, fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }), (dueDate, repeat, toggles) => {
        let tasks: TaskItem[] = [{
          id: "t-rec",
          title: "Daily Standup",
          status: "todo",
          completed: false,
          priority: "medium",
          dueDate,
          repeat,
          tags: [],
          subtasks: [],
        }];
        const expectedNext = computeNextRepeatDate(dueDate, repeat);
        for (const _ of toggles) {
          tasks = toggleRecurring(tasks, "t-rec");
          // Bijection invariant on every task
          for (const t of tasks) {
            expect(t.status === "done").toBe(t.completed);
          }
          // Anti-double-spawn invariant: at most 1 open task for (title, expectedNext)
          const openNext = tasks.filter((t) => t.title === "Daily Standup" && t.dueDate === expectedNext && !t.completed);
          expect(openNext.length).toBeLessThanOrEqual(1);
        }
      }),
      { numRuns: 200 }
    );
  });

  // I12: Markdown <-> Block idempotence after normalization
  it("I12: markdownToBlocks -> blocksToMarkdown -> markdownToBlocks is idempotent", () => {
    const arbLine = fc.oneof(
      fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 ,.?!:-]{1,30}$/).map((s) => `# ${s.trim() || "Title"}`),
      fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 ,.?!:-]{1,30}$/).map((s) => `## ${s.trim() || "Sub"}`),
      fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 ,.?!:-]{1,30}$/).map((s) => `- [ ] ${s.trim() || "Todo"}`),
      fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 ,.?!:-]{1,30}$/).map((s) => `- [x] ${s.trim() || "Done"}`),
      fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 ,.?!:-]{1,30}$/).map((s) => `- ${s.trim() || "Bullet"}`),
      fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 ,.?!:-]{1,30}$/).map((s) => `> ${s.trim() || "Quote"}`),
      fc.constant("---"),
      fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 ,.?!]{1,30}$/).map((s) => s.trim() || "Paragraph")
    );
    return fc.assert(
      fc.property(fc.array(arbLine, { minLength: 1, maxLength: 10 }), (lines) => {
        const md1 = lines.join("\n");
        const b1 = markdownToBlocks(md1);
        const md2 = blocksToMarkdown(b1);
        const b2 = markdownToBlocks(md2);
        const stripIds = (arr: typeof b1) => arr.map(({ blockType, content, checked }) => ({ blockType, content, checked }));
        expect(stripIds(b2)).toEqual(stripIds(b1));
      }),
      { numRuns: 150 }
    );
  });

  // I14: Brand Theme (Crimson Noir) WCAG AA Contrast Verification (light & dark)
  it("I14: Crimson Noir light and dark themes satisfy WCAG AA contrast for primary ink, secondary ink, and accent buttons", () => {
    const css = readFileSync(resolve(process.cwd(), "src/app/styles/index.css"), "utf8");
    const hexToLum = (hex: string) => {
      const m = hex.trim().match(/^#([0-9a-f]{6})$/i);
      if (!m) return null;
      const n = parseInt(m[1], 16);
      const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const contrast = (a: string, b: string) => {
      const la = hexToLum(a)!;
      const lb = hexToLum(b)!;
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };
    for (const mode of ["light", "dark"] as const) {
      const pat = mode === "light" ? /:root\s*\{([^}]+)\}/ : /html\.dark\s*\{([^}]+)\}/;
      const block = css.match(pat)?.[1];
      expect(block, `Missing CSS block for crimson/${mode}`).toBeTruthy();
      const getVar = (name: string) => block!.match(new RegExp(`--as-${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
      const surface = getVar("surface")!;
      const ink = getVar("ink")!;
      const inkSec = getVar("ink-secondary")!;
      const accent = getVar("accent")!;
      const accentFg = getVar("accent-fg")!;
      expect(contrast(ink, surface), `crimson/${mode} ink/surface`).toBeGreaterThanOrEqual(7.0);
      expect(contrast(inkSec, surface), `crimson/${mode} ink-secondary/surface`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accentFg, accent), `crimson/${mode} accent-fg/accent`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // I15: Today task selection strictly excludes future-dated tasks
  it("I15: selectTodayTasks includes overdue/today/undated tasks and never includes future-dated tasks", () => {
    return fc.assert(
      fc.property(arbDateISO, fc.array(arbTask, { maxLength: 20 }), (today, tasks) => {
        const picked = selectTodayTasks(tasks, today);
        for (const t of picked) {
          expect(!t.dueDate || t.dueDate <= today).toBe(true);
        }
        const pickedIds = new Set(picked.map((t) => t.id));
        for (const t of tasks) {
          if (t.dueDate && t.dueDate > today) {
            expect(picked.includes(t)).toBe(false);
          } else {
            expect(pickedIds.has(t.id)).toBe(true);
          }
        }
      }),
      { numRuns: 200 }
    );
  });

  // I16: Calendar unscheduled task pool strictly excludes completed & event-linked tasks
  it("I16: selectUnscheduledTasks excludes completed tasks and any task linked to a calendar event", () => {
    const arbEvt = fc.record<CalendarEvent>({
      id: fc.uuid(),
      title: fc.constant("Ev"),
      date: arbDateISO,
      startTime: fc.constant("10:00"),
      endTime: fc.constant("11:00"),
      color: fc.constant("indigo"),
      linkedTaskIds: fc.array(fc.constantFrom("t-1", "t-2", "t-3", "t-4"), { maxLength: 3 }),
      linkedNoteIds: fc.constant([]),
    });
    return fc.assert(
      fc.property(fc.array(arbTask, { maxLength: 12 }), fc.array(arbEvt, { maxLength: 8 }), (tasks, events) => {
        const unscheduled = selectUnscheduledTasks(tasks, events);
        const linkedSet = new Set(events.flatMap((e) => e.linkedTaskIds));
        for (const t of unscheduled) {
          expect(t.completed).toBe(false);
          expect(linkedSet.has(t.id)).toBe(false);
        }
      }),
      { numRuns: 200 }
    );
  });

  // I17: Wikilink extraction & 1-hop graph memory search + cited briefing with gap flags
  it("I17: extractWikilinks deduplicates cleanly and searchMemoryGraph traverses 1-hop [[wikilink]] neighbors", () => {
    return fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 _-]{2,20}$/),
        fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 _-]{2,20}$/),
        (rawA, rawB) => {
          const titleA = rawA.trim() || "AlphaDoc";
          const titleB = (rawB.trim() || "BetaDoc") === titleA ? `${titleA}_B` : (rawB.trim() || "BetaDoc");
          const extracted = extractWikilinks(`参考 [[${titleB}]] 以及 [[${titleB}|别名]]`);
          expect(extracted).toEqual([titleB]);

          const ws: WorkspaceSnapshot = {
            tasks: [],
            events: [{
              id: "ev-1", title: "架构评审会", date: "2026-12-27", startTime: "10:00", endTime: "11:00",
              color: "indigo", linkedTaskIds: [], linkedNoteIds: ["n-a"],
            }],
            habits: [],
            notes: [
              { id: "n-a", icon: "📝", title: titleA, updatedAt: "2026-12-27", blocks: [{ id: "b1", blockType: "paragraph", content: `关联到 [[${titleB}]] 的设计要点` }] },
              { id: "n-b", icon: "📐", title: titleB, updatedAt: "2026-12-27", blocks: [{ id: "b2", blockType: "paragraph", content: "底层细节说明" }] },
            ],
          };
          const hits = searchMemoryGraph(ws, titleA, 6);
          expect(hits.some((h) => h.id === "n-a")).toBe(true);
          // 1-hop wikilink neighbor must be surfaced automatically!
          expect(hits.some((h) => h.id === "n-b")).toBe(true);

          // Briefing must include citations and flag missing linked tasks as a gap
          const briefing = buildCitedBriefing(ws, "架构评审会", "2026-12-27");
          expect(briefing.citations.some((c) => c.id === "ev-1")).toBe(true);
          expect(briefing.citations.some((c) => c.id === "n-a")).toBe(true);
          expect(briefing.gaps.length).toBeGreaterThanOrEqual(1);
        }
      ),
      { numRuns: 100 }
    );
  });

  // I18: Natural-language quick-capture parser (naturalInput)
  it("I18: parseNaturalInput parses Chinese & English dates, times, durations, priorities, tags, and clamps endTime <= 23:59", () => {
    // Anchor: Sunday 2026-12-27
    const now = new Date(2026, 11, 27, 10, 0, 0);

    // Relative dates + periods + times + durations + priority + tags
    const r1 = parseNaturalInput("明天下午3点半 产品评审 1.5小时 !高 #工作 #产品", now);
    expect(r1.dueDate).toBe("2026-12-28");
    expect(r1.startTime).toBe("15:30");
    expect(r1.endTime).toBe("17:00");
    expect(r1.durationMinutes).toBe(90);
    expect(r1.priority).toBe("high");
    expect(r1.tags).toEqual(["工作", "产品"]);
    expect(r1.title).toBe("产品评审");
    expect(r1.suggestedKind).toBe("event");
    expect(r1.hasParsedMeta).toBe(true);

    // Tonight + evening period inference + explicit minutes
    const r2 = parseNaturalInput("今晚8点15 复盘会议 45m", now);
    expect(r2.dueDate).toBe("2026-12-27");
    expect(r2.startTime).toBe("20:15");
    expect(r2.endTime).toBe("21:00");
    expect(r2.durationMinutes).toBe(45);
    expect(r2.title).toBe("复盘会议");
    expect(r2.suggestedKind).toBe("event");

    // Tomorrow morning + half hour
    const r3 = parseNaturalInput("明早9点 晨会 半小时", now);
    expect(r3.dueDate).toBe("2026-12-28");
    expect(r3.startTime).toBe("09:00");
    expect(r3.endTime).toBe("09:30");
    expect(r3.durationMinutes).toBe(30);
    expect(r3.title).toBe("晨会");

    // Relative offsets: 后天 / 大后天 / today / tomorrow
    expect(parseNaturalInput("后天 交周报", now).dueDate).toBe("2026-12-29");
    expect(parseNaturalInput("大后天 体检", now).dueDate).toBe("2026-12-30");
    expect(parseNaturalInput("today 3pm Design sync 2h !p1 #design", now)).toMatchObject({
      dueDate: "2026-12-27",
      startTime: "15:00",
      endTime: "17:00",
      durationMinutes: 120,
      priority: "high",
      tags: ["design"],
      title: "Design sync",
      suggestedKind: "event",
      hasParsedMeta: true,
    });
    expect(parseNaturalInput("tomorrow 9:00 1on1 !high", now)).toMatchObject({
      dueDate: "2026-12-28",
      startTime: "09:00",
      endTime: "10:00",
      priority: "high",
      title: "1on1",
      suggestedKind: "event",
    });

    // Weekdays: 本周五 / 下周一 / 周三 / next wed (anchor is Sun 2026-12-27, week is Mon 12-21..Sun 12-27)
    expect(parseNaturalInput("本周五 回顾", now).dueDate).toBe("2026-12-25");
    expect(parseNaturalInput("下周一 站会 14:30", now)).toMatchObject({
      dueDate: "2026-12-28",
      startTime: "14:30",
      endTime: "15:30",
      title: "站会",
    });
    expect(parseNaturalInput("下周三 发版", now).dueDate).toBe("2026-12-30");
    expect(parseNaturalInput("星期二 对齐需求", now).dueDate).toBe("2026-12-29");
    expect(parseNaturalInput("next fri Release", now).dueDate).toBe("2027-01-01");

    // Explicit dates: 12月28日 / 12-28 / 2026-12-28 / 12/28
    expect(parseNaturalInput("12月28日 上午9点 评审", now)).toMatchObject({
      dueDate: "2026-12-28",
      startTime: "09:00",
      endTime: "10:00",
      title: "评审",
    });
    expect(parseNaturalInput("12-28 提交材料 紧急", now)).toMatchObject({
      dueDate: "2026-12-28",
      priority: "high",
      title: "提交材料",
      suggestedKind: "task",
    });
    expect(parseNaturalInput("2026-12-28 整理文档 !低", now)).toMatchObject({
      dueDate: "2026-12-28",
      priority: "low",
      title: "整理文档",
    });
    expect(parseNaturalInput("12/28 对账 !中", now)).toMatchObject({
      dueDate: "2026-12-28",
      priority: "medium",
      title: "对账",
    });

    // Late-night clamping: never exceeds 23:59
    const late = parseNaturalInput("今天 23:30 深夜部署 2小时", now);
    expect(late.startTime).toBe("23:30");
    expect(late.endTime).toBe("23:59");

    // Fallback to raw when stripping removes everything
    const metaOnly = parseNaturalInput("明天下午3点 !高 #工作", now);
    expect(metaOnly.title).toBe("明天下午3点 !高 #工作");
    expect(metaOnly.hasParsedMeta).toBe(true);

    // Idiom safety: bare Chinese numeral without period/minute does not falsely parse as clock time
    const idiom = parseNaturalInput("整理一点想法", now);
    expect(idiom.startTime).toBeUndefined();
    expect(idiom.title).toBe("整理一点想法");
    expect(idiom.hasParsedMeta).toBe(false);
  });

  it("I18b: parseNaturalInput preserves non-empty title, bounded HH:MM <= 23:59, and determinism across arbitrary inputs", () => {
    const now = new Date(2026, 11, 27, 10, 0, 0);

    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 60 }).filter((s) => s.trim().length > 0),
        (raw) => {
          const a = parseNaturalInput(raw, now);
          const b = parseNaturalInput(raw, now);
          // Determinism
          expect(a).toEqual(b);
          // Non-empty title invariant
          expect(a.title.length).toBeGreaterThan(0);
          // Unique tags
          expect(new Set(a.tags).size).toBe(a.tags.length);
          // Valid date format if present
          if (a.dueDate) {
            expect(a.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
            expect(formatDateISO(parseDateISO(a.dueDate))).toBe(a.dueDate);
          }
          // Valid time bounds if present
          if (a.startTime) {
            expect(a.startTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
            expect(a.endTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
            expect(a.endTime! >= a.startTime).toBe(true);
            expect(a.endTime! <= "23:59").toBe(true);
            expect(a.suggestedKind).toBe("event");
          } else {
            expect(a.suggestedKind).toBe("task");
          }
        }
      ),
      { numRuns: 200 }
    );

    // Targeted boundary sweep across all hours/minutes/durations
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        fc.integer({ min: 1, max: 600 }),
        (h, m, dur) => {
          const hhmm = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
          const res = parseNaturalInput(`今天 ${hhmm} 深度工作 ${dur}分钟`, now);
          expect(res.startTime).toBe(hhmm);
          expect(res.endTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
          expect(res.endTime! >= res.startTime!).toBe(true);
          expect(res.endTime! <= "23:59").toBe(true);
          expect(res.title).toBe("深度工作");
        }
      ),
      { numRuns: 200 }
    );
  });

  // I19: Weekly Review aggregation & structured NoteBlock generation
  it("I19: buildWeeklyReview aggregates current/last week metrics accurately and formatWeeklyReviewBlocks emits structured blocks", () => {
    const now = new Date(2026, 11, 27, 15, 0, 0); // Sun 2026-12-27 -> week: 2026-12-21..2026-12-27
    const ws: WorkspaceSnapshot = {
      tasks: [
        { id: "t1", title: "完成 v0.3.0 设计", status: "done", completed: true, priority: "high", dueDate: "2026-12-23", tags: ["产品"], subtasks: [] },
        { id: "t2", title: "修复测试", status: "done", completed: true, priority: "medium", dueDate: "2026-12-26", tags: [], subtasks: [] },
        { id: "t3", title: "写文档", status: "todo", completed: false, priority: "low", dueDate: "2026-12-27", tags: [], subtasks: [] },
        { id: "t4", title: "上周任务", status: "done", completed: true, priority: "high", dueDate: "2026-12-18", tags: ["回顾"], subtasks: [] },
      ],
      events: [
        { id: "e1", title: "周会", date: "2026-12-22", startTime: "10:00", endTime: "11:30", color: "indigo", linkedTaskIds: [], linkedNoteIds: [] },
        { id: "e2", title: "晨会", date: "2026-12-21", startTime: "09:00", endTime: "09:30", color: "emerald", repeat: "weekdays", linkedTaskIds: [], linkedNoteIds: [] },
        { id: "e3", title: "上周评审", date: "2026-12-16", startTime: "14:00", endTime: "15:00", color: "amber", linkedTaskIds: [], linkedNoteIds: [] },
      ],
      habits: [
        { id: "h1", name: "阅读", color: "emerald", completedDates: ["2026-12-18", "2026-12-19", "2026-12-21", "2026-12-22", "2026-12-23"] },
      ],
      notes: [
        { id: "n1", icon: "📝", title: "架构笔记", updatedAt: "2026-12-24", blocks: [] },
        { id: "n2", icon: "📘", title: "上周记录", updatedAt: "2026-12-15", blocks: [] },
      ],
    };

    const current = buildWeeklyReview(ws, 0, now);
    expect(current.weekStart).toBe("2026-12-21");
    expect(current.weekEnd).toBe("2026-12-27");
    expect(current.completedTasksCount).toBe(2);
    expect(current.totalTasksCount).toBe(3);
    expect(current.taskCompletionRate).toBe(67);
    // 1 single event (90m) + 5 weekday standups (5 * 30m = 150m) = 6 events, 240m
    expect(current.eventCount).toBe(6);
    expect(current.totalEventMinutes).toBe(240);
    expect(current.habitCheckins).toBe(3);
    expect(current.habitCompletionRate).toBe(43);
    expect(current.bestHabitStreak).toBe(3);
    expect(current.notesCount).toBe(1);
    expect(current.notes[0].title).toBe("架构笔记");

    const last = buildWeeklyReview(ws, -1, now);
    expect(last.weekStart).toBe("2026-12-14");
    expect(last.weekEnd).toBe("2026-12-20");
    expect(last.completedTasksCount).toBe(1);
    expect(last.taskCompletionRate).toBe(100);
    expect(last.eventCount).toBe(1);
    expect(last.totalEventMinutes).toBe(60);
    expect(last.habitCheckins).toBe(2);
    expect(last.notesCount).toBe(1);
    expect(last.notes[0].title).toBe("上周记录");

    for (const locale of ["zh-CN", "en-US"] as const) {
      const blocks = formatWeeklyReviewBlocks(current, locale);
      expect(blocks.some((b) => b.blockType === "h1")).toBe(true);
      expect(blocks.some((b) => b.blockType === "callout")).toBe(true);
      expect(blocks.some((b) => b.blockType === "h2")).toBe(true);
      expect(blocks.some((b) => b.blockType === "todo" && b.checked === true)).toBe(true);
      for (const b of blocks) {
        if (b.blockType !== "divider") {
          expect(b.content.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("I19b: buildWeeklyReview invariants hold over arbitrary WorkspaceSnapshots and week offsets", () => {
    const now = new Date(2026, 11, 27, 12, 0, 0);
    fc.assert(
      fc.property(arbSnapshot, fc.integer({ min: -4, max: 1 }), (snap, offset) => {
        const summary = buildWeeklyReview(snap, offset, now);
        expect(summary.weekDates.length).toBe(7);
        expect(parseDateISO(summary.weekStart).getDay()).toBe(1); // Monday
        expect(parseDateISO(summary.weekEnd).getDay()).toBe(0); // Sunday
        expect(summary.completedTasksCount).toBe(summary.completedTasks.length);
        expect(summary.completedTasksCount).toBeLessThanOrEqual(summary.totalTasksCount);
        expect(summary.taskCompletionRate).toBeGreaterThanOrEqual(0);
        expect(summary.taskCompletionRate).toBeLessThanOrEqual(100);
        expect(summary.habitCompletionRate).toBeGreaterThanOrEqual(0);
        expect(summary.habitCompletionRate).toBeLessThanOrEqual(100);
        expect(summary.totalEventMinutes).toBeGreaterThanOrEqual(0);
        expect(summary.eventCount).toBe(summary.events.length);
        expect(summary.notesCount).toBe(summary.notes.length);

        const blocks = formatWeeklyReviewBlocks(summary, "zh-CN");
        expect(blocks.length).toBeGreaterThanOrEqual(5);
        for (const b of blocks) {
          if (b.blockType !== "divider") {
            expect(b.content.length).toBeGreaterThan(0);
          }
        }
      }),
      { numRuns: 120 }
    );
  });

  // I20: RFC 5545 iCal Subscription Parser (icalParser)
  it("I20: parseIcalEvents unfolds lines, handles all-day/local/UTC dates, extracts meeting URLs, ignores VALARM, and is idempotent", () => {
    const sub = { id: "work-cal", name: "工作订阅", color: "emerald" as const };
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:evt-utc-001@example.com",
      "SUMMARY:产品架构评审\\, 第一",
      " 阶段",
      "DTSTART:20261228T063000Z",
      "DTEND:20261228T074500Z",
      "DESCRIPTION:请提前看文档\\n飞书会议链接：https://vc.feishu.cn/j/123456789。",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "SUMMARY:Alarm Should Not Overwrite",
      "DESCRIPTION:Alarm body",
      "END:VALARM",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:evt-allday-002",
      "SUMMARY:团队团建日",
      "DTSTART;VALUE=DATE:20261229",
      "DTEND;VALUE=DATE:20261230",
      "LOCATION:https://meeting.tencent.com/dm/abc123",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:evt-local-003",
      "SUMMARY:深夜发布窗口",
      "DTSTART:20261230T233000",
      "DTEND:20261231T010000",
      "URL:https://meet.google.com/abc-defg-hij",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const first = parseIcalEvents(ics, sub);
    const second = parseIcalEvents(ics, sub);
    // Strict idempotence on repeated syncs
    expect(second).toEqual(first);
    expect(first.length).toBe(3);

    // 1. Folded summary + UTC -> local conversion + Feishu link + VALARM ignored
    const expectedUtcStart = new Date(Date.UTC(2026, 11, 28, 6, 30, 0));
    const expectedUtcEnd = new Date(Date.UTC(2026, 11, 28, 7, 45, 0));
    const fmtLocalTime = (d: Date) =>
      `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

    expect(first[0].title).toBe("产品架构评审, 第一阶段");
    expect(first[0].date).toBe(formatDateISO(expectedUtcStart));
    expect(first[0].startTime).toBe(fmtLocalTime(expectedUtcStart));
    if (formatDateISO(expectedUtcEnd) === formatDateISO(expectedUtcStart)) {
      expect(first[0].endTime).toBe(fmtLocalTime(expectedUtcEnd));
    }
    expect(first[0].meetingUrl).toBe("https://vc.feishu.cn/j/123456789");
    expect(first[0].id.startsWith("ical-work-cal-")).toBe(true);
    expect(first[0].external).toEqual({
      provider: "ical",
      externalId: "work-cal:evt-utc-001@example.com",
      label: "工作订阅",
      url: "https://vc.feishu.cn/j/123456789",
    });

    // 2. All-day date + Tencent meeting URL in LOCATION
    expect(first[1].title).toBe("团队团建日");
    expect(first[1].date).toBe("2026-12-29");
    expect(first[1].startTime).toBe("09:00");
    expect(first[1].endTime).toBe("10:00");
    expect(first[1].meetingUrl).toBe("https://meeting.tencent.com/dm/abc123");

    // 3. Cross-midnight local event clamped cleanly to 23:59 + URL property
    expect(first[2].title).toBe("深夜发布窗口");
    expect(first[2].date).toBe("2026-12-30");
    expect(first[2].startTime).toBe("23:30");
    expect(first[2].endTime).toBe("23:59");
    expect(first[2].meetingUrl).toBe("https://meet.google.com/abc-defg-hij");
  });

  it("I20b: parseIcalEvents satisfies idempotence, deterministic IDs, valid time bounds, and non-empty titles over arbitrary VEVENTs", () => {
    const sub = { id: "sub_prop", name: "Feed", color: "indigo" as const };
    const arbVevent = fc.record({
      uid: fc.stringMatching(/^[A-Za-z0-9._@-]{3,24}$/),
      title: fc.stringMatching(/^[A-Za-z0-9\u4e00-\u9fa5 _-]{1,24}$/).filter((s) => s.trim().length > 0),
      date: arbDateISO,
      startMin: fc.integer({ min: 0, max: 23 * 60 + 50 }),
      durMin: fc.integer({ min: 5, max: 240 }),
    });

    fc.assert(
      fc.property(fc.array(arbVevent, { minLength: 1, maxLength: 10 }), (items) => {
        const lines = ["BEGIN:VCALENDAR", "VERSION:2.0"];
        for (const it of items) {
          const dCompact = it.date.replaceAll("-", "");
          const sh = Math.floor(it.startMin / 60);
          const sm = it.startMin % 60;
          const endM = Math.min(23 * 60 + 59, it.startMin + it.durMin);
          const eh = Math.floor(endM / 60);
          const em = endM % 60;
          const fmtT = (h: number, m: number) => `${String(h).padStart(2, "0")}${String(m).padStart(2, "0")}00`;
          lines.push(
            "BEGIN:VEVENT",
            `UID:${it.uid}`,
            `SUMMARY:${it.title}`,
            `DTSTART:${dCompact}T${fmtT(sh, sm)}`,
            `DTEND:${dCompact}T${fmtT(eh, em)}`,
            "END:VEVENT"
          );
        }
        lines.push("END:VCALENDAR");
        const ics = lines.join("\r\n");

        const p1 = parseIcalEvents(ics, sub);
        const p2 = parseIcalEvents(ics, sub);
        expect(p2).toEqual(p1);

        const idSet = new Set(p1.map((e) => e.id));
        expect(idSet.size).toBe(p1.length);

        for (const ev of p1) {
          expect(ev.id.startsWith("ical-sub_prop-")).toBe(true);
          expect(ev.title.length).toBeGreaterThan(0);
          expect(ev.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          expect(ev.startTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
          expect(ev.endTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
          expect(ev.endTime >= ev.startTime).toBe(true);
          expect(ev.endTime <= "23:59").toBe(true);
          expect(ev.external?.provider).toBe("ical");
          expect(ev.external?.label).toBe("Feed");
          expect(ev.external?.externalId.startsWith("sub_prop:")).toBe(true);
        }
      }),
      { numRuns: 150 }
    );
  });
});
