import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowsClockwise, ArrowSquareOut, Bell, Broadcast, CalendarPlus, CaretDown, CaretLeft, CaretRight, Check, CheckSquare,
  Clock, DownloadSimple, LinkSimple, Notebook, Plus, Repeat, Trash, Tray, UploadSimple, X,
} from "@phosphor-icons/react";
import { exportEventsToICS, parseICSFile } from "@shared/api/tauriBridge";
import { MoreMenu } from "@shared/components/MoreMenu";
import { EVENT_TONES, ModalShell, pillStyle } from "@shared/components/UiPrimitives";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { CalendarEvent, CalendarSubscription, EventColor, NavTab, RepeatRule, TaskItem } from "@shared/types/workspace";
import { END_HOUR, formatMinutesClamped, HOUR_HEIGHT, layoutDayEvents, parseMinutes, START_HOUR, type PositionedEvent } from "@shared/utils/calendarLayout";
import { addDaysISO, formatDateISO, getTodayISO, getWeekDates } from "@shared/utils/date";
import { eventOccursOnDate, expandEventsForDates, formatRepeatLabel, REPEAT_OPTIONS, selectUnscheduledTasks, type ExpandedCalendarEvent } from "@shared/utils/recurrence";

type ViewMode = "day" | "3day" | "week" | "month";
const HOURS = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);
const DURATION_PRESETS = [30, 60, 90, 120] as const;

const shiftMonthISO = (iso: string, delta: number) => {
  const [y, m] = iso.split("-").map(Number);
  return formatDateISO(new Date(y, m - 1 + delta, 1));
};

const buildMonthGrid = (anchorISO: string, fixedRows?: 6): string[] => {
  const [y, m] = anchorISO.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const last = new Date(y, m, 0);
  const startDay = first.getDay() === 0 ? 6 : first.getDay() - 1;
  const count = fixedRows === 6 ? 42 : startDay + last.getDate() > 35 ? 42 : 35;
  const startDate = new Date(y, m - 1, 1 - startDay);
  return Array.from({ length: count }, (_, i) => {
    const cur = new Date(startDate);
    cur.setDate(startDate.getDate() + i);
    return formatDateISO(cur);
  });
};

const formatYM = (iso: string, isZh: boolean) => {
  const [y, m] = iso.split("-").map(Number);
  return isZh ? `${y} 年 ${m} 月` : new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
};

