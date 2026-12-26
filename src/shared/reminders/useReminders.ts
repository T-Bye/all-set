import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_REMINDER_SETTINGS } from "@shared/api/seed";
import { sendNativeNotification } from "@shared/api/tauriBridge";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import { createId, getTodayISO } from "@shared/utils/date";
import { eventOccursOnDate } from "@shared/utils/recurrence";

export type ReminderKind = "event" | "task" | "habit" | "test";

export interface ActiveReminder {
  id: string;
  kind: ReminderKind;
  title: string;
  subtitle: string;
  timeLabel?: string;
  meetingUrl?: string;
  taskId?: string;
  eventId?: string;
}

interface SnoozedItem {
  dueAt: number;
  reminder: ActiveReminder;
}

function parseMinutes(hhmm: string): number | null {
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function getFiredKey(today: string): string {
  return `allset.reminders.fired.${today}`;
}

function loadFiredSet(today: string): Set<string> {
  try {
    const raw = localStorage.getItem(getFiredKey(today));
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as string[];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveFiredSet(today: string, set: Set<string>) {
  try {
    localStorage.setItem(getFiredKey(today), JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage quota errors
  }
}

/** Synthesize a calm, gentle two-note chime via Web Audio API (zero external audio files). */
export function playGentleChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number, peak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.02);
    };

    // Soft warm fifth interval (E5 -> B5)
    playTone(659.25, now, 0.42, 0.08);
    playTone(987.77, now + 0.14, 0.55, 0.065);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
  } catch {
    // ignore browser autoplay restriction
  }
}

