import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  ListTodo,
  Plus,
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
  TaskItem,
} from "@shared/types/workspace";
import {
  addDaysISO,
  formatShortLabel,
  getMonthGridDates,
  getTodayISO,
  getWeekDates,
} from "@shared/utils/date";

interface CalendarViewProps {
  store: WorkspaceStore;
  onOpenNote: (noteId: string) => void;
  onNavigate: (tab: NavTab) => void;
}

type ViewMode = "day" | "3day" | "week" | "month";

const START_HOUR = 8;
const END_HOUR = 22;
const HOUR_HEIGHT = 56;
const HOURS = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);

const COLOR_STYLES: Record<
  EventColor,
  { bg: string; border: string; dot: string }
> = {
  indigo: {
    bg: "color-mix(in oklab, var(--as-accent) 11%, var(--as-surface))",
    border: "var(--as-accent-border)",
    dot: "var(--as-accent)",
  },
  emerald: {
    bg: "color-mix(in oklab, var(--as-sage) 11%, var(--as-surface))",
    border: "rgba(46, 125, 91, 0.28)",
    dot: "var(--as-sage)",
  },
  amber: {
    bg: "color-mix(in oklab, var(--as-ochre) 12%, var(--as-surface))",
    border: "rgba(181, 122, 28, 0.28)",
    dot: "var(--as-ochre)",
  },
  rose: {
    bg: "color-mix(in oklab, var(--as-warm) 11%, var(--as-surface))",
    border: "var(--as-warm-border)",
    dot: "var(--as-warm)",
  },
};

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function formatMinutes(total: number): string {
  const clamped = Math.max(START_HOUR * 60, Math.min(END_HOUR * 60, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function shiftMonthISO(iso: string, delta: number): string {
  const [y, m] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-01`;
}

interface EventDraft {
  id?: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  color: EventColor;
  meetingUrl: string;
  linkedTaskIds: string[];
  linkedNoteIds: string[];
}

export function CalendarView({ store, onOpenNote, onNavigate }: CalendarViewProps) {
  const { workspace, locale, t } = store;
  const today = getTodayISO();

  const [mode, setMode] = useState<ViewMode>("week");
  const [anchorDate, setAnchorDate] = useState<string>(today);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [icsNotice, setIcsNotice] = useState<string | null>(null);
  const icsInputRef = useRef<HTMLInputElement | null>(null);

  const handleImportIcsFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const imported = parseICSFile(String(reader.result ?? ""));
      if (imported.length > 0) {
        store.mergeExternalEntities({ events: imported });
        setIcsNotice(
          locale === "zh-CN"
            ? `已导入 ${imported.length} 条日历日程`
            : `Imported ${imported.length} events`
        );
      } else {
        setIcsNotice(
          locale === "zh-CN" ? "未在文件中识别到有效日程" : "No valid VEVENT found"
        );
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
    setIcsNotice(locale === "zh-CN" ? "已导出日历 (.ics)" : "Exported .ics");
    window.setTimeout(() => setIcsNotice(null), 2600);
  };
  const [dragPayload, setDragPayload] = useState<
    { kind: "task"; task: TaskItem } | { kind: "event"; event: CalendarEvent } | null
  >(null);
  const [hoverSlot, setHoverSlot] = useState<{ date: string; hour: number } | null>(null);
  const [resizing, setResizing] = useState<{
    eventId: string;
    startY: number;
    startMin: number;
    origEndMin: number;
  } | null>(null);

  useEffect(() => {
    if (!resizing) return;
    const onMove = (e: MouseEvent) => {
      const deltaPx = e.clientY - resizing.startY;
      const deltaSteps = Math.round((deltaPx / HOUR_HEIGHT) * 2) * 30; // 30-min steps
      const nextEnd = Math.max(resizing.startMin + 30, resizing.origEndMin + deltaSteps);
      store.updateEvent(resizing.eventId, { endTime: formatMinutes(nextEnd) });
    };
    const onUp = () => setResizing(null);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [resizing, store]);

  const handleDropOnSlot = (
    dateISO: string,
    hour: number,
    rawTransfer?: string
  ) => {
    let payload = dragPayload;
    if (!payload && rawTransfer) {
      try {
        const parsed = JSON.parse(rawTransfer) as
          | { kind: "task"; id: string }
          | { kind: "event"; id: string };
        if (parsed.kind === "task") {
          const found = workspace.tasks.find((t) => t.id === parsed.id);
          if (found) payload = { kind: "task", task: found };
        } else if (parsed.kind === "event") {
          const found = workspace.events.find((e) => e.id === parsed.id);
          if (found) payload = { kind: "event", event: found };
        }
      } catch {
        // ignore invalid transfer payload
      }
    }
    if (!payload) return;
    const startMin = hour * 60;
    if (payload.kind === "task") {
      store.scheduleTaskToEvent(
        payload.task,
        dateISO,
        formatMinutes(startMin),
        formatMinutes(startMin + 60)
      );
    } else {
      const ev = payload.event;
      const dur = Math.max(30, parseMinutes(ev.endTime) - parseMinutes(ev.startTime));
      store.updateEvent(ev.id, {
        date: dateISO,
        startTime: formatMinutes(startMin),
        endTime: formatMinutes(startMin + dur),
      });
    }
    setDragPayload(null);
    setHoverSlot(null);
  };

  const visibleDates = useMemo(() => {
    if (mode === "day") return [anchorDate];
    if (mode === "3day") {
      return [anchorDate, addDaysISO(anchorDate, 1), addDaysISO(anchorDate, 2)];
    }
    if (mode === "week") return getWeekDates(anchorDate);
    return getMonthGridDates(anchorDate);
  }, [mode, anchorDate]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of workspace.events) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => a.startTime.localeCompare(b.startTime));
    }
    return map;
  }, [workspace.events]);

  const unscheduledTasks = useMemo(
    () => workspace.tasks.filter((item) => !item.completed),
    [workspace.tasks]
  );

  useEffect(() => {
    if (!draft) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDraft(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft]);

  const navigate = (dir: -1 | 1) => {
    if (mode === "day") setAnchorDate((d) => addDaysISO(d, dir));
    else if (mode === "3day") setAnchorDate((d) => addDaysISO(d, dir * 3));
    else if (mode === "week") setAnchorDate((d) => addDaysISO(d, dir * 7));
    else setAnchorDate((d) => shiftMonthISO(d, dir));
  };

  const openCreate = (dateISO = anchorDate, startHour = 10) => {
    const s = Math.max(START_HOUR, Math.min(startHour, END_HOUR - 1));
    setFormError(null);
    setDraft({
      title: "",
      date: dateISO,
      startTime: `${String(s).padStart(2, "0")}:00`,
      endTime: `${String(Math.min(s + 1, END_HOUR)).padStart(2, "0")}:00`,
      color: "indigo",
      meetingUrl: "",
      linkedTaskIds: [],
      linkedNoteIds: [],
    });
  };

  const openEdit = (ev: CalendarEvent) => {
    setFormError(null);
    setDraft({
      id: ev.id,
      title: ev.title,
      date: ev.date,
      startTime: ev.startTime,
      endTime: ev.endTime,
      color: ev.color,
      meetingUrl: ev.meetingUrl ?? "",
      linkedTaskIds: [...ev.linkedTaskIds],
      linkedNoteIds: [...ev.linkedNoteIds],
    });
  };

  const handleSaveDraft = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    if (!draft.title.trim()) {
      setFormError(locale === "zh-CN" ? "请输入日程标题" : "Please enter a title");
      return;
    }
    if (parseMinutes(draft.endTime) <= parseMinutes(draft.startTime)) {
      setFormError(
        locale === "zh-CN" ? "结束时间必须晚于开始时间" : "End time must be after start time"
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
      linkedTaskIds: draft.linkedTaskIds,
      linkedNoteIds: draft.linkedNoteIds,
    };
    if (draft.id) store.updateEvent(draft.id, payload);
    else store.addEvent(payload);
    setDraft(null);
  };

  const handleScheduleTask = (task: TaskItem) => {
    const dayEvs = eventsByDate.get(anchorDate) ?? [];
    const busy = new Set(dayEvs.map((e) => Number(e.startTime.slice(0, 2))));
    let h = 15;
    for (let cand = 9; cand <= 20; cand++) {
      if (!busy.has(cand)) {
        h = cand;
        break;
      }
    }
    store.scheduleTaskToEvent(
      task,
      anchorDate,
      `${String(h).padStart(2, "0")}:00`,
      `${String(Math.min(h + 1, 22)).padStart(2, "0")}:00`
    );
  };

  const weekdays =
    locale === "zh-CN"
      ? ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
      : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  const anchorMonth = anchorDate.slice(0, 7);

  return (
    <div className="flex flex-col gap-5">
      {/* 顶部控制栏 */}
      <div className="as-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="flex items-center gap-2">
          <div
            className="inline-flex items-center rounded-xl p-0.5"
            style={{
              backgroundColor: "var(--as-surface-subtle)",
              border: "1px solid var(--as-border)",
            }}
          >
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="rounded-lg p-1.5 hover:bg-[var(--as-surface)]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate(today)}
              className="rounded-lg px-2.5 py-1 text-xs font-medium hover:bg-[var(--as-surface)]"
            >
              {t("calToday")}
            </button>
            <button
              type="button"
              onClick={() => navigate(1)}
              className="rounded-lg p-1.5 hover:bg-[var(--as-surface)]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <span className="tabular-nums pl-1 text-sm font-semibold">
            {mode === "month"
              ? anchorMonth
              : visibleDates.length === 1
                ? anchorDate
                : `${visibleDates[0]} ~ ${visibleDates[visibleDates.length - 1]}`}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <div
            className="inline-flex rounded-xl p-0.5"
            style={{
              backgroundColor: "var(--as-surface-subtle)",
              border: "1px solid var(--as-border)",
            }}
          >
            {(
              [
                { key: "day", label: t("calDay") },
                { key: "3day", label: t("cal3Day") },
                { key: "week", label: t("calWeek") },
                { key: "month", label: t("calMonth") },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setMode(item.key)}
                style={
                  mode === item.key
                    ? { backgroundColor: "var(--as-surface)", color: "var(--as-accent)" }
                    : { color: "var(--as-ink-secondary)" }
                }
                className="rounded-lg px-3 py-1 text-xs font-medium transition"
              >
                {item.label}
              </button>
            ))}
          </div>

          <input
            ref={icsInputRef}
            type="file"
            accept=".ics"
            onChange={handleImportIcsFile}
            className="hidden"
          />
          {icsNotice && (
            <span
              className="rounded-lg px-2.5 py-1 text-xs font-medium"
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
            data-testid="calendar-new-event-btn"
            onClick={() => openCreate(anchorDate, 10)}
            className="as-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium"
          >
            <Plus className="h-4 w-4" />
            <span>{t("calNewEvent")}</span>
          </button>

          <MoreMenu
            testId="calendar-more-menu"
            title={locale === "zh-CN" ? "更多操作" : "More"}
            items={[
              {
                id: "import-ics",
                label: locale === "zh-CN" ? "导入日历 (.ics)" : "Import .ics",
                icon: Upload,
                onClick: () => icsInputRef.current?.click(),
              },
              {
                id: "export-ics",
                label: locale === "zh-CN" ? "导出日历 (.ics)" : "Export .ics",
                icon: Download,
                onClick: handleExportIcsFile,
              },
            ]}
          />
        </div>
      </div>

      {/* 日历主区域 + 右侧待排期任务栏 */}
      <div className="flex flex-col gap-5 xl:flex-row">
        <div className="as-card min-w-0 flex-1 overflow-hidden rounded-2xl">
          {mode === "month" ? (
            <div>
              <div
                className="grid grid-cols-7 border-b text-center text-xs font-medium"
                style={{
                  borderColor: "var(--as-border)",
                  backgroundColor: "var(--as-surface-subtle)",
                  color: "var(--as-ink-muted)",
                }}
              >
                {weekdays.map((w) => (
                  <div key={w} className="py-2.5">
                    {w}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7">
                {visibleDates.map((iso) => {
                  const inMonth = iso.startsWith(anchorMonth);
                  const isToday = iso === today;
                  const evs = eventsByDate.get(iso) ?? [];
                  return (
                    <div
                      key={iso}
                      onClick={() => {
                        setAnchorDate(iso);
                        openCreate(iso, 10);
                      }}
                      className="min-h-[104px] cursor-pointer border-r border-b p-2 transition hover:bg-[var(--as-surface-subtle)]/70"
                      style={{
                        borderColor: isToday ? "var(--as-accent)" : "var(--as-hairline)",
                        backgroundColor: isToday
                          ? "color-mix(in oklab, var(--as-accent) 7%, var(--as-surface))"
                          : undefined,
                        boxShadow: isToday
                          ? "inset 0 0 0 1.5px var(--as-accent)"
                          : undefined,
                        opacity: inMonth ? 1 : 0.42,
                      }}
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="tabular-nums inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold"
                          style={
                            isToday
                              ? {
                                  backgroundColor: "var(--as-accent)",
                                  color: "var(--as-accent-fg)",
                                }
                              : undefined
                          }
                        >
                          {Number(iso.slice(8, 10))}
                        </span>
                        {isToday && (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor: "var(--as-accent-soft)",
                              color: "var(--as-accent)",
                            }}
                          >
                            {t("today")}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 space-y-1">
                        {evs.slice(0, 3).map((ev) => {
                          const st = COLOR_STYLES[ev.color] ?? COLOR_STYLES.indigo;
                          return (
                            <button
                              key={ev.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEdit(ev);
                              }}
                              className="flex w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[11px] font-medium"
                              style={{ backgroundColor: st.bg }}
                            >
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: st.dot }}
                              />
                              <span className="truncate">{ev.title}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div className={mode === "week" ? "min-w-[600px]" : "min-w-[400px]"}>
                <div
                  className="grid border-b"
                  style={{
                    borderColor: "var(--as-border)",
                    backgroundColor: "var(--as-surface-subtle)",
                    gridTemplateColumns: `58px repeat(${visibleDates.length}, minmax(0, 1fr))`,
                  }}
                >
                  <div
                    className="flex items-center justify-center border-r py-2.5 text-[11px]"
                    style={{
                      borderColor: "var(--as-border)",
                      color: "var(--as-ink-muted)",
                    }}
                  >
                    {t("calTime")}
                  </div>
                  {visibleDates.map((iso) => {
                    const isToday = iso === today;
                    const isAnchor = iso === anchorDate;
                    return (
                      <button
                        key={iso}
                        type="button"
                        onClick={() => setAnchorDate(iso)}
                        style={{
                          borderColor: "var(--as-hairline)",
                          backgroundColor: isToday
                            ? "color-mix(in oklab, var(--as-accent) 12%, var(--as-surface))"
                            : isAnchor
                              ? "var(--as-nav-active-bg)"
                              : "transparent",
                          borderBottom: isToday
                            ? "2px solid var(--as-accent)"
                            : undefined,
                        }}
                        className="flex flex-col items-center justify-center gap-0.5 border-r py-2 text-xs last:border-r-0"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`tabular-nums font-semibold ${
                              isToday ? "rounded-full px-2 py-0.5" : ""
                            }`}
                            style={
                              isToday
                                ? {
                                    backgroundColor: "var(--as-accent)",
                                    color: "var(--as-accent-fg)",
                                  }
                                : undefined
                            }
                          >
                            {formatShortLabel(iso, locale)}
                          </span>
                          {isToday && (
                            <span
                              className="text-[10px] font-semibold"
                              style={{ color: "var(--as-accent)" }}
                            >
                              {t("today")}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="max-h-[600px] overflow-y-auto">
                  <div
                    className="grid"
                    style={{
                      gridTemplateColumns: `58px repeat(${visibleDates.length}, minmax(0, 1fr))`,
                    }}
                  >
                    <div
                      className="relative border-r"
                      style={{
                        height: `${HOURS.length * HOUR_HEIGHT}px`,
                        borderColor: "var(--as-border)",
                      }}
                    >
                      {HOURS.map((h, idx) => (
                        <div
                          key={h}
                          className="tabular-nums absolute inset-x-0 flex justify-end pr-2 text-[11px]"
                          style={{
                            top: `${idx * HOUR_HEIGHT + 4}px`,
                            color: "var(--as-ink-muted)",
                          }}
                        >
                          {String(h).padStart(2, "0")}:00
                        </div>
                      ))}
                    </div>

                    {visibleDates.map((iso) => {
                      const evs = eventsByDate.get(iso) ?? [];
                      const isTodayCol = iso === today;
                      const now = new Date();
                      const nowMin = now.getHours() * 60 + now.getMinutes();
                      const nowTopPx =
                        ((nowMin - START_HOUR * 60) / 60) * HOUR_HEIGHT;
                      const showNow =
                        isTodayCol &&
                        nowMin >= START_HOUR * 60 &&
                        nowMin <= END_HOUR * 60;
                      return (
                        <div
                          key={iso}
                          className="relative border-r last:border-r-0"
                          style={{
                            height: `${HOURS.length * HOUR_HEIGHT}px`,
                            borderColor: "var(--as-hairline)",
                            backgroundColor: isTodayCol
                              ? "color-mix(in oklab, var(--as-accent) 4%, transparent)"
                              : undefined,
                          }}
                        >
                          {showNow && (
                            <>
                              <span
                                className="pointer-events-none absolute -left-1 z-20 h-2 w-2 -translate-y-1 rounded-full"
                                style={{
                                  top: `${nowTopPx}px`,
                                  backgroundColor: "var(--as-warm)",
                                }}
                              />
                              <div
                                className="pointer-events-none absolute inset-x-0 z-[5] h-[1.5px] opacity-80"
                                style={{
                                  top: `${nowTopPx}px`,
                                  backgroundColor: "var(--as-warm)",
                                }}
                              />
                            </>
                          )}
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
                                className="absolute inset-x-0 cursor-pointer border-b transition"
                                style={{
                                  top: `${idx * HOUR_HEIGHT}px`,
                                  height: `${HOUR_HEIGHT}px`,
                                  borderColor: "var(--as-hairline)",
                                  backgroundColor: isHover
                                    ? "var(--as-accent-soft)"
                                    : undefined,
                                }}
                              />
                            );
                          })}

                          {evs.map((ev) => {
                            const startMin = parseMinutes(ev.startTime);
                            const endMin = Math.max(startMin + 30, parseMinutes(ev.endTime));
                            const topPx =
                              ((startMin - START_HOUR * 60) / 60) * HOUR_HEIGHT;
                            const heightPx = Math.max(
                              36,
                              ((endMin - startMin) / 60) * HOUR_HEIGHT - 4
                            );
                            if (topPx < 0 || topPx > HOURS.length * HOUR_HEIGHT) return null;
                            const st = COLOR_STYLES[ev.color] ?? COLOR_STYLES.indigo;

                            return (
                              <div
                                key={ev.id}
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.effectAllowed = "move";
                                  e.dataTransfer.setData(
                                    "text/plain",
                                    JSON.stringify({ kind: "event", id: ev.id })
                                  );
                                  setDragPayload({ kind: "event", event: ev });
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
                                  top: `${topPx + 2}px`,
                                  height: `${heightPx}px`,
                                  backgroundColor: st.bg,
                                  borderLeft: `3px solid ${st.dot}`,
                                }}
                                className="group absolute right-1 left-1 z-10 flex cursor-grab flex-col justify-between overflow-hidden rounded-[9px] px-2 py-1 text-[11px] transition hover:brightness-97 active:cursor-grabbing"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="truncate font-semibold">
                                      {ev.title}
                                    </span>
                                    {ev.meetingUrl && (
                                      <a
                                        href={ev.meetingUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        style={{ color: "var(--as-accent)" }}
                                      >
                                        <ExternalLink className="h-3 w-3 shrink-0" />
                                      </a>
                                    )}
                                  </div>
                                  <div
                                    className="tabular-nums text-[10px]"
                                    style={{ color: "var(--as-ink-secondary)" }}
                                  >
                                    {ev.startTime}–{ev.endTime}
                                  </div>
                                </div>

                                {heightPx >= 52 &&
                                  (ev.linkedTaskIds.length > 0 ||
                                    ev.linkedNoteIds.length > 0) && (
                                    <div className="flex items-center gap-1.5 text-[10px]">
                                      {ev.linkedTaskIds.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onNavigate("tasks");
                                          }}
                                          className="inline-flex items-center gap-0.5 rounded px-1"
                                          style={{ backgroundColor: "var(--as-surface)" }}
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
                                          className="inline-flex items-center gap-0.5 rounded px-1"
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

                                {/* 底部拖拽改时长手柄 */}
                                <div
                                  title={locale === "zh-CN" ? "上下拖动调整时长" : "Drag to resize"}
                                  onMouseDown={(e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    setResizing({
                                      eventId: ev.id,
                                      startY: e.clientY,
                                      startMin,
                                      origEndMin: endMin,
                                    });
                                  }}
                                  className="absolute inset-x-2 bottom-0 h-2 cursor-ns-resize opacity-0 transition group-hover:opacity-100"
                                >
                                  <div
                                    className="mx-auto mt-0.5 h-1 w-8 rounded-full"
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

        {/* 右侧待排期任务侧栏 */}
        <aside className="as-card flex w-full shrink-0 flex-col rounded-2xl p-4 xl:w-64">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold">{t("calUnscheduled")}</h3>
            <span
              className="tabular-nums rounded-full px-2 py-0.5 text-xs font-semibold"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                color: "var(--as-ink-secondary)",
              }}
            >
              {unscheduledTasks.length}
            </span>
          </div>

          <div className="space-y-2">
            {unscheduledTasks.map((task) => (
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
                }}
                className="cursor-grab rounded-xl border p-2.5 text-xs transition hover:border-[var(--as-accent)] active:cursor-grabbing"
                style={{ borderColor: "var(--as-border)" }}
              >
                <div className="font-medium">{task.title}</div>
                <button
                  type="button"
                  onClick={() => handleScheduleTask(task)}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                  style={{
                    backgroundColor: "var(--as-accent-soft)",
                    color: "var(--as-accent)",
                  }}
                >
                  <CalendarPlus className="h-3 w-3" />
                  <span>{t("calScheduleCurrent")}</span>
                </button>
              </div>
            ))}
          </div>
        </aside>
      </div>

      {/* 新建 / 编辑日程弹窗 */}
      {draft && (
        <div
          onClick={() => setDraft(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveDraft}
            className="as-card w-full max-w-lg rounded-2xl p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {draft.id ? t("calEditEvent") : t("calNewEvent")}
              </h3>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded-lg p-1 hover:bg-[var(--as-surface-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div
                className="mb-3 rounded-xl px-3 py-2 text-xs"
                style={{
                  backgroundColor: "var(--as-warm-soft)",
                  color: "var(--as-warm)",
                }}
              >
                {formError}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <input
                autoFocus
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder={t("calEventTitle")}
                className="as-input w-full rounded-xl px-3 py-2 text-sm font-medium"
              />

              <div className="grid grid-cols-3 gap-2">
                <input
                  type="date"
                  value={draft.date}
                  onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                  className="as-input rounded-xl px-2.5 py-2"
                />
                <input
                  type="time"
                  value={draft.startTime}
                  onChange={(e) => setDraft({ ...draft, startTime: e.target.value })}
                  className="as-input rounded-xl px-2.5 py-2"
                />
                <input
                  type="time"
                  value={draft.endTime}
                  onChange={(e) => setDraft({ ...draft, endTime: e.target.value })}
                  className="as-input rounded-xl px-2.5 py-2"
                />
              </div>

              <div className="flex items-center gap-2">
                <span style={{ color: "var(--as-ink-muted)" }}>{t("calColor")}:</span>
                {(["indigo", "emerald", "amber", "rose"] as EventColor[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setDraft({ ...draft, color: c })}
                    className="h-6 w-6 rounded-full"
                    style={{
                      backgroundColor: COLOR_STYLES[c].dot,
                      outline: draft.color === c ? "2px solid var(--as-ink)" : "none",
                      outlineOffset: "2px",
                    }}
                  />
                ))}
              </div>

              <input
                value={draft.meetingUrl}
                onChange={(e) => setDraft({ ...draft, meetingUrl: e.target.value })}
                placeholder={t("calMeetingUrl")}
                className="as-input w-full rounded-xl px-3 py-2"
              />

              <div className="grid grid-cols-2 gap-3">
                <div
                  className="max-h-32 overflow-y-auto rounded-xl border p-2.5"
                  style={{ borderColor: "var(--as-border)" }}
                >
                  <div
                    className="mb-1.5 font-semibold"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    {t("calLinkTasks")}
                  </div>
                  {workspace.tasks.map((task) => (
                    <label
                      key={task.id}
                      className="flex cursor-pointer items-center gap-1.5 py-0.5"
                    >
                      <input
                        type="checkbox"
                        checked={draft.linkedTaskIds.includes(task.id)}
                        onChange={() =>
                          setDraft({
                            ...draft,
                            linkedTaskIds: draft.linkedTaskIds.includes(task.id)
                              ? draft.linkedTaskIds.filter((id) => id !== task.id)
                              : [...draft.linkedTaskIds, task.id],
                          })
                        }
                        className="accent-[var(--as-accent)]"
                      />
                      <span className="truncate">{task.title}</span>
                    </label>
                  ))}
                </div>

                <div
                  className="max-h-32 overflow-y-auto rounded-xl border p-2.5"
                  style={{ borderColor: "var(--as-border)" }}
                >
                  <div
                    className="mb-1.5 font-semibold"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    {t("calLinkNotes")}
                  </div>
                  {workspace.notes.map((n) => (
                    <label
                      key={n.id}
                      className="flex cursor-pointer items-center gap-1.5 py-0.5"
                    >
                      <input
                        type="checkbox"
                        checked={draft.linkedNoteIds.includes(n.id)}
                        onChange={() =>
                          setDraft({
                            ...draft,
                            linkedNoteIds: draft.linkedNoteIds.includes(n.id)
                              ? draft.linkedNoteIds.filter((id) => id !== n.id)
                              : [...draft.linkedNoteIds, n.id],
                          })
                        }
                        className="accent-[var(--as-accent)]"
                      />
                      <span className="truncate">
                        {n.icon} {n.title}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between">
              <div>
                {draft.id && (
                  <button
                    type="button"
                    onClick={() => {
                      store.deleteEvent(draft.id!);
                      setDraft(null);
                    }}
                    className="flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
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
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-xs"
                >
                  {t("cancel")}
                </button>
                <button
                  type="submit"
                  className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium"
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