const formatDayParts = (iso: string, isZh: boolean) => {
  const [y, m, d] = iso.split("-").map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  return { weekday: (isZh ? ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] : ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"])[dow], dayNum: d, monthDay: `${m}/${d}` };
};

const formatDur = (mins: number, isZh: boolean) =>
  mins === 30 ? (isZh ? "30分" : "30m") : mins === 60 ? (isZh ? "1小时" : "1h") : mins === 90 ? (isZh ? "1.5小时" : "1.5h") : (isZh ? "2小时" : "2h");

interface EventDraft {
  id?: string; title: string; date: string; startTime: string; endTime: string;
  color: EventColor; meetingUrl: string; reminderMinutes?: number | null;
  repeat: RepeatRule; linkedTaskIds: string[]; linkedNoteIds: string[];
}

export function CalendarView({ store, onOpenNote, onNavigate }: { store: WorkspaceStore; onOpenNote: (id: string) => void; onNavigate: (tab: NavTab) => void }) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const today = getTodayISO();
  const defaultRemindMin = store.settings.reminders?.eventMinutesBefore ?? 10;

  const [mode, setMode] = useState<ViewMode>(() => {
    try {
      const saved = localStorage.getItem("allset.calendar.mode");
      if (saved === "day" || saved === "3day" || saved === "week" || saved === "month") return saved;
    } catch { /* ignore */ }
    return "week";
  });
  useEffect(() => {
    try { localStorage.setItem("allset.calendar.mode", mode); } catch { /* ignore */ }
  }, [mode]);
  const [anchorDate, setAnchorDate] = useState(today);
  const [miniMonthOpen, setMiniMonthOpen] = useState(false);
  const [miniMonthAnchor, setMiniMonthAnchor] = useState(`${today.slice(0, 7)}-01`);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [subsModalOpen, setSubsModalOpen] = useState(false);
  const [subName, setSubName] = useState("");
  const [subUrl, setSubUrl] = useState("");
  const [subColor, setSubColor] = useState<EventColor>("indigo");
  const [subAdding, setSubAdding] = useState(false);
  const [syncingSubId, setSyncingSubId] = useState<string | null>(null);
  const [syncingAllSubs, setSyncingAllSubs] = useState(false);
  const [subNotice, setSubNotice] = useState<string | null>(null);
  const [readonlyEvent, setReadonlyEvent] = useState<CalendarEvent | ExpandedCalendarEvent | null>(null);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [linksExpanded, setLinksExpanded] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [icsNotice, setIcsNotice] = useState<string | null>(null);
  const [nowDate, setNowDate] = useState(() => new Date());

  const icsInputRef = useRef<HTMLInputElement | null>(null);
  const miniPickerRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const didInitialScroll = useRef(false);

  const [dragPayload, setDragPayload] = useState<{ kind: "task"; task: TaskItem } | { kind: "event"; event: CalendarEvent } | null>(null);
  const [hoverSlot, setHoverSlot] = useState<{ date: string; hour: number } | null>(null);
  const [hoverMonthDay, setHoverMonthDay] = useState<string | null>(null);
  const [resizing, setResizing] = useState<{ eventId: string; startY: number; startMin: number; origEndMin: number } | null>(null);

  useEffect(() => { const id = window.setInterval(() => setNowDate(new Date()), 30_000); return () => window.clearInterval(id); }, []);
  useEffect(() => { const next = `${anchorDate.slice(0, 7)}-01`; setMiniMonthAnchor((p) => (p.slice(0, 7) === next.slice(0, 7) ? p : next)); }, [anchorDate]);

  useEffect(() => {
    if (!miniMonthOpen) return;
    const onDown = (e: MouseEvent) => { if (miniPickerRef.current && !miniPickerRef.current.contains(e.target as Node)) setMiniMonthOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMiniMonthOpen(false); };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [miniMonthOpen]);

  const scrollTimeline = (smooth: boolean) => {
    const el = scrollRef.current;
    if (!el) return;
    const todayEvs = workspace.events.filter((e) => eventOccursOnDate(e, today));
    const earliest = todayEvs.length ? Math.min(...todayEvs.map((e) => parseMinutes(e.startTime))) : 9 * 60;
    const nowMinLocal = new Date().getHours() * 60 + new Date().getMinutes();
    const target = Math.max(START_HOUR * 60, Math.min(earliest - 60, nowMinLocal - 60, 8 * 60 + 30));
    const top = Math.max(0, ((target - START_HOUR * 60) / 60) * HOUR_HEIGHT);
    if (typeof el.scrollTo === "function") el.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
    else el.scrollTop = top;
  };

  useEffect(() => {
    if (mode === "month") return;
    const f = window.requestAnimationFrame(() => { scrollTimeline(didInitialScroll.current); didInitialScroll.current = true; });
    return () => window.cancelAnimationFrame(f);
  }, [mode]);

  useEffect(() => {
    if (!resizing) return;
    const onMove = (e: MouseEvent) => {
      const delta = Math.round(((e.clientY - resizing.startY) / HOUR_HEIGHT) * 4) * 15;
      const nextEnd = Math.max(resizing.startMin + 30, Math.min(END_HOUR * 60, resizing.origEndMin + delta));
      store.updateEvent(resizing.eventId, { endTime: formatMinutesClamped(nextEnd, START_HOUR * 60, END_HOUR * 60) });
    };
    const onUp = () => setResizing(null);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  }, [resizing, store]);

  useEffect(() => {
    if (!draft) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setDraft(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft]);

  const visibleDates = useMemo(() => {
    if (mode === "day") return [anchorDate];
    if (mode === "3day") return [anchorDate, addDaysISO(anchorDate, 1), addDaysISO(anchorDate, 2)];
    return mode === "week" ? getWeekDates(anchorDate) : buildMonthGrid(anchorDate);
  }, [mode, anchorDate]);

  const calendarSubscriptions = workspace.calendarSubscriptions ?? [];
  const disabledSubPrefixes = useMemo(
    () => calendarSubscriptions.filter((s) => !s.enabled).map((s) => `${s.id}:`),
    [calendarSubscriptions]
  );
  const visibleWorkspaceEvents = useMemo(
    () =>
      disabledSubPrefixes.length === 0
        ? workspace.events
        : workspace.events.filter(
            (ev) =>
              !(
                ev.external?.provider === "ical" &&
                disabledSubPrefixes.some((p) => ev.external!.externalId.startsWith(p))
              )
          ),
    [workspace.events, disabledSubPrefixes]
  );

  const miniMonthDates = useMemo(() => buildMonthGrid(miniMonthAnchor, 6), [miniMonthAnchor]);
  const eventsByDate = useMemo(() => expandEventsForDates(visibleWorkspaceEvents, [...visibleDates, ...(miniMonthOpen ? miniMonthDates : []), today]), [visibleWorkspaceEvents, visibleDates, miniMonthOpen, miniMonthDates, today]);
  const positionedByDate = useMemo(() => {
    const map = new Map<string, PositionedEvent[]>();
    if (mode !== "month") visibleDates.forEach((iso) => map.set(iso, layoutDayEvents(eventsByDate.get(iso) ?? [])));
    return map;
  }, [mode, visibleDates, eventsByDate]);

  const unscheduledTasks = useMemo(() => selectUnscheduledTasks(workspace.tasks, workspace.events), [workspace.tasks, workspace.events]);
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  const nowHHMM = `${String(nowDate.getHours()).padStart(2, "0")}:${String(nowDate.getMinutes()).padStart(2, "0")}`;
  const nowTopPx = ((nowMin - START_HOUR * 60) / 60) * HOUR_HEIGHT;
  const showNowInRange = nowMin >= START_HOUR * 60 && nowMin <= END_HOUR * 60;
  const todayInTimeline = mode !== "month" && visibleDates.includes(today);

  const navigate = (dir: -1 | 1) => {
    setAnchorDate((d) => (mode === "day" ? addDaysISO(d, dir) : mode === "3day" ? addDaysISO(d, dir * 3) : mode === "week" ? addDaysISO(d, dir * 7) : shiftMonthISO(d, dir)));
  };

  const openCreate = (dateISO = anchorDate, startHour = 10) => {
    const s = Math.max(START_HOUR, Math.min(startHour, END_HOUR - 1));
    setFormError(null); setLinksExpanded(false);
    setDraft({ title: "", date: dateISO, startTime: `${String(s).padStart(2, "0")}:00`, endTime: `${String(Math.min(s + 1, END_HOUR)).padStart(2, "0")}:00`, color: "indigo", meetingUrl: "", reminderMinutes: undefined, repeat: "none", linkedTaskIds: [], linkedNoteIds: [] });
  };

  const openEdit = (ev: CalendarEvent | ExpandedCalendarEvent) => {
    const masterId = "sourceEventId" in ev ? ev.sourceEventId : ev.id;
    const m = workspace.events.find((x) => x.id === masterId) ?? ev;
    if (m.external?.provider === "ical") {
      setReadonlyEvent(ev);
      return;
    }
    setFormError(null); setLinksExpanded(false);
    setDraft({ id: m.id, title: m.title, date: m.date, startTime: m.startTime, endTime: m.endTime, color: m.color, meetingUrl: m.meetingUrl ?? "", reminderMinutes: m.reminderMinutes, repeat: m.repeat ?? "none", linkedTaskIds: [...m.linkedTaskIds], linkedNoteIds: [...m.linkedNoteIds] });
  };

  const getSubHostname = (url: string) => {
    try {
      return new URL(url.replace(/^webcals?:\/\//i, "https://")).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };

  const flashSubNotice = (msg: string) => {
    setSubNotice(msg);
    window.setTimeout(() => setSubNotice((cur) => (cur === msg ? null : cur)), 3600);
  };

  const handleAddSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subUrl.trim() || subAdding) return;
    setSubAdding(true);
    try {
      const created = store.addCalendarSubscription(subName, subUrl, subColor);
      setSubName("");
      setSubUrl("");
      setSyncingSubId(created.id);
      const res = await store.syncCalendarSubscription(created.id);
      if (res.ok) {
        flashSubNotice(isZh ? `已订阅「${created.name}」，同步了 ${res.count} 条日程` : `Subscribed to "${created.name}" (${res.count} events)`);
      } else {
        flashSubNotice(isZh ? `已添加「${created.name}」，但同步失败：${res.error ?? "网络异常"}` : `Added "${created.name}", sync failed: ${res.error ?? "error"}`);
      }
    } finally {
      setSyncingSubId(null);
      setSubAdding(false);
    }
  };

  const handleSyncOneSub = async (sub: CalendarSubscription) => {
    if (syncingSubId) return;
    setSyncingSubId(sub.id);
    try {
      const res = await store.syncCalendarSubscription(sub.id);
      if (res.ok) {
        flashSubNotice(isZh ? `已同步「${sub.name}」，共 ${res.count} 条日程` : `Synced "${sub.name}" (${res.count} events)`);
      } else {
        flashSubNotice(isZh ? `「${sub.name}」同步失败：${res.error ?? "网络异常"}` : `Failed to sync "${sub.name}": ${res.error ?? "error"}`);
      }
    } finally {
      setSyncingSubId(null);
    }
  };

  const handleSyncAllSubs = async () => {
    if (syncingAllSubs) return;
    setSyncingAllSubs(true);
    try {
      await store.syncAllCalendarSubscriptions();
      flashSubNotice(isZh ? "已刷新全部启用订阅" : "Refreshed all enabled subscriptions");
    } finally {
      setSyncingAllSubs(false);
    }
  };

  const handleSaveDraft = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    if (!draft.title.trim()) { setFormError(isZh ? "写个日程名称吧" : "Please add a title"); return; }
    if (parseMinutes(draft.endTime) <= parseMinutes(draft.startTime)) { setFormError(isZh ? "结束时间需要晚于开始时间" : "End time must be after start time"); return; }
    const payload: Omit<CalendarEvent, "id"> = {
      title: draft.title.trim(), date: draft.date, startTime: draft.startTime, endTime: draft.endTime, color: draft.color,
      meetingUrl: draft.meetingUrl.trim() || undefined, reminderMinutes: draft.reminderMinutes,
      repeat: draft.repeat !== "none" ? draft.repeat : undefined, linkedTaskIds: draft.linkedTaskIds, linkedNoteIds: draft.linkedNoteIds,
    };
    if (draft.id) store.updateEvent(draft.id, payload); else store.addEvent(payload);
    setDraft(null);
  };

  const scheduleTaskForDate = (task: TaskItem, targetDate: string) => {
    const busy = new Set((eventsByDate.get(targetDate) ?? []).map((e) => Number(e.startTime.slice(0, 2))));
    let h = 10;
    for (let cand = 9; cand <= 21; cand++) { if (!busy.has(cand)) { h = cand; break; } }
    store.scheduleTaskToEvent(task, targetDate, `${String(h).padStart(2, "0")}:00`, `${String(Math.min(h + 1, END_HOUR)).padStart(2, "0")}:00`);
  };

  const resolveTransfer = (raw?: string) => {
    if (dragPayload) return dragPayload;
    if (!raw) return null;
    try {
      const p = JSON.parse(raw) as { kind: "task" | "event"; id: string };
      if (p.kind === "task") { const f = workspace.tasks.find((x) => x.id === p.id); if (f) return { kind: "task" as const, task: f }; }
      else { const f = workspace.events.find((x) => x.id === p.id); if (f) return { kind: "event" as const, event: f }; }
    } catch { /* ignore */ }
    return null;
  };

  const handleDropSlot = (dateISO: string, hour: number, raw?: string) => {
    const p = resolveTransfer(raw);
    if (!p) return;
    const startMin = Math.max(START_HOUR * 60, Math.min((END_HOUR - 1) * 60, hour * 60));
    if (p.kind === "task") store.scheduleTaskToEvent(p.task, dateISO, formatMinutesClamped(startMin), formatMinutesClamped(startMin + 60));
    else {
      const dur = Math.max(30, parseMinutes(p.event.endTime) - parseMinutes(p.event.startTime));
      store.updateEvent(p.event.id, { date: dateISO, startTime: formatMinutesClamped(startMin), endTime: formatMinutesClamped(Math.max(startMin + 30, Math.min(END_HOUR * 60, startMin + dur))) });
    }
    setDragPayload(null); setHoverSlot(null);
  };

  const handleImportIcs = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      const imported = parseICSFile(String(r.result ?? ""));
      if (imported.length) { store.mergeExternalEntities({ events: imported }); setIcsNotice(isZh ? `已导入 ${imported.length} 条日程` : `Imported ${imported.length} events`); }
      else setIcsNotice(isZh ? "未识别到有效日程" : "No valid events found");
      window.setTimeout(() => setIcsNotice(null), 3000);
    };
    r.readAsText(file);
    e.target.value = "";
  };

  const handleExportIcs = () => {
    const blob = new Blob([exportEventsToICS(workspace)], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "all-set-calendar.ics"; a.click(); URL.revokeObjectURL(url);
    setIcsNotice(isZh ? "已导出日历 (.ics)" : "Exported .ics");
    window.setTimeout(() => setIcsNotice(null), 2600);
  };

  const weekdaysFull = isZh ? ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const weekdaysMini = isZh ? ["一", "二", "三", "四", "五", "六", "日"] : ["M", "T", "W", "T", "F", "S", "S"];
  const rangeSub = mode === "month" ? null : mode === "day"
    ? (() => { const p = formatDayParts(anchorDate, isZh); return isZh ? `${Number(anchorDate.slice(5, 7))}月${p.dayNum}日 · ${p.weekday}` : `${p.weekday}, ${p.monthDay}`; })()
    : `${Number(visibleDates[0].slice(5, 7))}/${Number(visibleDates[0].slice(8, 10))} – ${Number(visibleDates[visibleDates.length - 1].slice(5, 7))}/${Number(visibleDates[visibleDates.length - 1].slice(8, 10))}`;
  const draftDurMin = draft ? parseMinutes(draft.endTime) - parseMinutes(draft.startTime) : 60;

  // Deduplicated reminder presets: merge default badge into matching preset instead of showing both "默认(10分)" and "10分"
  const reminderOptions = useMemo(() => {
    const base = [-1, 0, 5, 10, 30];
    if (!base.includes(defaultRemindMin)) base.push(defaultRemindMin);
    return base.sort((a, b) => a - b).map((val) => {
      const baseLabel = val === -1 ? (isZh ? "不提醒" : "Off") : val === 0 ? (isZh ? "准时" : "At time") : isZh ? `${val}分` : `${val}m`;
      return { val, label: val === defaultRemindMin ? `${baseLabel}${isZh ? " · 默认" : " · Default"}` : baseLabel };
    });
  }, [defaultRemindMin, isZh]);

  const effectiveRemindVal = draft ? (draft.reminderMinutes === undefined ? defaultRemindMin : draft.reminderMinutes === null ? -1 : draft.reminderMinutes) : defaultRemindMin;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <div className="flex flex-wrap items-center gap-3">
          {/* Clickable Month Title -> Popover Mini Month (eliminates permanent duplicate sidebar!) */}
          <div ref={miniPickerRef} className="relative flex items-baseline gap-2.5">
            <button
              type="button"
              data-testid="calendar-mini-month-toggle"
              onClick={() => setMiniMonthOpen((v) => !v)}
              className="group flex items-center gap-1 rounded-xl px-1.5 py-0.5 transition hover:bg-[var(--as-nav-hover-bg)]"
            >
              <h1 className="tabular-nums text-[22px] font-semibold tracking-[-0.025em]">{formatYM(anchorDate, isZh)}</h1>
              <CaretDown className={`h-4 w-4 transition-transform ${miniMonthOpen ? "rotate-180" : ""}`} weight="bold" style={{ color: "var(--as-ink-muted)" }} />
            </button>
            {rangeSub && <span className="tabular-nums text-[12.5px] font-medium" style={{ color: "var(--as-ink-muted)" }}>{rangeSub}</span>}

            {miniMonthOpen && (
              <div data-testid="calendar-mini-month" className="as-sheet absolute top-full left-0 z-40 mt-2 w-[252px] rounded-2xl p-3.5" style={{ boxShadow: "var(--as-shadow-float)" }}>
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="tabular-nums pl-1 text-[13px] font-semibold">{formatYM(miniMonthAnchor, isZh)}</span>
                  <div className="flex items-center gap-0.5">
                    <button type="button" onClick={() => setMiniMonthAnchor((d) => shiftMonthISO(d, -1))} aria-label={isZh ? "上个月" : "Previous month"} className="as-icon-btn flex h-6 w-6 items-center justify-center rounded-lg"><CaretLeft className="h-3.5 w-3.5" weight="bold" /></button>
                    <button type="button" onClick={() => setMiniMonthAnchor((d) => shiftMonthISO(d, 1))} aria-label={isZh ? "下个月" : "Next month"} className="as-icon-btn flex h-6 w-6 items-center justify-center rounded-lg"><CaretRight className="h-3.5 w-3.5" weight="bold" /></button>
                  </div>
                </div>
                <div className="mb-1 grid grid-cols-7 text-center text-[10.5px] font-medium" style={{ color: "var(--as-ink-muted)" }}>{weekdaysMini.map((w, i) => <div key={`${w}-${i}`} className="py-1">{w}</div>)}</div>
                <div className="grid grid-cols-7 gap-y-0.5">
                  {miniMonthDates.map((iso) => {
                    const inM = iso.startsWith(miniMonthAnchor.slice(0, 7)), isT = iso === today, isS = iso === anchorDate, hasEv = (eventsByDate.get(iso)?.length ?? 0) > 0;
                    return (
                      <button key={iso} type="button" onClick={() => { setAnchorDate(iso); setMiniMonthOpen(false); }} className="relative mx-auto flex h-7 w-7 flex-col items-center justify-center rounded-full text-[11.5px] transition hover:bg-[var(--as-nav-hover-bg)]" style={{ backgroundColor: isT ? "var(--as-accent)" : isS ? "var(--as-accent-soft)" : undefined, color: isT ? "var(--as-accent-fg)" : isS ? "var(--as-accent-text, var(--as-accent))" : inM ? "var(--as-ink)" : "var(--as-ink-muted)", opacity: inM || isT || isS ? 1 : 0.4, fontWeight: isT || isS ? 600 : 400, boxShadow: isS && !isT ? "inset 0 0 0 1px var(--as-accent-border)" : undefined }}>
                        <span className="tabular-nums leading-none">{Number(iso.slice(8, 10))}</span>
                        {hasEv && <span className="mt-0.5 h-1 w-1 rounded-full" style={{ backgroundColor: isT ? "var(--as-accent-fg)" : "var(--as-accent)" }} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="inline-flex items-center rounded-full border p-0.5" style={{ backgroundColor: "var(--as-surface)", borderColor: "var(--as-hairline)" }}>
            <button type="button" onClick={() => navigate(-1)} aria-label={isZh ? "上一周期" : "Previous"} className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-full"><CaretLeft className="h-4 w-4" weight="bold" /></button>
            <button type="button" onClick={() => { setAnchorDate(today); setMiniMonthAnchor(`${today.slice(0, 7)}-01`); if (mode !== "month") window.requestAnimationFrame(() => scrollTimeline(true)); }} className="rounded-full px-2.5 py-1 text-[12px] font-medium hover:bg-[var(--as-nav-hover-bg)]" style={{ color: anchorDate === today ? "var(--as-accent-text, var(--as-accent))" : "var(--as-ink-secondary)" }}>{t("calToday")}</button>
            <button type="button" onClick={() => navigate(1)} aria-label={isZh ? "下一周期" : "Next"} className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-full"><CaretRight className="h-4 w-4" weight="bold" /></button>
          </div>
        </div>

        <div className="inline-flex items-center rounded-xl border p-0.5" style={{ backgroundColor: "var(--as-surface-subtle)", borderColor: "var(--as-hairline)" }}>
          {([{ key: "day", label: t("calDay") }, { key: "3day", label: t("cal3Day") }, { key: "week", label: t("calWeek") }, { key: "month", label: t("calMonth") }] as const).map((item) => (
            <button key={item.key} type="button" onClick={() => setMode(item.key)} style={mode === item.key ? { backgroundColor: "var(--as-surface)", color: "var(--as-ink)", boxShadow: "0 1px 2px rgba(0,0,0,0.08)" } : { color: "var(--as-ink-secondary)" }} className="rounded-[9px] px-3.5 py-1 text-[12px] font-medium transition">{item.label}</button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <input ref={icsInputRef} type="file" accept=".ics" onChange={handleImportIcs} className="hidden" />
          {icsNotice && <span className="rounded-full px-2.5 py-1 text-[11.5px] font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}>{icsNotice}</span>}
          <button type="button" data-testid="calendar-subs-btn" onClick={() => setSubsModalOpen(true)} style={pillStyle(subsModalOpen)} className="inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-medium transition hover:border-[var(--as-border-strong)]">
            <Broadcast className="h-3.5 w-3.5" weight="duotone" /><span>{isZh ? "订阅日历" : "Subscribe"}</span>
            {calendarSubscriptions.length > 0 && (
              <span className="tabular-nums rounded-full px-1.5 py-0.2 text-[10.5px] font-semibold" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{calendarSubscriptions.length}</span>
            )}
          </button>
          <button type="button" data-testid="calendar-unscheduled-toggle" aria-expanded={drawerOpen} onClick={() => setDrawerOpen((v) => !v)} style={pillStyle(drawerOpen)} className="inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-medium transition hover:border-[var(--as-border-strong)]">
            <Tray className="h-3.5 w-3.5" weight="duotone" /><span>{t("calUnscheduled")}</span>
            <span className="tabular-nums rounded-full px-1.5 py-0.2 text-[10.5px] font-semibold" style={drawerOpen ? { backgroundColor: "var(--as-accent)", color: "var(--as-accent-fg)" } : { backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{unscheduledTasks.length}</span>
          </button>
          <button type="button" data-testid="calendar-new-event-btn" title={t("calNewEvent")} aria-label={t("calNewEvent")} onClick={() => openCreate(anchorDate, 10)} className="as-btn-primary inline-flex h-8 items-center gap-1 rounded-xl px-3.5 text-[12px] font-medium">
            <Plus className="h-3.5 w-3.5" weight="bold" /><span>{isZh ? "新建" : "New"}</span>
          </button>
          <MoreMenu testId="calendar-more-menu" title={isZh ? "更多操作" : "More"} items={[{ id: "import-ics", label: isZh ? "导入日历 (.ics)" : "Import .ics", icon: UploadSimple, onClick: () => icsInputRef.current?.click() }, { id: "export-ics", label: isZh ? "导出日历 (.ics)" : "Export .ics", icon: DownloadSimple, onClick: handleExportIcs }]} />
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start">
        {/* Full-Width Primary Calendar Canvas */}
        <div className="as-card min-w-0 flex-1 overflow-hidden rounded-2xl">
          {mode === "month" ? (
            <div>
              <div className="grid grid-cols-7 border-b text-center text-[11.5px] font-medium" style={{ borderColor: "var(--as-hairline)", backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-muted)" }}>
                {weekdaysFull.map((w) => <div key={w} className="py-2.5">{w}</div>)}
              </div>
              <div className="grid auto-rows-fr grid-cols-7">
                {visibleDates.map((iso, idx) => {
                  const inM = iso.startsWith(anchorDate.slice(0, 7)), isT = iso === today, isS = iso === anchorDate, isDrop = hoverMonthDay === iso;
                  const evs = eventsByDate.get(iso) ?? [], over = Math.max(0, evs.length - 3);
                  return (
                    <div
                      key={iso}
                      onClick={() => { setAnchorDate(iso); openCreate(iso, 10); }}
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (hoverMonthDay !== iso) setHoverMonthDay(iso); }}
                      onDragLeave={() => { if (hoverMonthDay === iso) setHoverMonthDay(null); }}
                      onDrop={(e) => { e.preventDefault(); const p = resolveTransfer(e.dataTransfer.getData("text/plain")); if (p) { if (p.kind === "task") scheduleTaskForDate(p.task, iso); else store.updateEvent(p.event.id, { date: iso }); } setDragPayload(null); setHoverMonthDay(null); }}
                      className={`group min-h-[126px] cursor-pointer border-b p-2 transition ${(idx + 1) % 7 === 0 ? "" : "border-r"}`}
                      style={{ borderColor: "var(--as-hairline)", backgroundColor: isDrop ? "var(--as-accent-soft)" : isT ? "color-mix(in oklab, var(--as-accent) 6.5%, var(--as-surface))" : isS ? "color-mix(in oklab, var(--as-ink) 2.5%, var(--as-surface))" : undefined, boxShadow: isT ? "inset 0 2px 0 0 var(--as-accent)" : undefined, opacity: inM ? 1 : 0.42 }}
                    >
                      <div className="mb-1.5 flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span className="tabular-nums inline-flex h-6 w-6 items-center justify-center rounded-full text-[12px] font-semibold" style={isT ? { backgroundColor: "var(--as-accent)", color: "var(--as-accent-fg)" } : isS ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" } : undefined}>{Number(iso.slice(8, 10))}</span>
                          {isT && <span className="text-[10.5px] font-semibold" style={{ color: "var(--as-accent-text, var(--as-accent))" }}>{t("today")}</span>}
                        </div>
                        <span className="rounded-md p-0.5 opacity-0 transition group-hover:opacity-70" style={{ color: "var(--as-ink-muted)" }}><Plus className="h-3 w-3" /></span>
                      </div>
                      <div className="space-y-1">
                        {evs.slice(0, 3).map((ev) => {
                          const st = EVENT_TONES[ev.color] ?? EVENT_TONES.indigo;
                          const master = workspace.events.find((x) => x.id === ev.sourceEventId) ?? ev;
                          const isIcal = ev.external?.provider === "ical";
                          return (
                            <button
                              key={ev.id}
                              type="button"
                              draggable={!isIcal}
                              onDragStart={isIcal ? undefined : (e) => { e.stopPropagation(); e.dataTransfer.setData("text/plain", JSON.stringify({ kind: "event", id: ev.sourceEventId })); setDragPayload({ kind: "event", event: master }); }}
                              onDragEnd={isIcal ? undefined : () => { setDragPayload(null); setHoverMonthDay(null); }}
                              onClick={(e) => { e.stopPropagation(); openEdit(ev); }}
                              className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[11.5px] font-medium hover:brightness-[0.96]"
                              style={{ backgroundColor: st.bg, borderLeft: `2.5px solid ${st.bar}` }}
                            >
                              <span className="tabular-nums hidden shrink-0 text-[10.5px] sm:inline" style={{ color: "var(--as-ink-secondary)" }}>{ev.startTime}</span>
                              <span className="truncate">{ev.title}</span>
                              {isIcal && ev.external?.label && (
                                <span className="ml-auto hidden max-w-[68px] shrink-0 truncate rounded px-1 text-[9.5px] font-medium sm:inline" style={{ backgroundColor: "var(--as-surface)", color: st.bar }}>
                                  {ev.external.label}
                                </span>
                              )}
                              {!isIcal && ev.repeat && ev.repeat !== "none" && <Repeat className="ml-auto h-2.5 w-2.5 shrink-0 opacity-70" weight="bold" />}
                            </button>
                          );
                        })}
                        {over > 0 && <button type="button" onClick={(e) => { e.stopPropagation(); setAnchorDate(iso); setMode("day"); }} className="w-full rounded-md px-1.5 py-0.5 text-left text-[11px] font-semibold hover:bg-[var(--as-nav-hover-bg)]" style={{ color: "var(--as-accent-text, var(--as-accent))" }}>{isZh ? `+${over} 项` : `+${over} more`}</button>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div className={mode === "week" ? "min-w-[640px]" : mode === "3day" ? "min-w-[440px]" : "min-w-[320px]"}>
                <div className="grid border-b" style={{ borderColor: "var(--as-hairline)", backgroundColor: "color-mix(in oklab, var(--as-surface-subtle) 65%, var(--as-surface))", gridTemplateColumns: `60px repeat(${visibleDates.length}, minmax(0, 1fr))` }}>
                  <div className="flex items-center justify-center border-r py-2.5 text-[11px] font-medium" style={{ borderColor: "var(--as-hairline)", color: "var(--as-ink-muted)" }}>{t("calTime")}</div>
                  {visibleDates.map((iso) => {
                    const isT = iso === today, isA = iso === anchorDate, { weekday, dayNum } = formatDayParts(iso, isZh), cnt = eventsByDate.get(iso)?.length ?? 0;
                    return (
                      <button key={iso} type="button" onClick={() => setAnchorDate(iso)} style={{ borderColor: "var(--as-hairline)", backgroundColor: isT ? "color-mix(in oklab, var(--as-accent) 7%, transparent)" : undefined }} className="relative flex flex-col items-center justify-center gap-0.5 border-r py-2 transition last:border-r-0 hover:bg-[var(--as-nav-hover-bg)]">
                        <span className="text-[11px] font-medium" style={{ color: isT ? "var(--as-accent-text, var(--as-accent))" : "var(--as-ink-muted)" }}>{weekday}</span>
                        <div className="flex items-center gap-1.5">
                          <span className="tabular-nums inline-flex h-7 w-7 items-center justify-center rounded-full text-[13.5px] font-semibold" style={isT ? { backgroundColor: "var(--as-accent)", color: "var(--as-accent-fg)" } : isA ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" } : undefined}>{dayNum}</span>
                          {cnt > 0 && mode === "day" && <span className="tabular-nums rounded-full px-1.5 py-0.5 text-[10.5px] font-medium" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{isZh ? `${cnt} 项` : cnt}</span>}
                        </div>
                        {isT && <span className="absolute inset-x-0 bottom-0 h-[2px]" style={{ backgroundColor: "var(--as-accent)" }} />}
                      </button>
                    );
                  })}
                </div>

                <div ref={scrollRef} className="h-[calc(100vh-196px)] min-h-[540px] overflow-y-auto">
                  <div className="grid" style={{ gridTemplateColumns: `60px repeat(${visibleDates.length}, minmax(0, 1fr))` }}>
                    <div className="relative border-r select-none" style={{ height: `${HOURS.length * HOUR_HEIGHT}px`, borderColor: "var(--as-hairline)" }}>
                      {HOURS.map((h, idx) => {
                        const y = idx * HOUR_HEIGHT, hide = todayInTimeline && showNowInRange && Math.abs(y - nowTopPx) < 14;
                        return <div key={h} className="tabular-nums absolute inset-x-0 flex justify-end pr-2 text-[11px] font-medium" style={{ top: `${idx === 0 ? 4 : y - 7}px`, color: "var(--as-ink-muted)", opacity: hide ? 0 : 0.85 }}>{String(h).padStart(2, "0")}:00</div>;
                      })}
                      {todayInTimeline && showNowInRange && (
                        <div className="tabular-nums pointer-events-none absolute right-1 z-30 -translate-y-1/2 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none shadow-xs" style={{ top: `${Math.max(10, Math.min(HOURS.length * HOUR_HEIGHT - 10, nowTopPx))}px`, backgroundColor: "var(--as-warm)", color: "#fff" }}>{nowHHMM}</div>
                      )}
                    </div>

                    {visibleDates.map((iso) => {
                      const positioned = positionedByDate.get(iso) ?? [], isT = iso === today;
                      return (
                        <div key={iso} className="relative border-r last:border-r-0" style={{ height: `${HOURS.length * HOUR_HEIGHT}px`, borderColor: "var(--as-hairline)", backgroundColor: isT ? "color-mix(in oklab, var(--as-accent) 3.5%, transparent)" : undefined }}>
                          {HOURS.map((h, idx) => {
                            const isH = hoverSlot?.date === iso && hoverSlot?.hour === h;
                            return (
                              <div key={h} data-testid={`cal-slot-${iso}-${h}`} onClick={() => openCreate(iso, h)} onDragOver={(e) => { e.preventDefault(); if (!isH) setHoverSlot({ date: iso, hour: h }); }} onDragLeave={() => { if (isH) setHoverSlot(null); }} onDrop={(e) => { e.preventDefault(); handleDropSlot(iso, h, e.dataTransfer.getData("text/plain")); }} className="group/slot absolute inset-x-0 cursor-pointer border-b transition-colors hover:bg-[var(--as-nav-hover-bg)]" style={{ top: `${idx * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px`, borderColor: "var(--as-hairline)", backgroundColor: isH ? "var(--as-accent-soft)" : undefined, boxShadow: isH ? "inset 0 0 0 1.5px var(--as-accent-border)" : undefined }}>
                                <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed opacity-35" style={{ borderColor: "var(--as-hairline)" }} />
                                <span className="tabular-nums pointer-events-none absolute top-1 left-1.5 text-[10px] font-medium opacity-0 transition group-hover/slot:opacity-65" style={{ color: "var(--as-ink-muted)" }}>+ {String(h).padStart(2, "0")}:00</span>
                              </div>
                            );
                          })}
                          {isT && showNowInRange && (
                            <div className="pointer-events-none absolute inset-x-0 z-20 flex items-center" style={{ top: `${nowTopPx}px` }}>
                              <span className="-ml-[4.5px] h-[9px] w-[9px] shrink-0 rounded-full ring-2 ring-[var(--as-surface)]" style={{ backgroundColor: "var(--as-warm)" }} />
                              <div className="h-[1.5px] flex-1" style={{ backgroundColor: "var(--as-warm)" }} />
                            </div>
                          )}
                          {positioned.map((pe) => {
                            const ev = pe.event, master = workspace.events.find((x) => x.id === ev.sourceEventId) ?? ev;
                            const isIcal = ev.external?.provider === "ical";
                            const st = EVENT_TONES[ev.color] ?? EVENT_TONES.indigo, isCompact = pe.heightPx < 42, isNarrow = pe.colCount >= 3;
                            const inlineMeta = isCompact && (mode === "day" || mode === "3day");
                            return (
                              <div
                                key={ev.id}
                                draggable={!isIcal}
                                onDragStart={isIcal ? undefined : (e) => { e.dataTransfer.setData("text/plain", JSON.stringify({ kind: "event", id: ev.sourceEventId })); setDragPayload({ kind: "event", event: master }); }}
                                onDragEnd={isIcal ? undefined : () => { setDragPayload(null); setHoverSlot(null); }}
                                onClick={(e) => { e.stopPropagation(); openEdit(ev); }}
                                style={{ top: `${pe.topPx + 1.5}px`, height: `${pe.heightPx}px`, left: `calc(${pe.leftPct}% + 3px)`, width: `calc(${pe.widthPct}% - 6px)`, backgroundColor: st.bg, border: `1px solid ${st.border}`, borderLeft: `3px solid ${st.bar}` }}
                                className={`group absolute z-10 flex flex-col justify-between overflow-hidden rounded-[9px] px-2 py-1 text-[11.5px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:z-20 hover:brightness-[0.98] ${isIcal ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"}`}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      <span className={`font-semibold leading-snug ${pe.heightPx >= 52 && !inlineMeta ? "line-clamp-2" : "truncate"}`}>{ev.title}</span>
                                      {inlineMeta && (
                                        <span className="tabular-nums shrink-0 text-[10.5px]" style={{ color: "var(--as-ink-secondary)" }}>{ev.startTime}–{ev.endTime}</span>
                                      )}
                                    </div>
                                    {ev.meetingUrl && !isNarrow && <a href={ev.meetingUrl} target="_blank" rel="noreferrer" title={t("joinMeeting")} onClick={(e) => e.stopPropagation()} className="shrink-0 rounded p-0.5 hover:bg-[var(--as-surface)]" style={{ color: st.bar }}><ArrowSquareOut className="h-3 w-3" weight="bold" /></a>}
                                  </div>
                                  {!isCompact && (
                                    <div className="tabular-nums mt-0.5 flex items-center gap-1 truncate text-[10.5px] leading-tight" style={{ color: "var(--as-ink-secondary)" }}>
                                      <span>{ev.startTime}–{ev.endTime}</span>
                                      {isIcal && ev.external?.label && pe.heightPx < 56 && !isNarrow && (
                                        <span className="truncate rounded px-1 py-0.2 text-[9.5px] font-medium" style={{ backgroundColor: "var(--as-surface)", color: st.bar }}>{ev.external.label}</span>
                                      )}
                                      {!isIcal && ev.repeat && ev.repeat !== "none" && <Repeat className="h-2.5 w-2.5 shrink-0 opacity-75" weight="bold" />}
                                    </div>
                                  )}
                                </div>
                                {pe.heightPx >= 56 && !isNarrow && (ev.linkedTaskIds.length > 0 || ev.linkedNoteIds.length > 0 || Boolean(ev.external)) && (
                                  <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                                    {ev.external && (
                                      isIcal ? (
                                        <span className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium" style={{ backgroundColor: "var(--as-surface)", color: st.bar }}>
                                          <Broadcast className="h-2.5 w-2.5 shrink-0" weight="duotone" />
                                          <span className="max-w-[96px] truncate">{ev.external.label ?? "iCal"}</span>
                                        </span>
                                      ) : (
                                        <a href={ev.external.url || "#"} target="_blank" rel="noreferrer" onClick={(e) => { e.stopPropagation(); if (!ev.external?.url) e.preventDefault(); }} className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium" style={{ backgroundColor: "var(--as-surface)", color: st.bar }}><span>{ev.external.label ?? ev.external.provider}</span>{ev.external.url && <span>↗</span>}</a>
                                      )
                                    )}
                                    {ev.linkedTaskIds.length > 0 && <button type="button" onClick={(e) => { e.stopPropagation(); onNavigate("tasks"); }} className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium" style={{ backgroundColor: "var(--as-surface)", color: "var(--as-ink-secondary)" }}><CheckSquare className="h-2.5 w-2.5" weight="duotone" /><span>{ev.linkedTaskIds.length}</span></button>}
                                    {ev.linkedNoteIds.length > 0 && <button type="button" onClick={(e) => { e.stopPropagation(); onOpenNote(ev.linkedNoteIds[0]); }} className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium" style={{ backgroundColor: "var(--as-surface)", color: "var(--as-accent-text, var(--as-accent))" }}><Notebook className="h-2.5 w-2.5" weight="duotone" /><span>{ev.linkedNoteIds.length}</span></button>}
                                  </div>
                                )}
                                {!isIcal && (
                                  <div title={isZh ? "上下拖动调整时长" : "Drag to resize"} onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); setResizing({ eventId: ev.sourceEventId, startY: e.clientY, startMin: pe.startMin, origEndMin: pe.endMin }); }} className="absolute inset-x-2 bottom-0 flex h-2.5 cursor-ns-resize items-end justify-center pb-0.5 opacity-0 transition group-hover:opacity-100">
                                    <div className="h-[3px] w-7 rounded-full opacity-75" style={{ backgroundColor: st.bar }} />
                                  </div>
                                )}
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

        {/* Collapsible Unscheduled Tasks Drawer */}
        {drawerOpen && (
          <aside data-testid="calendar-unscheduled-drawer" className="as-card flex w-full shrink-0 flex-col rounded-2xl p-4 lg:w-[268px]">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h3 className="text-[13.5px] font-semibold">{t("calUnscheduled")}</h3>
                <span className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{unscheduledTasks.length}</span>
              </div>
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label={isZh ? "收起待安排" : "Close drawer"} className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-lg"><X className="h-3.5 w-3.5" /></button>
            </div>
            <p className="mb-3 text-[11.5px] leading-relaxed" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "拖到左侧任意时间格，或点一下排进当前日期。" : "Drag onto any time slot, or click to schedule."}</p>
            {unscheduledTasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl py-10 text-center text-[12px]" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-muted)" }}>{isZh ? "待办都已安排妥当" : "All caught up"}</div>
            ) : (
              <div className="max-h-[calc(100vh-300px)] space-y-2 overflow-y-auto pr-0.5">
                {unscheduledTasks.map((task) => (
                  <div key={task.id} draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", JSON.stringify({ kind: "task", id: task.id })); setDragPayload({ kind: "task", task }); }} onDragEnd={() => { setDragPayload(null); setHoverSlot(null); setHoverMonthDay(null); }} className="group cursor-grab rounded-xl border p-2.5 text-[12px] transition hover:border-[var(--as-accent-border)] hover:bg-[var(--as-nav-hover-bg)] active:cursor-grabbing" style={{ borderColor: "var(--as-hairline)" }}>
                    <div className="flex items-start gap-2">
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: task.priority === "high" ? "var(--as-warm)" : task.priority === "medium" ? "var(--as-ochre)" : "var(--as-ink-muted)" }} />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium leading-snug">{task.title}</div>
                        {task.scheduledTime && <div className="tabular-nums mt-0.5 text-[10.5px]" style={{ color: "var(--as-ink-muted)" }}>{task.dueDate ? `${task.dueDate.slice(5)} ` : ""}{task.scheduledTime}</div>}
                      </div>
                    </div>
                    <div className="mt-2 flex justify-end">
                      <button type="button" onClick={() => scheduleTaskForDate(task, anchorDate)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium hover:opacity-90" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}>
                        <CalendarPlus className="h-3 w-3" /><span>{t("calScheduleCurrent")}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Calendar Subscriptions Modal */}
      {subsModalOpen && (
        <ModalShell onClose={() => setSubsModalOpen(false)} maxWidth="max-w-lg" testId="calendar-subs-modal">
          <div className="p-5">
            <div className="flex items-center justify-between gap-2 border-b pb-3.5" style={{ borderColor: "var(--as-hairline)" }}>
              <div className="flex items-center gap-2">
                <Broadcast className="h-4 w-4" weight="duotone" style={{ color: "var(--as-accent)" }} />
                <h3 className="text-[14.5px] font-semibold">{t("calSubscriptions")}</h3>
              </div>
              <div className="flex items-center gap-1.5">
                {calendarSubscriptions.some((s) => s.enabled) && (
                  <button
                    type="button"
                    disabled={syncingAllSubs}
                    onClick={() => void handleSyncAllSubs()}
                    className="as-btn-ghost inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-medium disabled:opacity-50"
                  >
                    <ArrowsClockwise className={`h-3 w-3 ${syncingAllSubs ? "animate-spin" : ""}`} weight="bold" />
                    <span>{isZh ? "全部同步" : "Sync All"}</span>
                  </button>
                )}
                <button type="button" onClick={() => setSubsModalOpen(false)} aria-label={isZh ? "关闭" : "Close"} className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-lg"><X className="h-4 w-4" /></button>
              </div>
            </div>

            {subNotice && (
              <div className="mt-3 rounded-xl px-3 py-2 text-[12px] font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}>
                {subNotice}
              </div>
            )}

            <div className="mt-3.5 max-h-60 space-y-2 overflow-y-auto pr-0.5">
              {calendarSubscriptions.length === 0 ? (
                <div className="rounded-xl border border-dashed px-4 py-6 text-center text-[12px]" style={{ borderColor: "var(--as-border-strong)", color: "var(--as-ink-muted)" }}>
                  {isZh ? "还没有订阅外部日历，在下方粘贴 .ics 或 webcal:// 链接即可自动同步" : "No external calendars subscribed yet."}
                </div>
              ) : (
                calendarSubscriptions.map((sub) => {
                  const tone = EVENT_TONES[sub.color] ?? EVENT_TONES.indigo;
                  const isSyncing = syncingSubId === sub.id;
                  return (
                    <div key={sub.id} data-testid={`calendar-sub-row-${sub.id}`} className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5" style={{ borderColor: "var(--as-hairline)", backgroundColor: "var(--as-surface-subtle)" }}>
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: tone.bar, opacity: sub.enabled ? 1 : 0.35 }} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`truncate text-[12.5px] font-semibold ${sub.enabled ? "" : "opacity-55"}`}>{sub.name}</span>
                            <span className="truncate text-[11px]" style={{ color: "var(--as-ink-muted)" }}>· {getSubHostname(sub.url)}</span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px]" style={{ color: sub.lastError ? "var(--as-warm)" : "var(--as-ink-muted)" }}>
                            {sub.lastError
                              ? (isZh ? `同步失败：${sub.lastError}` : `Sync error: ${sub.lastError}`)
                              : sub.lastSyncedAt
                                ? (isZh ? `上次同步 ${sub.lastSyncedAt}` : `Synced ${sub.lastSyncedAt}`)
                                : (isZh ? "尚未同步" : "Not synced yet")}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => store.toggleCalendarSubscription(sub.id)}
                          style={sub.enabled ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" } : { backgroundColor: "var(--as-surface)", color: "var(--as-ink-muted)" }}
                          className="rounded-lg px-2 py-1 text-[10.5px] font-semibold transition"
                        >
                          {sub.enabled ? "ON" : "OFF"}
                        </button>
                        <button
                          type="button"
                          title={isZh ? "立即同步" : "Sync now"}
                          disabled={isSyncing}
                          onClick={() => void handleSyncOneSub(sub)}
                          className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-lg disabled:opacity-50"
                        >
                          <ArrowsClockwise className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} weight="bold" />
                        </button>
                        <button
                          type="button"
                          title={isZh ? "删除订阅" : "Remove subscription"}
                          onClick={() => store.removeCalendarSubscription(sub.id)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg transition hover:bg-[var(--as-warm-soft)]"
                          style={{ color: "var(--as-warm)" }}
                        >
                          <Trash className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form onSubmit={(e) => void handleAddSubscription(e)} className="mt-4 space-y-2.5 border-t pt-4" style={{ borderColor: "var(--as-hairline)" }}>
              <div className="text-[12px] font-semibold">{isZh ? "添加新订阅" : "Add Subscription"}</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder={isZh ? "日历名称（如 飞书日程）" : "Calendar name"}
                  className="as-input rounded-xl px-3 py-2 text-[12px]"
                />
                <input
                  required
                  data-testid="calendar-sub-url-input"
                  value={subUrl}
                  onChange={(e) => setSubUrl(e.target.value)}
                  placeholder={isZh ? "粘贴 .ics 或 webcal:// 链接" : "Paste .ics or webcal:// URL"}
                  className="as-input rounded-xl px-3 py-2 text-[12px] sm:col-span-2"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-2">
                  {(["indigo", "emerald", "amber", "rose"] as EventColor[]).map((c) => {
                    const active = subColor === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        title={isZh ? EVENT_TONES[c].labelZh : EVENT_TONES[c].labelEn}
                        onClick={() => setSubColor(c)}
                        className="flex h-5 w-5 items-center justify-center rounded-full transition-transform hover:scale-110"
                        style={{ backgroundColor: EVENT_TONES[c].bar, boxShadow: active ? "0 0 0 2px var(--as-surface), 0 0 0 3.5px var(--as-ink)" : undefined }}
                      >
                        {active && <Check className="h-3 w-3 text-white" weight="bold" />}
                      </button>
                    );
                  })}
                  <span className="ml-1 text-[11px]" style={{ color: "var(--as-ink-muted)" }}>
                    {isZh ? "支持飞书、钉钉、Google、Apple 日历订阅链接" : "Supports Feishu, DingTalk, Google & Apple Calendar"}
                  </span>
                </div>
                <button
                  type="submit"
                  data-testid="calendar-sub-submit-btn"
                  disabled={subAdding || !subUrl.trim()}
                  className="as-btn-primary inline-flex h-8 items-center gap-1 rounded-xl px-3.5 text-[12px] font-medium disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" weight="bold" />
                  <span>{subAdding ? (isZh ? "同步中..." : "Syncing...") : (isZh ? "订阅并同步" : "Subscribe")}</span>
                </button>
              </div>
            </form>
          </div>
        </ModalShell>
      )}

      {/* Read-only iCal Synced Event Detail Modal */}
      {readonlyEvent && (
        <ModalShell onClose={() => setReadonlyEvent(null)} maxWidth="max-w-md" testId="calendar-ical-detail-modal">
          <div className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold" style={{ backgroundColor: (EVENT_TONES[readonlyEvent.color] ?? EVENT_TONES.indigo).bg, color: (EVENT_TONES[readonlyEvent.color] ?? EVENT_TONES.indigo).bar }}>
                    <Broadcast className="h-3 w-3" weight="duotone" />
                    <span>{readonlyEvent.external?.label ?? (isZh ? "外部订阅" : "Subscribed")}</span>
                  </span>
                  <span className="text-[11px]" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "只读同步" : "Read-only"}</span>
                </div>
                <h3 className="text-[16px] font-semibold leading-snug">{readonlyEvent.title}</h3>
              </div>
              <button type="button" onClick={() => setReadonlyEvent(null)} className="as-icon-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"><X className="h-4 w-4" /></button>
            </div>
            <div className="tabular-nums mt-3 flex items-center gap-2 text-[12.5px]" style={{ color: "var(--as-ink-secondary)" }}>
              <Clock className="h-4 w-4 shrink-0" weight="duotone" style={{ color: "var(--as-ink-muted)" }} />
              <span>{readonlyEvent.date} · {readonlyEvent.startTime} – {readonlyEvent.endTime}</span>
            </div>
            {readonlyEvent.meetingUrl && (
              <div className="mt-3">
                <a
                  href={readonlyEvent.meetingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="as-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12px] font-medium"
                >
                  <ArrowSquareOut className="h-3.5 w-3.5" weight="bold" />
                  <span>{t("joinMeeting")}</span>
                </a>
              </div>
            )}
            <div className="mt-4 flex items-center justify-between border-t pt-3 text-[11.5px]" style={{ borderColor: "var(--as-hairline)", color: "var(--as-ink-muted)" }}>
              <span>{isZh ? "来自外部日历订阅，自动同步更新" : "Synced automatically from external calendar"}</span>
              <button
                type="button"
                onClick={() => { setReadonlyEvent(null); setSubsModalOpen(true); }}
                className="font-medium hover:underline"
                style={{ color: "var(--as-accent-text, var(--as-accent))" }}
              >
                {isZh ? "管理订阅" : "Manage"}
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* Event Modal */}
      {draft && (
        <div onClick={() => setDraft(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
          <form data-testid="calendar-event-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleSaveDraft} className="as-card w-full max-w-[468px] overflow-hidden rounded-2xl" style={{ boxShadow: "var(--as-shadow-float)" }}>
            <div className="flex items-start gap-3 border-b px-5 pt-5 pb-4" style={{ borderColor: "var(--as-hairline)" }}>
              <span className="mt-2 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: EVENT_TONES[draft.color].bar }} />
              <div className="min-w-0 flex-1">
                <input autoFocus value={draft.title} onChange={(e) => { setDraft({ ...draft, title: e.target.value }); if (formError) setFormError(null); }} placeholder={isZh ? "写下日程名称..." : "Add event title..."} className="w-full bg-transparent text-[18px] font-semibold tracking-[-0.02em] outline-none placeholder:font-normal placeholder:text-[var(--as-ink-muted)]" />
                <div className="mt-2.5 flex items-center gap-2">
                  {(["indigo", "emerald", "amber", "rose"] as EventColor[]).map((c) => {
                    const active = draft.color === c;
                    return (
                      <button key={c} type="button" title={isZh ? EVENT_TONES[c].labelZh : EVENT_TONES[c].labelEn} onClick={() => setDraft({ ...draft, color: c })} className="flex h-5 w-5 items-center justify-center rounded-full transition-transform hover:scale-110" style={{ backgroundColor: EVENT_TONES[c].bar, boxShadow: active ? "0 0 0 2px var(--as-surface), 0 0 0 3.5px var(--as-ink)" : undefined }}>
                        {active && <Check className="h-3 w-3 text-white" weight="bold" />}
                      </button>
                    );
                  })}
                </div>
              </div>
              <button type="button" onClick={() => setDraft(null)} aria-label={isZh ? "关闭" : "Close"} className="as-icon-btn -mt-1 -mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"><X className="h-4 w-4" /></button>
            </div>

            <div className="space-y-4 px-5 py-4 text-[12.5px]">
              {formError && <div className="rounded-xl px-3 py-2 text-[12px] font-medium" style={{ backgroundColor: "var(--as-warm-soft)", color: "var(--as-warm)" }}>{formError}</div>}

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input type="date" aria-label={t("calDate")} value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} className="as-input tabular-nums min-w-[138px] flex-1 rounded-xl px-3 py-2 text-[12.5px]" />
                  <div className="flex items-center gap-1.5">
                    <input type="time" aria-label={t("calStart")} value={draft.startTime} onChange={(e) => { const dur = Math.max(30, parseMinutes(draft.endTime) - parseMinutes(draft.startTime)); const ns = parseMinutes(e.target.value); setDraft({ ...draft, startTime: e.target.value, endTime: formatMinutesClamped(Math.min(23 * 60 + 55, ns + dur), 0, 23 * 60 + 55) }); }} className="as-input tabular-nums min-w-[92px] rounded-xl px-2.5 py-2 text-[12.5px]" />
                    <span style={{ color: "var(--as-ink-muted)" }}>–</span>
                    <input type="time" aria-label={t("calEnd")} value={draft.endTime} onChange={(e) => { setDraft({ ...draft, endTime: e.target.value }); if (formError) setFormError(null); }} className="as-input tabular-nums min-w-[92px] rounded-xl px-2.5 py-2 text-[12.5px]" />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Clock className="mr-0.5 h-3.5 w-3.5" weight="duotone" style={{ color: "var(--as-ink-muted)" }} />
                  {DURATION_PRESETS.map((mins) => (
                    <button key={mins} type="button" onClick={() => { setDraft({ ...draft, endTime: formatMinutesClamped(Math.min(23 * 60 + 55, parseMinutes(draft.startTime) + mins), 0, 23 * 60 + 55) }); setFormError(null); }} style={pillStyle(draftDurMin === mins, true)} className="rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition hover:border-[var(--as-border-strong)]">{formatDur(mins, isZh)}</button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Bell className="mr-0.5 h-3.5 w-3.5" weight="duotone" style={{ color: "var(--as-ink-muted)" }} />
                  {reminderOptions.map((opt) => (
                    <button key={opt.val} type="button" onClick={() => setDraft({ ...draft, reminderMinutes: opt.val === defaultRemindMin ? undefined : opt.val })} style={pillStyle(effectiveRemindVal === opt.val, true)} className="rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition hover:border-[var(--as-border-strong)]">{opt.label}</button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Repeat className="mr-0.5 h-3.5 w-3.5" weight="bold" style={{ color: "var(--as-ink-muted)" }} />
                  {REPEAT_OPTIONS.map((rule) => (
                    <button key={rule} type="button" data-testid={`cal-repeat-${rule}`} onClick={() => setDraft({ ...draft, repeat: rule })} style={pillStyle(draft.repeat === rule, true)} className="rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition hover:border-[var(--as-border-strong)]">{formatRepeatLabel(rule, locale)}</button>
                  ))}
                </div>
              </div>

              <div className="relative flex items-center">
                <LinkSimple className="pointer-events-none absolute left-3 h-3.5 w-3.5" weight="bold" style={{ color: "var(--as-ink-muted)" }} />
                <input value={draft.meetingUrl} onChange={(e) => setDraft({ ...draft, meetingUrl: e.target.value })} placeholder={t("calMeetingUrl")} className="as-input w-full rounded-xl py-2 pr-3 pl-8 text-[12.5px]" />
              </div>

              <div className="overflow-hidden rounded-xl border" style={{ borderColor: "var(--as-hairline)" }}>
                <button type="button" onClick={() => setLinksExpanded((v) => !v)} className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] font-medium hover:bg-[var(--as-nav-hover-bg)]" style={{ color: "var(--as-ink-secondary)" }}>
                  <span className="flex items-center gap-2">
                    <span>{isZh ? "关联任务与笔记" : "Linked tasks & notes"}</span>
                    {(draft.linkedTaskIds.length + draft.linkedNoteIds.length) > 0 && <span className="tabular-nums rounded-full px-2 py-0.5 text-[10.5px] font-semibold" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}>{draft.linkedTaskIds.length + draft.linkedNoteIds.length}</span>}
                  </span>
                  <CaretDown className={`h-3.5 w-3.5 transition-transform ${linksExpanded ? "rotate-180" : ""}`} weight="bold" />
                </button>
                {linksExpanded && (
                  <div className="grid grid-cols-1 gap-3 border-t p-3 sm:grid-cols-2" style={{ borderColor: "var(--as-hairline)", backgroundColor: "var(--as-surface-subtle)" }}>
                    <div className="max-h-32 overflow-y-auto pr-1">
                      <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold" style={{ color: "var(--as-ink-muted)" }}><CheckSquare className="h-3 w-3" weight="duotone" /><span>{t("calLinkTasks")}</span></div>
                      {workspace.tasks.map((task) => {
                        const checked = draft.linkedTaskIds.includes(task.id);
                        return <label key={task.id} className="flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-[11.5px] hover:bg-[var(--as-surface)]"><input type="checkbox" checked={checked} onChange={() => setDraft({ ...draft, linkedTaskIds: checked ? draft.linkedTaskIds.filter((id) => id !== task.id) : [...draft.linkedTaskIds, task.id] })} className="accent-[var(--as-accent)]" /><span className="truncate">{task.title}</span></label>;
                      })}
                    </div>
                    <div className="max-h-32 overflow-y-auto pr-1">
                      <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold" style={{ color: "var(--as-ink-muted)" }}><Notebook className="h-3 w-3" weight="duotone" /><span>{t("calLinkNotes")}</span></div>
                      {workspace.notes.map((n) => {
                        const checked = draft.linkedNoteIds.includes(n.id);
                        return <label key={n.id} className="flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-[11.5px] hover:bg-[var(--as-surface)]"><input type="checkbox" checked={checked} onChange={() => setDraft({ ...draft, linkedNoteIds: checked ? draft.linkedNoteIds.filter((id) => id !== n.id) : [...draft.linkedNoteIds, n.id] })} className="accent-[var(--as-accent)]" /><span className="truncate">{n.icon} {n.title}</span></label>;
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between border-t px-5 py-3.5" style={{ borderColor: "var(--as-hairline)", backgroundColor: "color-mix(in oklab, var(--as-surface-subtle) 55%, var(--as-surface))" }}>
              <div>{draft.id && <button type="button" onClick={() => { store.deleteEvent(draft.id!); setDraft(null); }} className="inline-flex h-8 items-center gap-1 rounded-xl px-3 text-[12px] font-medium hover:opacity-85" style={{ backgroundColor: "var(--as-warm-soft)", color: "var(--as-warm)" }}><Trash className="h-3.5 w-3.5" weight="duotone" /><span>{t("delete")}</span></button>}</div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setDraft(null)} className="as-btn-ghost inline-flex h-8 items-center rounded-xl px-3.5 text-[12px] font-medium">{t("cancel")}</button>
                <button type="submit" className="as-btn-primary inline-flex h-8 items-center rounded-xl px-4 text-[12px] font-medium">{t("save")}</button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
