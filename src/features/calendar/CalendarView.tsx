import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Inbox,
  Link2,
  ListTodo,
  Plus,
  Repeat,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { exportEventsToICS, parseICSFile } from "@shared/api/tauriBridge";
import { MoreMenu } from "@shared/components/MoreMenu";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type {
  CalendarEvent,
  EventColor,
  NavTab,
  RepeatRule,
  TaskItem,
} from "@shared/types/workspace";
import {
  addDaysISO,
  formatDateISO,
  getTodayISO,
  getWeekDates,
} from "@shared/utils/date";
import {
  eventOccursOnDate,
  expandEventsForDates,
  formatRepeatLabel,
  REPEAT_OPTIONS,
  type ExpandedCalendarEvent,
} from "@shared/utils/recurrence";

interface CalendarViewProps {
  store: WorkspaceStore;
  onOpenNote: (noteId: string) => void;
  onNavigate: (tab: NavTab) => void;
}

type ViewMode = "day" | "3day" | "week" | "month";

const START_HOUR = 6;
const END_HOUR = 23;
const HOUR_HEIGHT = 60;
const HOURS = Array.from(
  { length: END_HOUR - START_HOUR },
  (_, i) => START_HOUR + i
);

const DURATION_PRESETS = [30, 60, 90, 120] as const;

const COLOR_STYLES: Record<
  EventColor,
  { bg: string; border: string; dot: string; labelZh: string; labelEn: string }