export function useReminders(store: WorkspaceStore) {
  const { workspace, settings, locale, ready } = store;
  const isZh = locale === "zh-CN";
  const cfg = {
    ...DEFAULT_REMINDER_SETTINGS,
    ...(settings.reminders ?? {}),
  };

  const [activeReminders, setActiveReminders] = useState<ActiveReminder[]>([]);
  const snoozedRef = useRef<SnoozedItem[]>([]);

  const deliverReminder = useCallback(
    (item: ActiveReminder) => {
      setActiveReminders((prev) => {
        if (prev.some((x) => x.id === item.id)) return prev;
        return [item, ...prev].slice(0, 4);
      });
      if (cfg.sound) {
        playGentleChime();
      }
      if (cfg.nativeNotification) {
        void sendNativeNotification(item.title, item.subtitle);
      }
    },
    [cfg.sound, cfg.nativeNotification]
  );

  const dismissReminder = useCallback((id: string) => {
    setActiveReminders((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const snoozeReminder = useCallback((item: ActiveReminder, minutes: number) => {
    setActiveReminders((prev) => prev.filter((r) => r.id !== item.id));
    snoozedRef.current.push({
      dueAt: Date.now() + minutes * 60_000,
      reminder: { ...item, id: createId("rem-snooze") },
    });
  }, []);

  const triggerTestReminder = useCallback(() => {
    const nowStr = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    const nextEvent = workspace.events.find((e) => e.date === getTodayISO());
    deliverReminder({
      id: createId("rem-test"),
      kind: "test",
      title: isZh ? "这是一条 All Set 提醒测试" : "All Set Reminder Test",
      subtitle: nextEvent
        ? isZh
          ? `日程、任务与习惯提醒已就绪 · 今日下一项：${nextEvent.startTime} ${nextEvent.title}`
          : `Reminders are ready · Next today: ${nextEvent.startTime} ${nextEvent.title}`
        : isZh
          ? "应用内卡片、轻提示音与系统桌面通知通道均已打通"
          : "In-app card, soft chime, and native OS notifications are ready",
      timeLabel: nowStr,
      meetingUrl: nextEvent?.meetingUrl,
    });
  }, [deliverReminder, isZh, workspace.events]);

  useEffect(() => {
    if (!ready || !cfg.enabled) return;

    const tick = () => {
      const now = new Date();
      const nowMs = now.getTime();
      const today = getTodayISO();
      const nowMin = now.getHours() * 60 + now.getMinutes();

      // 1. Check snoozed reminders first
      if (snoozedRef.current.length > 0) {
        const due: SnoozedItem[] = [];
        const later: SnoozedItem[] = [];
        for (const entry of snoozedRef.current) {
          if (entry.dueAt <= nowMs) due.push(entry);
          else later.push(entry);
        }
        snoozedRef.current = later;
        for (const d of due) {
          deliverReminder(d.reminder);
        }
      }

      const fired = loadFiredSet(today);
      let firedChanged = false;

      // 2. Calendar event reminders (including recurring occurrences on today)
      for (const ev of workspace.events) {
        if (!eventOccursOnDate(ev, today)) continue;
        const startMin = parseMinutes(ev.startTime);
        if (startMin === null) continue;
        const leadMin =
          ev.reminderMinutes === null
            ? -1
            : (ev.reminderMinutes ?? cfg.eventMinutesBefore);
        if (leadMin < 0) continue;

        const triggerMin = Math.max(0, startMin - leadMin);
        const dedupKey = `ev:${ev.id}:${today}:${triggerMin}`;
        if (fired.has(dedupKey)) continue;

        if (nowMin >= triggerMin && nowMin <= startMin + 5) {
          fired.add(dedupKey);
          firedChanged = true;
          const diff = startMin - nowMin;
          const timingNote =
            diff > 0
              ? isZh
                ? `${diff} 分钟后开始`
                : `Starts in ${diff}m`
              : isZh
                ? "即将开始"
                : "Starting now";
          deliverReminder({
            id: createId("rem-ev"),
            kind: "event",
            title: ev.title,
            subtitle: `${ev.startTime}–${ev.endTime} · ${timingNote}`,
            timeLabel: ev.startTime,
            meetingUrl: ev.meetingUrl,
            eventId: ev.id,
          });
        }
      }

      // 3. Scheduled task reminders
      if (cfg.taskTimeReminders) {
        for (const task of workspace.tasks) {
          if (task.completed || !task.scheduledTime) continue;
          if (task.dueDate && task.dueDate !== today) continue;
          const schedMin = parseMinutes(task.scheduledTime);
          if (schedMin === null) continue;

          const dedupKey = `task:${task.id}:${today}:${schedMin}`;
          if (fired.has(dedupKey)) continue;

          if (nowMin >= schedMin && nowMin <= schedMin + 5) {
            fired.add(dedupKey);
            firedChanged = true;
            deliverReminder({
              id: createId("rem-task"),
              kind: "task",
              title: task.title,
              subtitle: isZh
                ? `计划在 ${task.scheduledTime} 开始这项待办`
                : `Scheduled at ${task.scheduledTime}`,
              timeLabel: task.scheduledTime,
              taskId: task.id,
            });
          }
        }
      }

      // 4. Daily gentle habit nudge (silent if all habits are already done today)
      if (cfg.habitReminderTime) {
        const habitMin = parseMinutes(cfg.habitReminderTime);
        if (habitMin !== null) {
          const pendingHabits = workspace.habits.filter(
            (h) => !h.completedDates.includes(today)
          );
          const dedupKey = `habit:${today}:${cfg.habitReminderTime}`;
          if (
            pendingHabits.length > 0 &&
            !fired.has(dedupKey) &&
            nowMin >= habitMin &&
            nowMin <= habitMin + 15
          ) {
            fired.add(dedupKey);
            firedChanged = true;
            const preview = pendingHabits
              .slice(0, 3)
              .map((h) => h.name)
              .join("、");
            deliverReminder({
              id: createId("rem-habit"),
              kind: "habit",
              title: isZh
                ? `还有 ${pendingHabits.length} 项习惯待打卡`
                : `${pendingHabits.length} habits left today`,
              subtitle: preview,
              timeLabel: cfg.habitReminderTime,
            });
          }
        }
      }

      if (firedChanged) {
        saveFiredSet(today, fired);
      }
    };

    tick();
    const timer = window.setInterval(tick, 15_000);
    return () => window.clearInterval(timer);
  }, [
    ready,
    cfg.enabled,
    cfg.eventMinutesBefore,
    cfg.taskTimeReminders,
    cfg.habitReminderTime,
    workspace.events,
    workspace.tasks,
    workspace.habits,
    isZh,
    deliverReminder,
  ]);

  return {
    activeReminders,
    dismissReminder,
    snoozeReminder,
    triggerTestReminder,
  };
}