> = {
  indigo: {
    bg: "color-mix(in oklab, var(--as-accent) 12%, var(--as-surface))",
    border: "color-mix(in oklab, var(--as-accent) 30%, transparent)",
    dot: "var(--as-accent)",
    labelZh: "主题",
    labelEn: "Accent",
  },
  emerald: {
    bg: "color-mix(in oklab, var(--as-sage) 12%, var(--as-surface))",
    border: "color-mix(in oklab, var(--as-sage) 30%, transparent)",
    dot: "var(--as-sage)",
    labelZh: "青翠",
    labelEn: "Sage",
  },
  amber: {
    bg: "color-mix(in oklab, var(--as-ochre) 13%, var(--as-surface))",
    border: "color-mix(in oklab, var(--as-ochre) 32%, transparent)",
    dot: "var(--as-ochre)",
    labelZh: "琥珀",
    labelEn: "Amber",
  },
  rose: {
    bg: "color-mix(in oklab, var(--as-warm) 12%, var(--as-surface))",
    border: "color-mix(in oklab, var(--as-warm) 30%, transparent)",
    dot: "var(--as-warm)",
    labelZh: "暖红",
    labelEn: "Warm",
  },
};

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function formatMinutesClamped(
  total: number,
  minBound = START_HOUR * 60,
  maxBound = END_HOUR * 60
): string {
  const clamped = Math.max(minBound, Math.min(maxBound, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function shiftMonthISO(iso: string, delta: number): string {
  const [y, m] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return formatDateISO(dt);
}

/**
 * Generates a full week-aligned grid covering all days of the month (35 or 42 cells).
 */
function buildMonthGrid(anchorISO: string, fixedRows?: 6): string[] {
  const [y, m] = anchorISO.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const last = new Date(y, m, 0);
  const startDay = first.getDay() === 0 ? 6 : first.getDay() - 1; // Mon = 0
  const totalNeeded = startDay + last.getDate();
  const cellCount = fixedRows === 6 ? 42 : totalNeeded > 35 ? 42 : 35;
  const startDate = new Date(y, m - 1, 1 - startDay);
  return Array.from({ length: cellCount }, (_, i) => {
    const cur = new Date(startDate);
    cur.setDate(startDate.getDate() + i);
    return formatDateISO(cur);
  });
}

function formatYearMonthHeading(iso: string, isZh: boolean): string {
  const [y, m] = iso.split("-").map(Number);
  if (isZh) return `${y} 年 ${m} 月`;
  const dt = new Date(y, m - 1, 1);
  return dt.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function formatDayHeaderParts(
  iso: string,
  isZh: boolean
): { weekday: string; dayNum: number; monthDay: string } {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const weekday = isZh
    ? ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][dt.getDay()]
    : ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][dt.getDay()];
  return { weekday, dayNum: d, monthDay: `${m}/${d}` };
}

function formatDurationLabel(mins: number, isZh: boolean): string {
  if (mins === 30) return isZh ? "30分" : "30m";
  if (mins === 60) return isZh ? "1小时" : "1h";
  if (mins === 90) return isZh ? "1.5小时" : "1.5h";
  if (mins === 120) return isZh ? "2小时" : "2h";
  if (mins < 60) return isZh ? `${mins}分` : `${mins}m`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0
    ? isZh
      ? `${h}小时`
      : `${h}h`
    : isZh
      ? `${h}小时${rem}分`
      : `${h}h ${rem}m`;
}

interface PositionedEvent {
  event: ExpandedCalendarEvent;
  startMin: number;
  endMin: number;
  topPx: number;
  heightPx: number;
  leftPct: number;
  widthPct: number;
  colCount: number;
}

/**
 * Apple Calendar / Google Calendar style overlap layout algorithm:
 * Groups overlapping events into clusters, assigns non-overlapping columns,
 * and lets events expand across free adjacent columns to maximize legibility.
 */
function layoutDayEvents(events: ExpandedCalendarEvent[]): PositionedEvent[] {
  const rangeStart = START_HOUR * 60;
  const rangeEnd = END_HOUR * 60;

  const items = events
    .map((event) => {
      const rawStart = parseMinutes(event.startTime);
      const rawEnd = Math.max(rawStart + 30, parseMinutes(event.endTime));
      if (rawEnd <= rangeStart || rawStart >= rangeEnd) return null;
      const startMin = Math.max(rangeStart, rawStart);
      const endMin = Math.min(rangeEnd, Math.max(startMin + 30, rawEnd));
      return { event, startMin, endMin };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => {
      if (a.startMin !== b.startMin) return a.startMin - b.startMin;
      if (b.endMin !== a.endMin) return b.endMin - a.endMin;
      return a.event.id.localeCompare(b.event.id);
    });

  if (items.length === 0) return [];

  // 1. Partition into connected overlap clusters
  const clusters: (typeof items)[] = [];
  let currentCluster: typeof items = [];
  let clusterMaxEnd = -1;

  for (const item of items) {
    if (currentCluster.length === 0 || item.startMin < clusterMaxEnd) {
      currentCluster.push(item);
      clusterMaxEnd = Math.max(clusterMaxEnd, item.endMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterMaxEnd = item.endMin;
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const positioned: PositionedEvent[] = [];

  // 2. Greedy column packing + right-expansion within each cluster
  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const placed: {
      item: (typeof items)[number];
      col: number;
    }[] = [];

    for (const item of cluster) {
      let assigned = -1;
      for (let c = 0; c < colEnds.length; c++) {
        if (colEnds[c] <= item.startMin) {
          assigned = c;
          colEnds[c] = item.endMin;
          break;
        }
      }
      if (assigned === -1) {
        assigned = colEnds.length;
        colEnds.push(item.endMin);
      }
      placed.push({ item, col: assigned });
    }

    const colCount = colEnds.length;

    for (const p of placed) {
      let span = 1;
      while (p.col + span < colCount) {
        const targetCol = p.col + span;
        const collides = placed.some(
          (other) =>
            other.col === targetCol &&
            other.item.startMin < p.item.endMin &&
            p.item.startMin < other.item.endMin
        );
        if (collides) break;
        span++;
      }

      const topPx = ((p.item.startMin - rangeStart) / 60) * HOUR_HEIGHT;
      const heightPx = Math.max(
        28,
        ((p.item.endMin - p.item.startMin) / 60) * HOUR_HEIGHT - 3
      );

      positioned.push({
        event: p.item.event,
        startMin: p.item.startMin,
        endMin: p.item.endMin,
        topPx,
        heightPx,
        leftPct: (p.col / colCount) * 100,
        widthPct: (span / colCount) * 100,
        colCount,
      });
    }
  }

  return positioned;
}

interface EventDraft {
  id?: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  color: EventColor;
  meetingUrl: string;
  reminderMinutes?: number | null;
  repeat: RepeatRule;
  linkedTaskIds: string[];
  linkedNoteIds: string[];
}

export function CalendarView({ store, onOpenNote, onNavigate }: CalendarViewProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const today = getTodayISO();

  const [mode, setMode] = useState<ViewMode>("week");
  const [anchorDate, setAnchorDate] = useState<string>(today);
  const [miniMonthAnchor, setMiniMonthAnchor] = useState<string>(
    `${today.slice(0, 7)}-01`
  );
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [linksExpanded, setLinksExpanded] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [icsNotice, setIcsNotice] = useState<string | null>(null);
  const [nowDate, setNowDate] = useState<Date>(() => new Date());

  const icsInputRef = useRef<HTMLInputElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const hasScrolledInitially = useRef<boolean>(false);

  const [dragPayload, setDragPayload] = useState<
    | { kind: "task"; task: TaskItem }
    | { kind: "event"; event: CalendarEvent }
    | null
  >(null);
  const [hoverSlot, setHoverSlot] = useState<{ date: string; hour: number } | null>(
    null
  );
  const [hoverMonthDay, setHoverMonthDay] = useState<string | null>(null);
  const [resizing, setResizing] = useState<{
    eventId: string;
    startY: number;
    startMin: number;
    origEndMin: number;
  } | null>(null);

  // Sync live current-time line every 30s
  useEffect(() => {
    const timer = window.setInterval(() => setNowDate(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Keep mini-calendar month synced whenever anchorDate changes month
  useEffect(() => {
    const nextMonthFirst = `${anchorDate.slice(0, 7)}-01`;
    setMiniMonthAnchor((prev) =>
      prev.slice(0, 7) === nextMonthFirst.slice(0, 7) ? prev : nextMonthFirst
    );
  }, [anchorDate]);

  const scrollTimelineToNow = (smooth: boolean) => {
    const container = timelineScrollRef.current;
    if (!container) return;
    const now = new Date();
    const currentMin = now.getHours() * 60 + now.getMinutes();
    const todayEvs = workspace.events.filter((e) => eventOccursOnDate(e, today));
    const earliestEvMin =
      todayEvs.length > 0
        ? Math.min(...todayEvs.map((e) => parseMinutes(e.startTime)))
        : 9 * 60;
    // Keep morning events visible without clipping while still framing current time
    const preferredTop =
      currentMin <= 16 * 60
        ? Math.min(earliestEvMin - 60, 8 * 60 + 30)
        : Math.max(START_HOUR * 60, currentMin - 180);
    const targetMin = Math.max(START_HOUR * 60, preferredTop);
    const top = Math.max(0, ((targetMin - START_HOUR * 60) / 60) * HOUR_HEIGHT);
    if (typeof container.scrollTo === "function") {
      container.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
    } else {
      container.scrollTop = top;
    }
  };

  // Smooth auto-scroll timeline to current time (or 08:30) on mount & view switch
  useEffect(() => {
    if (mode === "month") return;
    const frame = window.requestAnimationFrame(() => {
      scrollTimelineToNow(hasScrolledInitially.current);
      hasScrolledInitially.current = true;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mode]);

  // Resize event duration via bottom handle (15-min precision)
  useEffect(() => {
    if (!resizing) return;
    const onMove = (e: MouseEvent) => {
      const deltaPx = e.clientY - resizing.startY;
      const deltaSteps = Math.round((deltaPx / HOUR_HEIGHT) * 4) * 15;
      const nextEnd = Math.max(
        resizing.startMin + 30,
        Math.min(END_HOUR * 60, resizing.origEndMin + deltaSteps)
      );
      store.updateEvent(resizing.eventId, {
        endTime: formatMinutesClamped(nextEnd, START_HOUR * 60, END_HOUR * 60),
      });
    };
    const onUp = () => setResizing(null);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [resizing, store]);

  // Escape closes modal
  useEffect(() => {
    if (!draft) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDraft(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft]);

  const handleImportIcsFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const imported = parseICSFile(String(reader.result ?? ""));
      if (imported.length > 0) {
        store.mergeExternalEntities({ events: imported });
        setIcsNotice(
          isZh
            ? `已导入 ${imported.length} 条日程`
            : `Imported ${imported.length} events`
        );
      } else {
        setIcsNotice(isZh ? "未识别到有效日程" : "No valid events found");
      }
      window.setTimeout(() => setIcsNotice(null), 3000);
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleExportIcsFile = () => {
    const ics = exportEventsToICS(workspace);
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "all-set-calendar.ics";
    a.click();
    URL.revokeObjectURL(url);
    setIcsNotice(isZh ? "已导出日历 (.ics)" : "Exported .ics");
    window.setTimeout(() => setIcsNotice(null), 2600);
  };

  const resolveTransferPayload = (rawTransfer?: string) => {
    if (dragPayload) return dragPayload;
    if (!rawTransfer) return null;
    try {
      const parsed = JSON.parse(rawTransfer) as
        | { kind: "task"; id: string }
        | { kind: "event"; id: string };
      if (parsed.kind === "task") {
        const found = workspace.tasks.find((item) => item.id === parsed.id);
        if (found) return { kind: "task" as const, task: found };
      } else if (parsed.kind === "event") {
        const found = workspace.events.find((item) => item.id === parsed.id);
        if (found) return { kind: "event" as const, event: found };
      }
    } catch {
      // ignore invalid drag payload
    }
    return null;
  };

  const handleDropOnSlot = (
    dateISO: string,
    hour: number,
    rawTransfer?: string
  ) => {
    const payload = resolveTransferPayload(rawTransfer);
    if (!payload) return;
    const startMin = Math.max(START_HOUR * 60, Math.min((END_HOUR - 1) * 60, hour * 60));
    if (payload.kind === "task") {
      store.scheduleTaskToEvent(
        payload.task,
        dateISO,
        formatMinutesClamped(startMin),
        formatMinutesClamped(startMin + 60)
      );
    } else {
      const ev = payload.event;
      const dur = Math.max(30, parseMinutes(ev.endTime) - parseMinutes(ev.startTime));
      const nextEnd = Math.min(END_HOUR * 60, startMin + dur);
      store.updateEvent(ev.id, {
        date: dateISO,
        startTime: formatMinutesClamped(startMin),
        endTime: formatMinutesClamped(Math.max(startMin + 30, nextEnd)),
      });
    }
    setDragPayload(null);
    setHoverSlot(null);
  };

  const handleDropOnMonthDay = (dateISO: string, rawTransfer?: string) => {
    const payload = resolveTransferPayload(rawTransfer);
    if (!payload) return;
    if (payload.kind === "task") {
      scheduleTaskForDate(payload.task, dateISO);
    } else {
      store.updateEvent(payload.event.id, { date: dateISO });
    }
    setDragPayload(null);
    setHoverMonthDay(null);
  };

  const visibleDates = useMemo(() => {
    if (mode === "day") return [anchorDate];
    if (mode === "3day") {
      return [anchorDate, addDaysISO(anchorDate, 1), addDaysISO(anchorDate, 2)];
    }
    if (mode === "week") return getWeekDates(anchorDate);
    return buildMonthGrid(anchorDate);
  }, [mode, anchorDate]);

  const miniMonthDates = useMemo(
    () => buildMonthGrid(miniMonthAnchor, 6),
    [miniMonthAnchor]
  );

  const eventsByDate = useMemo(() => {
    const uniqueDates = Array.from(
      new Set([...visibleDates, ...miniMonthDates, today])
    );
    return expandEventsForDates(workspace.events, uniqueDates);
  }, [workspace.events, visibleDates, miniMonthDates, today]);

  const positionedByDate = useMemo(() => {
    const map = new Map<string, PositionedEvent[]>();
    if (mode === "month") return map;
    for (const iso of visibleDates) {
      const evs = eventsByDate.get(iso) ?? [];
      map.set(iso, layoutDayEvents(evs));
    }
    return map;
  }, [mode, visibleDates, eventsByDate]);

  const unscheduledTasks = useMemo(
    () => workspace.tasks.filter((item) => !item.completed),
    [workspace.tasks]
  );

  const todayEvents = useMemo(
    () => eventsByDate.get(today) ?? [],
    [eventsByDate, today]
  );

  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  const nowHHMM = `${String(nowDate.getHours()).padStart(2, "0")}:${String(
    nowDate.getMinutes()
  ).padStart(2, "0")}`;
  const nowTopPx = ((nowMin - START_HOUR * 60) / 60) * HOUR_HEIGHT;
  const showNowInRange = nowMin >= START_HOUR * 60 && nowMin <= END_HOUR * 60;
  const todayVisibleInTimeline = mode !== "month" && visibleDates.includes(today);

  const nextTodayEvent = useMemo(() => {
    return (
      todayEvents.find((ev) => parseMinutes(ev.endTime) > nowMin) ??
      todayEvents[0] ??
      null
    );
  }, [todayEvents, nowMin]);

  const navigate = (dir: -1 | 1) => {
    if (mode === "day") setAnchorDate((d) => addDaysISO(d, dir));
    else if (mode === "3day") setAnchorDate((d) => addDaysISO(d, dir * 3));
    else if (mode === "week") setAnchorDate((d) => addDaysISO(d, dir * 7));
    else setAnchorDate((d) => shiftMonthISO(d, dir));
  };

  const openCreate = (dateISO = anchorDate, startHour = 10) => {
    const s = Math.max(START_HOUR, Math.min(startHour, END_HOUR - 1));
    setFormError(null);
    setLinksExpanded(false);
    setDraft({
      title: "",
      date: dateISO,
      startTime: `${String(s).padStart(2, "0")}:00`,
      endTime: `${String(Math.min(s + 1, END_HOUR)).padStart(2, "0")}:00`,
      color: "indigo",
      meetingUrl: "",
      reminderMinutes: undefined,
      repeat: "none",
      linkedTaskIds: [],
      linkedNoteIds: [],
    });
  };

  const openEdit = (ev: CalendarEvent | ExpandedCalendarEvent) => {
    const masterId = "sourceEventId" in ev ? ev.sourceEventId : ev.id;
    const master = workspace.events.find((x) => x.id === masterId) ?? ev;
    setFormError(null);
    setLinksExpanded(false);
    setDraft({
      id: master.id,
      title: master.title,
      date: master.date,
      startTime: master.startTime,
      endTime: master.endTime,
      color: master.color,
      meetingUrl: master.meetingUrl ?? "",
      reminderMinutes: master.reminderMinutes,
      repeat: master.repeat ?? "none",
      linkedTaskIds: [...master.linkedTaskIds],
      linkedNoteIds: [...master.linkedNoteIds],
    });
  };

  const handleStartTimeChange = (nextStart: string) => {
    if (!draft) return;
    const prevDuration = Math.max(
      30,
      parseMinutes(draft.endTime) - parseMinutes(draft.startTime)
    );
    const nextStartMin = parseMinutes(nextStart);
    const nextEndMin = Math.min(23 * 60 + 55, nextStartMin + prevDuration);
    setDraft({
      ...draft,
      startTime: nextStart,
      endTime: formatMinutesClamped(nextEndMin, 0, 23 * 60 + 55),
    });
  };

  const applyDurationPreset = (minutes: number) => {
    if (!draft) return;
    const startMin = parseMinutes(draft.startTime);
    const nextEnd = Math.min(23 * 60 + 55, startMin + minutes);
    setDraft({
      ...draft,
      endTime: formatMinutesClamped(nextEnd, 0, 23 * 60 + 55),
    });
    setFormError(null);
  };

  const handleSaveDraft = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    if (!draft.title.trim()) {
      setFormError(isZh ? "写个日程名称吧" : "Please add a title");
      return;
    }
    if (parseMinutes(draft.endTime) <= parseMinutes(draft.startTime)) {
      setFormError(
        isZh ? "结束时间需要晚于开始时间" : "End time must be after start time"
      );
      return;
    }
    const payload: Omit<CalendarEvent, "id"> = {
      title: draft.title.trim(),
      date: draft.date,
      startTime: draft.startTime,
      endTime: draft.endTime,
      color: draft.color,
      meetingUrl: draft.meetingUrl.trim() || undefined,
      reminderMinutes: draft.reminderMinutes,
      repeat: draft.repeat !== "none" ? draft.repeat : undefined,
      linkedTaskIds: draft.linkedTaskIds,
      linkedNoteIds: draft.linkedNoteIds,
    };
    if (draft.id) store.updateEvent(draft.id, payload);
    else store.addEvent(payload);
    setDraft(null);
  };

  const scheduleTaskForDate = (task: TaskItem, targetDate: string) => {
    const dayEvs = eventsByDate.get(targetDate) ?? [];
    const busy = new Set(dayEvs.map((e) => Number(e.startTime.slice(0, 2))));
    let h = 10;
    for (let cand = 9; cand <= 21; cand++) {
      if (!busy.has(cand)) {
        h = cand;
        break;
      }
    }
    store.scheduleTaskToEvent(
      task,
      targetDate,
      `${String(h).padStart(2, "0")}:00`,
      `${String(Math.min(h + 1, END_HOUR)).padStart(2, "0")}:00`
    );
  };

  const weekdaysFull = isZh
    ? ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
    : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  const weekdaysMini = isZh
    ? ["一", "二", "三", "四", "五", "六", "日"]
    : ["M", "T", "W", "T", "F", "S", "S"];

  const anchorMonth = anchorDate.slice(0, 7);
  const miniMonthPrefix = miniMonthAnchor.slice(0, 7);

  const rangeSubtitle = useMemo(() => {
    if (mode === "month") return null;
    if (mode === "day") {
      const parts = formatDayHeaderParts(anchorDate, isZh);
      return isZh
        ? `${Number(anchorDate.slice(5, 7))}月${parts.dayNum}日 · ${parts.weekday}`
        : `${parts.weekday}, ${parts.monthDay}`;
    }
    const first = visibleDates[0];
    const last = visibleDates[visibleDates.length - 1];
    return `${Number(first.slice(5, 7))}/${Number(first.slice(8, 10))} – ${Number(
      last.slice(5, 7)
    )}/${Number(last.slice(8, 10))}`;
  }, [mode, anchorDate, visibleDates, isZh]);

  const draftDurationMin = draft
    ? parseMinutes(draft.endTime) - parseMinutes(draft.startTime)
    : 60;

  return (
    <div className="flex flex-col gap-4">
      {/* 顶部工具栏：左（年月标题 + 轻量导航胶囊） / 中（视图分段） / 右（待安排开关 + 新建 + 更多） */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        {/* Left: Editorial Year-Month + Light Nav Pill */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-baseline gap-2.5">
            <h1 className="tabular-nums text-[22px] font-semibold tracking-[-0.025em]">
              {formatYearMonthHeading(anchorDate, isZh)}
            </h1>
            {rangeSubtitle && (
              <span
                className="tabular-nums text-[12.5px] font-medium"
                style={{ color: "var(--as-ink-muted)" }}
              >
                {rangeSubtitle}
              </span>
            )}
          </div>

          <div
            className="inline-flex items-center rounded-full border p-0.5"
            style={{
              backgroundColor: "var(--as-surface)",
              borderColor: "var(--as-hairline)",
            }}
          >
            <button
              type="button"
              onClick={() => navigate(-1)}
              aria-label={isZh ? "上一周期" : "Previous"}
              className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-full"
            >
              <ChevronLeft className="h-4 w-4" strokeWidth={1.8} />
            </button>
            <button
              type="button"
              onClick={() => {
                setAnchorDate(today);
                setMiniMonthAnchor(`${today.slice(0, 7)}-01`);
                if (mode !== "month") {
                  window.requestAnimationFrame(() => scrollTimelineToNow(true));
                }
              }}
              className="rounded-full px-2.5 py-1 text-[12px] font-medium transition hover:bg-[var(--as-nav-hover-bg)]"
              style={{
                color:
                  anchorDate === today
                    ? "var(--as-accent)"
                    : "var(--as-ink-secondary)",
              }}
            >
              {t("calToday")}
            </button>
            <button
              type="button"
              onClick={() => navigate(1)}
              aria-label={isZh ? "下一周期" : "Next"}
              className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-full"
            >
              <ChevronRight className="h-4 w-4" strokeWidth={1.8} />
            </button>
          </div>
        </div>

        {/* Center: Smooth Segmented View Switcher */}
        <div
          className="inline-flex items-center rounded-xl border p-0.5"
          style={{
            backgroundColor: "var(--as-surface-subtle)",
            borderColor: "var(--as-hairline)",
          }}
        >
          {(
            [
              { key: "day", label: t("calDay") },
              { key: "3day", label: t("cal3Day") },
              { key: "week", label: t("calWeek") },
              { key: "month", label: t("calMonth") },
            ] as const
          ).map((item) => {
            const active = mode === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setMode(item.key)}
                style={
                  active
                    ? {
                        backgroundColor: "var(--as-surface)",
                        color: "var(--as-ink)",
                        boxShadow: "0 1px 2px rgba(0, 0, 0, 0.08)",
                      }
                    : { color: "var(--as-ink-secondary)" }
                }
                className="rounded-[9px] px-3.5 py-1 text-[12px] font-medium transition"
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Right: On-demand Unscheduled Drawer Toggle + Primary New + MoreMenu */}
        <div className="flex items-center gap-2">
          <input
            ref={icsInputRef}
            type="file"
            accept=".ics"
            onChange={handleImportIcsFile}
            className="hidden"
          />
          {icsNotice && (
            <span
              className="rounded-full px-2.5 py-1 text-[11.5px] font-medium"
              style={{
                backgroundColor: "var(--as-accent-soft)",
                color: "var(--as-accent)",
              }}
            >
              {icsNotice}
            </span>
          )}

          <button
            type="button"
            data-testid="calendar-unscheduled-toggle"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((v) => !v)}
            style={
              drawerOpen
                ? {
                    backgroundColor: "var(--as-accent-soft)",
                    borderColor: "var(--as-accent-border)",
                    color: "var(--as-accent)",
                  }
                : {
                    backgroundColor: "var(--as-surface)",
                    borderColor: "var(--as-hairline)",
                    color: "var(--as-ink-secondary)",
                  }
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-medium transition hover:border-[var(--as-border-strong)]"
          >
            <Inbox className="h-3.5 w-3.5" strokeWidth={1.8} />
            <span>{t("calUnscheduled")}</span>
            <span
              className="tabular-nums rounded-full px-1.5 py-0.2 text-[10.5px] font-semibold"
              style={{
                backgroundColor: drawerOpen
                  ? "var(--as-accent)"
                  : "var(--as-surface-subtle)",
                color: drawerOpen
                  ? "var(--as-accent-fg)"
                  : "var(--as-ink-secondary)",
              }}
            >
              {unscheduledTasks.length}
            </span>
          </button>

          <button
            type="button"
            data-testid="calendar-new-event-btn"
            title={t("calNewEvent")}
            aria-label={t("calNewEvent")}
            onClick={() => openCreate(anchorDate, 10)}
            className="as-btn-primary inline-flex h-8 items-center gap-1 rounded-xl px-3.5 text-[12px] font-medium"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
            <span>{isZh ? "新建" : "New"}</span>
          </button>

          <MoreMenu
            testId="calendar-more-menu"
            title={isZh ? "更多操作" : "More"}
            items={[
              {
                id: "import-ics",
                label: isZh ? "导入日历 (.ics)" : "Import .ics",
                icon: Upload,
                onClick: () => icsInputRef.current?.click(),
              },
              {
                id: "export-ics",
                label: isZh ? "导出日历 (.ics)" : "Export .ics",
                icon: Download,
                onClick: handleExportIcsFile,
              },
            ]}
          />
        </div>
      </div>

      {/* 主体区域：左侧迷你月历（lg+ 默认展示） + 中央宽阔日历画布 + 右侧按需展开待安排抽屉 */}
      <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start">
        {/* Left: Compact Mini Month Calendar & Today Glance (lg+) */}
        <aside
          data-testid="calendar-mini-month"
          className="hidden w-[236px] shrink-0 flex-col gap-3 lg:flex"
        >
          {/* Mini Month Card */}
          <div className="as-card rounded-2xl p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="tabular-nums pl-1 text-[13px] font-semibold tracking-[-0.01em]">
                {formatYearMonthHeading(miniMonthAnchor, isZh)}
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setMiniMonthAnchor((d) => shiftMonthISO(d, -1))
                  }
                  aria-label={isZh ? "上个月" : "Previous month"}
                  className="as-icon-btn flex h-6 w-6 items-center justify-center rounded-lg"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setMiniMonthAnchor((d) => shiftMonthISO(d, 1))
                  }
                  aria-label={isZh ? "下个月" : "Next month"}
                  className="as-icon-btn flex h-6 w-6 items-center justify-center rounded-lg"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div
              className="mb-1 grid grid-cols-7 text-center text-[10.5px] font-medium"
              style={{ color: "var(--as-ink-muted)" }}
            >
              {weekdaysMini.map((w, idx) => (
                <div key={`${w}-${idx}`} className="py-1">
                  {w}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-0.5">
              {miniMonthDates.map((iso) => {
                const inMiniMonth = iso.startsWith(miniMonthPrefix);
                const isToday = iso === today;
                const isSelected = iso === anchorDate;
                const hasEvents = (eventsByDate.get(iso)?.length ?? 0) > 0;
                const dayNum = Number(iso.slice(8, 10));

                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setAnchorDate(iso)}
                    className="group relative mx-auto flex h-7 w-7 flex-col items-center justify-center rounded-full text-[11.5px] transition"
                    style={{
                      backgroundColor: isToday
                        ? "var(--as-accent)"
                        : isSelected
                          ? "var(--as-accent-soft)"
                          : undefined,
                      color: isToday
                        ? "var(--as-accent-fg)"
                        : isSelected
                          ? "var(--as-accent)"
                          : inMiniMonth
                            ? "var(--as-ink)"
                            : "var(--as-ink-muted)",
                      opacity: inMiniMonth || isToday || isSelected ? 1 : 0.4,
                      fontWeight: isToday || isSelected ? 600 : 400,
                      boxShadow:
                        isSelected && !isToday
                          ? "inset 0 0 0 1px var(--as-accent-border)"
                          : undefined,
                    }}
                  >
                    <span className="tabular-nums leading-none">{dayNum}</span>
                    {hasEvents && (
                      <span
                        className="mt-0.5 h-1 w-1 rounded-full"
                        style={{
                          backgroundColor: isToday
                            ? "var(--as-accent-fg)"
                            : "var(--as-accent)",
                          opacity: isToday ? 0.9 : 0.85,
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Today Schedule Glance Card */}
          <div className="as-card rounded-2xl p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <CalendarDays
                  className="h-3.5 w-3.5"
                  strokeWidth={1.8}
                  style={{ color: "var(--as-accent)" }}
                />
                <span className="text-[12.5px] font-semibold">
                  {isZh ? "今日概览" : "Today"}
                </span>
              </div>
              <span
                className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: "var(--as-accent-soft)",
                  color: "var(--as-accent)",
                }}
              >
                {isZh ? `${todayEvents.length} 项日程` : `${todayEvents.length} events`}
              </span>
            </div>

            {nextTodayEvent ? (
              <button
                type="button"
                onClick={() => {
                  setAnchorDate(today);
                  openEdit(nextTodayEvent);
                }}
                className="mt-2.5 flex w-full items-start gap-2 rounded-xl p-2 text-left transition hover:bg-[var(--as-nav-hover-bg)]"
                style={{
                  backgroundColor: "var(--as-surface-subtle)",
                }}
              >
                <span
                  className="mt-1 h-2 w-2 shrink-0 rounded-full"
                  style={{
                    backgroundColor:
                      (COLOR_STYLES[nextTodayEvent.color] ?? COLOR_STYLES.indigo)
                        .dot,
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium">
                    {nextTodayEvent.title}
                  </div>
                  <div
                    className="tabular-nums mt-0.5 text-[11px]"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    {nextTodayEvent.startTime} – {nextTodayEvent.endTime}
                  </div>
                </div>
              </button>
            ) : (
              <p
                className="mt-2.5 text-[11.5px] leading-relaxed"
                style={{ color: "var(--as-ink-muted)" }}
              >
                {isZh
                  ? "今天还没有日程，留给专注或休息吧。"
                  : "Your day is wide open."}
              </p>
            )}

            {unscheduledTasks.length > 0 && !drawerOpen && (
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="mt-2.5 flex w-full items-center justify-between rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium transition hover:border-[var(--as-accent-border)] hover:text-[var(--as-accent)]"
                style={{
                  borderColor: "var(--as-hairline)",
                  color: "var(--as-ink-secondary)",
                }}
              >
                <span>
                  {isZh
                    ? `还有 ${unscheduledTasks.length} 条待安排`
                    : `${unscheduledTasks.length} unscheduled`}
                </span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </aside>

        {/* Center: Spacious Primary Calendar Canvas */}
        <div className="as-card min-w-0 flex-1 overflow-hidden rounded-2xl">
          {mode === "month" ? (
            <div>
              {/* Month Weekday Header */}
              <div
                className="grid grid-cols-7 border-b text-center text-[11.5px] font-medium"
                style={{
                  borderColor: "var(--as-hairline)",
                  backgroundColor: "var(--as-surface-subtle)",
                  color: "var(--as-ink-muted)",
                }}
              >
                {weekdaysFull.map((w) => (
                  <div key={w} className="py-2.5">
                    {w}
                  </div>
                ))}
              </div>

              {/* Month Grid */}
              <div className="grid grid-cols-7">
                {visibleDates.map((iso, idx) => {
                  const inMonth = iso.startsWith(anchorMonth);
                  const isToday = iso === today;
                  const isSelected = iso === anchorDate;
                  const isDropTarget = hoverMonthDay === iso;
                  const evs = eventsByDate.get(iso) ?? [];
                  const overflowCount = Math.max(0, evs.length - 3);
                  const isLastCol = (idx + 1) % 7 === 0;

                  return (
                    <div
                      key={iso}
                      onClick={() => {
                        setAnchorDate(iso);
                        openCreate(iso, 10);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (hoverMonthDay !== iso) setHoverMonthDay(iso);
                      }}
                      onDragLeave={() => {
                        if (hoverMonthDay === iso) setHoverMonthDay(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropOnMonthDay(
                          iso,
                          e.dataTransfer.getData("text/plain")
                        );
                      }}
                      className={`group min-h-[118px] cursor-pointer border-b p-2 transition ${
                        isLastCol ? "" : "border-r"
                      }`}
                      style={{
                        borderColor: "var(--as-hairline)",
                        backgroundColor: isDropTarget
                          ? "var(--as-accent-soft)"
                          : isToday
                            ? "color-mix(in oklab, var(--as-accent) 6.5%, var(--as-surface))"
                            : isSelected
                              ? "color-mix(in oklab, var(--as-ink) 2.5%, var(--as-surface))"
                              : undefined,
                        boxShadow: isToday
                          ? "inset 0 2px 0 0 var(--as-accent)"
                          : undefined,
                        opacity: inMonth ? 1 : 0.45,
                      }}
                    >
                      <div className="mb-1.5 flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="tabular-nums inline-flex h-6 w-6 items-center justify-center rounded-full text-[12px] font-semibold transition"
                            style={
                              isToday
                                ? {
                                    backgroundColor: "var(--as-accent)",
                                    color: "var(--as-accent-fg)",
                                  }
                                : isSelected
                                  ? {
                                      backgroundColor: "var(--as-accent-soft)",
                                      color: "var(--as-accent)",
                                    }
                                  : { color: "var(--as-ink)" }
                            }
                          >
                            {Number(iso.slice(8, 10))}
                          </span>
                          {isToday && (
                            <span
                              className="text-[10.5px] font-semibold"
                              style={{ color: "var(--as-accent)" }}
                            >
                              {t("today")}
                            </span>
                          )}
                        </div>
                        <span
                          className="rounded-md p-0.5 opacity-0 transition group-hover:opacity-70"
                          style={{ color: "var(--as-ink-muted)" }}
                        >
                          <Plus className="h-3 w-3" />
                        </span>
                      </div>

                      <div className="space-y-1">
                        {evs.slice(0, 3).map((ev) => {
                          const st = COLOR_STYLES[ev.color] ?? COLOR_STYLES.indigo;
                          const masterEv =
                            workspace.events.find((x) => x.id === ev.sourceEventId) ?? ev;
                          return (
                            <button
                              key={ev.id}
                              type="button"
                              draggable
                              onDragStart={(e) => {
                                e.stopPropagation();
                                e.dataTransfer.effectAllowed = "move";
                                e.dataTransfer.setData(
                                  "text/plain",
                                  JSON.stringify({ kind: "event", id: ev.sourceEventId })
                                );
                                setDragPayload({ kind: "event", event: masterEv });
                              }}
                              onDragEnd={() => {
                                setDragPayload(null);
                                setHoverMonthDay(null);
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                openEdit(ev);
                              }}
                              className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[11px] font-medium transition hover:brightness-[0.96]"
                              style={{
                                backgroundColor: st.bg,
                                borderLeft: `2.5px solid ${st.dot}`,
                              }}
                            >
                              <span
                                className="tabular-nums hidden shrink-0 text-[10px] sm:inline"
                                style={{ color: "var(--as-ink-secondary)" }}
                              >
                                {ev.startTime}
                              </span>
                              <span className="truncate">{ev.title}</span>
                              {ev.repeat && ev.repeat !== "none" && (
                                <Repeat
                                  className="ml-auto h-2.5 w-2.5 shrink-0 opacity-70"
                                  strokeWidth={1.8}
                                />
                              )}
                            </button>
                          );
                        })}

                        {overflowCount > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAnchorDate(iso);
                              setMode("day");
                            }}
                            className="w-full rounded-md px-1.5 py-0.5 text-left text-[11px] font-semibold transition hover:bg-[var(--as-nav-hover-bg)]"
                            style={{ color: "var(--as-accent)" }}
                          >
                            {isZh
                              ? `+${overflowCount} 项`
                              : `+${overflowCount} more`}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div
                className={
                  mode === "week"
                    ? "min-w-[640px]"
                    : mode === "3day"
                      ? "min-w-[440px]"
                      : "min-w-[320px]"
                }
              >
                {/* Sticky Day Column Headers */}
                <div
                  className="grid border-b"
                  style={{
                    borderColor: "var(--as-hairline)",
                    backgroundColor:
                      "color-mix(in oklab, var(--as-surface-subtle) 65%, var(--as-surface))",
                    gridTemplateColumns: `64px repeat(${visibleDates.length}, minmax(0, 1fr))`,
                  }}
                >
                  <div
                    className="flex items-center justify-center border-r py-3 text-[11px] font-medium"
                    style={{
                      borderColor: "var(--as-hairline)",
                      color: "var(--as-ink-muted)",
                    }}
                  >
                    {t("calTime")}
                  </div>

                  {visibleDates.map((iso) => {
                    const isToday = iso === today;
                    const isAnchor = iso === anchorDate;
                    const { weekday, dayNum } = formatDayHeaderParts(iso, isZh);
                    const dayCount = eventsByDate.get(iso)?.length ?? 0;

                    return (
                      <button
                        key={iso}
                        type="button"
                        onClick={() => setAnchorDate(iso)}
                        style={{
                          borderColor: "var(--as-hairline)",
                          backgroundColor: isToday
                            ? "color-mix(in oklab, var(--as-accent) 7%, transparent)"
                            : undefined,
                        }}
                        className="relative flex flex-col items-center justify-center gap-0.5 border-r py-2.5 transition last:border-r-0 hover:bg-[var(--as-nav-hover-bg)]"
                      >
                        <span
                          className="text-[11px] font-medium"
                          style={{
                            color: isToday
                              ? "var(--as-accent)"
                              : "var(--as-ink-muted)",
                          }}
                        >
                          {weekday}
                        </span>
                        <div className="flex items-center gap-1">
                          <span
                            className="tabular-nums inline-flex h-7 w-7 items-center justify-center rounded-full text-[13.5px] font-semibold transition"
                            style={
                              isToday
                                ? {
                                    backgroundColor: "var(--as-accent)",
                                    color: "var(--as-accent-fg)",
                                  }
                                : isAnchor
                                  ? {
                                      backgroundColor: "var(--as-accent-soft)",
                                      color: "var(--as-accent)",
                                    }
                                  : { color: "var(--as-ink)" }
                            }
                          >
                            {dayNum}
                          </span>
                          {dayCount > 0 && mode === "day" && (
                            <span
                              className="tabular-nums rounded-full px-1.5 py-0.5 text-[10.5px] font-medium"
                              style={{
                                backgroundColor: "var(--as-surface-subtle)",
                                color: "var(--as-ink-secondary)",
                              }}
                            >
                              {isZh ? `${dayCount} 项` : `${dayCount}`}
                            </span>
                          )}
                        </div>
                        {isToday && (
                          <span
                            className="absolute inset-x-0 bottom-0 h-[2px]"
                            style={{ backgroundColor: "var(--as-accent)" }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Full 06:00 - 23:00 Scrollable Timeline Canvas */}
                <div
                  ref={timelineScrollRef}
                  className="h-[calc(100vh-204px)] min-h-[540px] overflow-y-auto"
                >
                  <div
                    className="grid"
                    style={{
                      gridTemplateColumns: `64px repeat(${visibleDates.length}, minmax(0, 1fr))`,
                    }}
                  >
                    {/* Left Time Ruler + Live Time Pill */}
                    <div
                      className="relative border-r select-none"
                      style={{
                        height: `${HOURS.length * HOUR_HEIGHT}px`,
                        borderColor: "var(--as-hairline)",
                      }}
                    >
                      {HOURS.map((h, idx) => {
                        const y = idx * HOUR_HEIGHT;
                        const collidesWithNow =
                          todayVisibleInTimeline &&
                          showNowInRange &&
                          Math.abs(y - nowTopPx) < 15;
                        return (
                          <div
                            key={h}
                            className="tabular-nums absolute inset-x-0 flex justify-end pr-2.5 text-[11px] font-medium transition-opacity"
                            style={{
                              top: `${idx === 0 ? 4 : y - 7}px`,
                              color: "var(--as-ink-muted)",
                              opacity: collidesWithNow ? 0 : 0.85,
                            }}
                          >
                            {String(h).padStart(2, "0")}:00
                          </div>
                        );
                      })}

                      {/* Live Current Time Pill beside ruler */}
                      {todayVisibleInTimeline && showNowInRange && (
                        <div
                          className="tabular-nums pointer-events-none absolute right-1.5 z-30 -translate-y-1/2 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none shadow-xs"
                          style={{
                            top: `${Math.max(
                              10,
                              Math.min(HOURS.length * HOUR_HEIGHT - 10, nowTopPx)
                            )}px`,
                            backgroundColor: "var(--as-warm)",
                            color: "#ffffff",
                          }}
                        >
                          {nowHHMM}
                        </div>
                      )}
                    </div>

                    {/* Day Columns */}
                    {visibleDates.map((iso) => {
                      const positionedEvents = positionedByDate.get(iso) ?? [];
                      const isTodayCol = iso === today;

                      return (
                        <div
                          key={iso}
                          className="relative border-r last:border-r-0"
                          style={{
                            height: `${HOURS.length * HOUR_HEIGHT}px`,
                            borderColor: "var(--as-hairline)",
                            backgroundColor: isTodayCol
                              ? "color-mix(in oklab, var(--as-accent) 3.5%, transparent)"
                              : undefined,
                          }}
                        >
                          {/* Hour & Half-Hour Interactive Slots */}
                          {HOURS.map((h, idx) => {
                            const isHover =
                              hoverSlot?.date === iso && hoverSlot?.hour === h;
                            return (
                              <div
                                key={h}
                                data-testid={`cal-slot-${iso}-${h}`}
                                onClick={() => openCreate(iso, h)}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = "move";
                                  if (!isHover) setHoverSlot({ date: iso, hour: h });
                                }}
                                onDragLeave={() => {
                                  if (isHover) setHoverSlot(null);
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  handleDropOnSlot(
                                    iso,
                                    h,
                                    e.dataTransfer.getData("text/plain")
                                  );
                                }}
                                className="group/slot absolute inset-x-0 cursor-pointer border-b transition-colors hover:bg-[var(--as-nav-hover-bg)]"
                                style={{
                                  top: `${idx * HOUR_HEIGHT}px`,
                                  height: `${HOUR_HEIGHT}px`,
                                  borderColor: "var(--as-hairline)",
                                  backgroundColor: isHover
                                    ? "var(--as-accent-soft)"
                                    : undefined,
                                  boxShadow: isHover
                                    ? "inset 0 0 0 1.5px var(--as-accent-border)"
                                    : undefined,
                                }}
                              >
                                {/* Subtle half-hour hairline guide */}
                                <div
                                  className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed opacity-35"
                                  style={{ borderColor: "var(--as-hairline)" }}
                                />
                                {/* Soft hover time hint */}
                                <span
                                  className="tabular-nums pointer-events-none absolute top-1 left-1.5 text-[10px] font-medium opacity-0 transition group-hover/slot:opacity-65"
                                  style={{ color: "var(--as-ink-muted)" }}
                                >
                                  + {String(h).padStart(2, "0")}:00
                                </span>
                              </div>
                            );
                          })}

                          {/* Live Current Time Line across Today column */}
                          {isTodayCol && showNowInRange && (
                            <div
                              className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                              style={{ top: `${nowTopPx}px` }}
                            >
                              <span
                                className="-ml-[4.5px] h-[9px] w-[9px] shrink-0 rounded-full ring-2 ring-[var(--as-surface)]"
                                style={{ backgroundColor: "var(--as-warm)" }}
                              />
                              <div
                                className="h-[1.5px] flex-1"
                                style={{ backgroundColor: "var(--as-warm)" }}
                              />
                            </div>
                          )}

                          {/* Non-overlapping Side-by-Side Event Cards */}
                          {positionedEvents.map((pe) => {
                            const ev = pe.event;
                            const masterEv =
                              workspace.events.find((x) => x.id === ev.sourceEventId) ?? ev;
                            const st = COLOR_STYLES[ev.color] ?? COLOR_STYLES.indigo;
                            const isCompact = pe.heightPx < 44;
                            const isNarrow = pe.colCount >= 3;

                            return (
                              <div
                                key={ev.id}
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.effectAllowed = "move";
                                  e.dataTransfer.setData(
                                    "text/plain",
                                    JSON.stringify({ kind: "event", id: ev.sourceEventId })
                                  );
                                  setDragPayload({ kind: "event", event: masterEv });
                                }}
                                onDragEnd={() => {
                                  setDragPayload(null);
                                  setHoverSlot(null);
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEdit(ev);
                                }}
                                style={{
                                  top: `${pe.topPx + 1.5}px`,
                                  height: `${pe.heightPx}px`,
                                  left: `calc(${pe.leftPct}% + 3px)`,
                                  width: `calc(${pe.widthPct}% - 6px)`,
                                  backgroundColor: st.bg,
                                  border: `1px solid ${st.border}`,
                                  borderLeft: `3px solid ${st.dot}`,
                                }}
                                className="group absolute z-10 flex cursor-grab flex-col justify-between overflow-hidden rounded-[9px] px-2 py-1 text-[11.5px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:z-20 hover:brightness-[0.98] active:cursor-grabbing"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-start justify-between gap-1">
                                    <span
                                      className={`font-semibold leading-snug ${
                                        pe.heightPx >= 52 ? "line-clamp-2" : "truncate"
                                      }`}
                                    >
                                      {ev.title}
                                    </span>
                                    {ev.meetingUrl && !isNarrow && (
                                      <a
                                        href={ev.meetingUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        title={t("joinMeeting")}
                                        onClick={(e) => e.stopPropagation()}
                                        className="shrink-0 rounded p-0.5 transition hover:bg-[var(--as-surface)]"
                                        style={{ color: st.dot }}
                                      >
                                        <ExternalLink className="h-3 w-3" />
                                      </a>
                                    )}
                                  </div>

                                  {!isCompact && (
                                    <div
                                      className="tabular-nums mt-0.5 flex items-center gap-1 truncate text-[10.5px] leading-tight"
                                      style={{ color: "var(--as-ink-secondary)" }}
                                    >
                                      <span>
                                        {ev.startTime}–{ev.endTime}
                                      </span>
                                      {ev.repeat && ev.repeat !== "none" && (
                                        <Repeat
                                          className="h-2.5 w-2.5 shrink-0 opacity-75"
                                          strokeWidth={1.8}
                                        />
                                      )}
                                    </div>
                                  )}
                                </div>

                                {pe.heightPx >= 56 &&
                                  !isNarrow &&
                                  (ev.linkedTaskIds.length > 0 ||
                                    ev.linkedNoteIds.length > 0 ||
                                    Boolean(ev.external)) && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                                      {ev.external && (
                                        <a
                                          href={ev.external.url || "#"}
                                          target="_blank"
                                          rel="noreferrer"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            if (!ev.external?.url) e.preventDefault();
                                          }}
                                          className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium transition hover:opacity-80"
                                          style={{
                                            backgroundColor: "var(--as-surface)",
                                            color: st.dot,
                                          }}
                                        >
                                          <span>
                                            {ev.external.label ?? ev.external.provider}
                                          </span>
                                          {ev.external.url && <span>↗</span>}
                                        </a>
                                      )}
                                      {ev.linkedTaskIds.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onNavigate("tasks");
                                          }}
                                          className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium transition hover:opacity-80"
                                          style={{
                                            backgroundColor: "var(--as-surface)",
                                            color: "var(--as-ink-secondary)",
                                          }}
                                        >
                                          <ListTodo className="h-2.5 w-2.5" />
                                          <span>{ev.linkedTaskIds.length}</span>
                                        </button>
                                      )}
                                      {ev.linkedNoteIds.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onOpenNote(ev.linkedNoteIds[0]);
                                          }}
                                          className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium transition hover:opacity-80"
                                          style={{
                                            backgroundColor: "var(--as-surface)",
                                            color: "var(--as-accent)",
                                          }}
                                        >
                                          <FileText className="h-2.5 w-2.5" />
                                          <span>{ev.linkedNoteIds.length}</span>
                                        </button>
                                      )}
                                    </div>
                                  )}

                                {/* Bottom Drag-to-Resize Duration Handle */}
                                <div
                                  title={
                                    isZh ? "上下拖动调整时长" : "Drag to resize"
                                  }
                                  onMouseDown={(e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    setResizing({
                                      eventId: ev.sourceEventId,
                                      startY: e.clientY,
                                      startMin: pe.startMin,
                                      origEndMin: pe.endMin,
                                    });
                                  }}
                                  className="absolute inset-x-2 bottom-0 flex h-2.5 cursor-ns-resize items-end justify-center pb-0.5 opacity-0 transition group-hover:opacity-100"
                                >
                                  <div
                                    className="h-[3px] w-7 rounded-full opacity-75"
                                    style={{ backgroundColor: st.dot }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: On-Demand Collapsible Unscheduled Tasks Drawer */}
        {drawerOpen && (
          <aside
            data-testid="calendar-unscheduled-drawer"
            className="as-card flex w-full shrink-0 flex-col rounded-2xl p-4 lg:w-[268px]"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h3 className="text-[13.5px] font-semibold">
                  {t("calUnscheduled")}
                </h3>
                <span
                  className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--as-surface-subtle)",
                    color: "var(--as-ink-secondary)",
                  }}
                >
                  {unscheduledTasks.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label={isZh ? "收起待安排" : "Close drawer"}
                className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-lg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <p
              className="mb-3 text-[11.5px] leading-relaxed"
              style={{ color: "var(--as-ink-muted)" }}
            >
              {isZh
                ? "拖到左侧任意时间格，或点一下排进当前日期。"
                : "Drag onto any time slot, or click to schedule."}
            </p>

            {unscheduledTasks.length === 0 ? (
              <div
                className="flex flex-col items-center justify-center rounded-xl py-10 text-center text-[12px]"
                style={{
                  backgroundColor: "var(--as-surface-subtle)",
                  color: "var(--as-ink-muted)",
                }}
              >
                <span>{isZh ? "待办都已安排妥当" : "All caught up"}</span>
              </div>
            ) : (
              <div className="max-h-[calc(100vh-300px)] space-y-2 overflow-y-auto pr-0.5">
                {unscheduledTasks.map((task) => {
                  const prioColor =
                    task.priority === "high"
                      ? "var(--as-warm)"
                      : task.priority === "medium"
                        ? "var(--as-ochre)"
                        : "var(--as-ink-muted)";

                  return (
                    <div
                      key={task.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData(
                          "text/plain",
                          JSON.stringify({ kind: "task", id: task.id })
                        );
                        setDragPayload({ kind: "task", task });
                      }}
                      onDragEnd={() => {
                        setDragPayload(null);
                        setHoverSlot(null);
                        setHoverMonthDay(null);
                      }}
                      className="group cursor-grab rounded-xl border p-2.5 text-[12px] transition hover:border-[var(--as-accent-border)] hover:bg-[var(--as-nav-hover-bg)] active:cursor-grabbing"
                      style={{ borderColor: "var(--as-hairline)" }}
                    >
                      <div className="flex items-start gap-2">
                        <span
                          className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: prioColor }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-medium leading-snug">
                            {task.title}
                          </div>
                          {task.scheduledTime && (
                            <div
                              className="tabular-nums mt-0.5 text-[10.5px]"
                              style={{ color: "var(--as-ink-muted)" }}
                            >
                              {task.dueDate ? `${task.dueDate.slice(5)} ` : ""}
                              {task.scheduledTime}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="mt-2 flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => scheduleTaskForDate(task, anchorDate)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition hover:opacity-90"
                          style={{
                            backgroundColor: "var(--as-accent-soft)",
                            color: "var(--as-accent)",
                          }}
                        >
                          <CalendarPlus className="h-3 w-3" />
                          <span>{t("calScheduleCurrent")}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* 直觉化新建 / 编辑日程弹窗 */}
      {draft && (
        <div
          onClick={() => setDraft(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
        >
          <form
            data-testid="calendar-event-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveDraft}
            className="as-card w-full max-w-[468px] overflow-hidden rounded-2xl"
            style={{ boxShadow: "var(--as-shadow-float)" }}
          >
            {/* Top Frameless Title + Close */}
            <div
              className="flex items-start gap-3 border-b px-5 pt-5 pb-4"
              style={{ borderColor: "var(--as-hairline)" }}
            >
              <span
                className="mt-2 h-3 w-3 shrink-0 rounded-full transition-colors"
                style={{ backgroundColor: COLOR_STYLES[draft.color].dot }}
              />
              <div className="min-w-0 flex-1">
                <input
                  autoFocus
                  value={draft.title}
                  onChange={(e) => {
                    setDraft({ ...draft, title: e.target.value });
                    if (formError) setFormError(null);
                  }}
                  placeholder={
                    isZh ? "写下日程名称..." : "Add event title..."
                  }
                  className="w-full bg-transparent text-[18px] font-semibold tracking-[-0.02em] outline-none placeholder:font-normal placeholder:text-[var(--as-ink-muted)]"
                />
                {/* Soft Color Dots */}
                <div className="mt-2.5 flex items-center gap-2">
                  {(["indigo", "emerald", "amber", "rose"] as EventColor[]).map(
                    (c) => {
                      const active = draft.color === c;
                      return (
                        <button
                          key={c}
                          type="button"
                          title={
                            isZh
                              ? COLOR_STYLES[c].labelZh
                              : COLOR_STYLES[c].labelEn
                          }
                          aria-label={
                            isZh
                              ? COLOR_STYLES[c].labelZh
                              : COLOR_STYLES[c].labelEn
                          }
                          onClick={() => setDraft({ ...draft, color: c })}
                          className="flex h-5 w-5 items-center justify-center rounded-full transition-transform hover:scale-110"
                          style={{
                            backgroundColor: COLOR_STYLES[c].dot,
                            boxShadow: active
                              ? "0 0 0 2px var(--as-surface), 0 0 0 3.5px var(--as-ink)"
                              : undefined,
                          }}
                        >
                          {active && (
                            <Check className="h-3 w-3 text-white" strokeWidth={3} />
                          )}
                        </button>
                      );
                    }
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDraft(null)}
                aria-label={t("cancel")}
                className="as-icon-btn -mt-1 -mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 px-5 py-4 text-[12.5px]">
              {formError && (
                <div
                  className="rounded-xl px-3 py-2 text-[12px] font-medium"
                  style={{
                    backgroundColor: "var(--as-warm-soft)",
                    color: "var(--as-warm)",
                  }}
                >
                  {formError}
                </div>
              )}

              {/* Date + Start/End Time */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[138px] flex-1">
                    <input
                      type="date"
                      aria-label={t("calDate")}
                      value={draft.date}
                      onChange={(e) =>
                        setDraft({ ...draft, date: e.target.value })
                      }
                      className="as-input tabular-nums w-full rounded-xl px-3 py-2 text-[12.5px]"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="time"
                      aria-label={t("calStart")}
                      value={draft.startTime}
                      onChange={(e) => handleStartTimeChange(e.target.value)}
                      className="as-input tabular-nums rounded-xl px-2.5 py-2 text-[12.5px]"
                    />
                    <span style={{ color: "var(--as-ink-muted)" }}>–</span>
                    <input
                      type="time"
                      aria-label={t("calEnd")}
                      value={draft.endTime}
                      onChange={(e) => {
                        setDraft({ ...draft, endTime: e.target.value });
                        if (formError) setFormError(null);
                      }}
                      className="as-input tabular-nums rounded-xl px-2.5 py-2 text-[12.5px]"
                    />
                  </div>
                </div>

                {/* One-Click Duration Quick Capsules */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Clock
                    className="mr-0.5 h-3.5 w-3.5"
                    strokeWidth={1.7}
                    style={{ color: "var(--as-ink-muted)" }}
                  />
                  {DURATION_PRESETS.map((mins) => {
                    const active = draftDurationMin === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => applyDurationPreset(mins)}
                        style={
                          active
                            ? {
                                backgroundColor: "var(--as-accent-soft)",
                                borderColor: "var(--as-accent-border)",
                                color: "var(--as-accent)",
                              }
                            : {
                                backgroundColor: "var(--as-surface-subtle)",
                                borderColor: "transparent",
                                color: "var(--as-ink-secondary)",
                              }
                        }
                        className="rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition hover:border-[var(--as-border-strong)]"
                      >
                        {formatDurationLabel(mins, isZh)}
                      </button>
                    );
                  })}
                </div>
                {/* One-Click Reminder Lead-Time Capsules */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Bell
                    className="mr-0.5 h-3.5 w-3.5"
                    strokeWidth={1.7}
                    style={{ color: "var(--as-ink-muted)" }}
                  />
                  {(
                    [
                      {
                        val: undefined as number | null | undefined,
                        label: isZh
                          ? `默认(${store.settings.reminders?.eventMinutesBefore ?? 10}分)`
                          : `Default (${store.settings.reminders?.eventMinutesBefore ?? 10}m)`,
                      },
                      { val: -1, label: isZh ? "不提醒" : "Off" },
                      { val: 0, label: isZh ? "准时" : "At time" },
                      { val: 5, label: isZh ? "5分" : "5m" },
                      { val: 10, label: isZh ? "10分" : "10m" },
                      { val: 30, label: isZh ? "30分" : "30m" },
                    ] as const
                  ).map((opt) => {
                    const normalizedDraft =
                      draft.reminderMinutes === null ? -1 : draft.reminderMinutes;
                    const active = normalizedDraft === opt.val;
                    return (
                      <button
                        key={String(opt.val)}
                        type="button"
                        onClick={() =>
                          setDraft({ ...draft, reminderMinutes: opt.val })
                        }
                        style={
                          active
                            ? {
                                backgroundColor: "var(--as-accent-soft)",
                                borderColor: "var(--as-accent-border)",
                                color: "var(--as-accent)",
                              }
                            : {
                                backgroundColor: "var(--as-surface-subtle)",
                                borderColor: "transparent",
                                color: "var(--as-ink-secondary)",
                              }
                        }
                        className="rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition hover:border-[var(--as-border-strong)]"
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                {/* One-Click Repeat Recurrence Capsules */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Repeat
                    className="mr-0.5 h-3.5 w-3.5"
                    strokeWidth={1.7}
                    style={{ color: "var(--as-ink-muted)" }}
                  />
                  {REPEAT_OPTIONS.map((rule) => {
                    const active = draft.repeat === rule;
                    return (
                      <button
                        key={rule}
                        type="button"
                        data-testid={`cal-repeat-${rule}`}
                        onClick={() => setDraft({ ...draft, repeat: rule })}
                        style={
                          active
                            ? {
                                backgroundColor: "var(--as-accent-soft)",
                                borderColor: "var(--as-accent-border)",
                                color: "var(--as-accent)",
                              }
                            : {
                                backgroundColor: "var(--as-surface-subtle)",
                                borderColor: "transparent",
                                color: "var(--as-ink-secondary)",
                              }
                        }
                        className="rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition hover:border-[var(--as-border-strong)]"
                      >
                        {formatRepeatLabel(rule, locale)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Meeting URL */}
              <div className="relative flex items-center">
                <Link2
                  className="pointer-events-none absolute left-3 h-3.5 w-3.5"
                  strokeWidth={1.8}
                  style={{ color: "var(--as-ink-muted)" }}
                />
                <input
                  value={draft.meetingUrl}
                  onChange={(e) =>
                    setDraft({ ...draft, meetingUrl: e.target.value })
                  }
                  placeholder={t("calMeetingUrl")}
                  className="as-input w-full rounded-xl py-2 pr-3 pl-8 text-[12.5px]"
                />
              </div>

              {/* Collapsible Linked Tasks & Notes */}
              <div
                className="overflow-hidden rounded-xl border"
                style={{ borderColor: "var(--as-hairline)" }}
              >
                <button
                  type="button"
                  onClick={() => setLinksExpanded((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] font-medium transition hover:bg-[var(--as-nav-hover-bg)]"
                  style={{ color: "var(--as-ink-secondary)" }}
                >
                  <span className="flex items-center gap-2">
                    <span>
                      {isZh ? "关联任务与笔记" : "Linked tasks & notes"}
                    </span>
                    {(draft.linkedTaskIds.length > 0 ||
                      draft.linkedNoteIds.length > 0) && (
                      <span
                        className="tabular-nums rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                        style={{
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent)",
                        }}
                      >
                        {draft.linkedTaskIds.length + draft.linkedNoteIds.length}
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${
                      linksExpanded ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {linksExpanded && (
                  <div
                    className="grid grid-cols-1 gap-3 border-t p-3 sm:grid-cols-2"
                    style={{
                      borderColor: "var(--as-hairline)",
                      backgroundColor: "var(--as-surface-subtle)",
                    }}
                  >
                    <div className="max-h-32 overflow-y-auto pr-1">
                      <div
                        className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold"
                        style={{ color: "var(--as-ink-muted)" }}
                      >
                        <ListTodo className="h-3 w-3" />
                        <span>{t("calLinkTasks")}</span>
                      </div>
                      {workspace.tasks.length === 0 ? (
                        <div
                          className="text-[11px]"
                          style={{ color: "var(--as-ink-muted)" }}
                        >
                          {isZh ? "暂无任务" : "No tasks"}
                        </div>
                      ) : (
                        workspace.tasks.map((task) => {
                          const checked = draft.linkedTaskIds.includes(task.id);
                          return (
                            <label
                              key={task.id}
                              className="flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-[11.5px] hover:bg-[var(--as-surface)]"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setDraft({
                                    ...draft,
                                    linkedTaskIds: checked
                                      ? draft.linkedTaskIds.filter(
                                          (id) => id !== task.id
                                        )
                                      : [...draft.linkedTaskIds, task.id],
                                  })
                                }
                                className="accent-[var(--as-accent)]"
                              />
                              <span className="truncate">{task.title}</span>
                            </label>
                          );
                        })
                      )}
                    </div>

                    <div className="max-h-32 overflow-y-auto pr-1">
                      <div
                        className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold"
                        style={{ color: "var(--as-ink-muted)" }}
                      >
                        <FileText className="h-3 w-3" />
                        <span>{t("calLinkNotes")}</span>
                      </div>
                      {workspace.notes.length === 0 ? (
                        <div
                          className="text-[11px]"
                          style={{ color: "var(--as-ink-muted)" }}
                        >
                          {isZh ? "暂无笔记" : "No notes"}
                        </div>
                      ) : (
                        workspace.notes.map((n) => {
                          const checked = draft.linkedNoteIds.includes(n.id);
                          return (
                            <label
                              key={n.id}
                              className="flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-[11.5px] hover:bg-[var(--as-surface)]"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setDraft({
                                    ...draft,
                                    linkedNoteIds: checked
                                      ? draft.linkedNoteIds.filter(
                                          (id) => id !== n.id
                                        )
                                      : [...draft.linkedNoteIds, n.id],
                                  })
                                }
                                className="accent-[var(--as-accent)]"
                              />
                              <span className="truncate">
                                {n.icon} {n.title}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div
              className="flex items-center justify-between border-t px-5 py-3.5"
              style={{
                borderColor: "var(--as-hairline)",
                backgroundColor:
                  "color-mix(in oklab, var(--as-surface-subtle) 55%, var(--as-surface))",
              }}
            >
              <div>
                {draft.id && (
                  <button
                    type="button"
                    onClick={() => {
                      store.deleteEvent(draft.id!);
                      setDraft(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[12px] font-medium transition hover:opacity-85"
                    style={{
                      backgroundColor: "var(--as-warm-soft)",
                      color: "var(--as-warm)",
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{t("delete")}</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-[12px] font-medium"
                >
                  {t("cancel")}
                </button>
                <button
                  type="submit"
                  className="as-btn-primary rounded-xl px-4 py-1.5 text-[12px] font-medium"
                >
                  {t("save")}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
