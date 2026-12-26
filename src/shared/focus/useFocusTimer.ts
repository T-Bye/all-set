import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_REMINDER_SETTINGS } from "@shared/api/seed";
import { sendNativeNotification } from "@shared/api/tauriBridge";
import { playGentleChime } from "@shared/reminders/useReminders";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import { getTodayISO } from "@shared/utils/date";

export type FocusMode = "countdown" | "stopwatch" | "break";

export interface FocusSession {
  taskId?: string;
  taskTitle: string;
  mode: FocusMode;
  targetMinutes: number;
  /** Seconds remaining (countdown/break) OR seconds elapsed (stopwatch) */
  seconds: number;
  /** Total elapsed active focus seconds in this session (for accurate logging) */
  elapsedFocusSeconds: number;
  running: boolean;
}

export interface CompletedFocusNotice {
  taskId?: string;
  taskTitle: string;
  minutesLogged: number;
  wasBreak: boolean;
}

function getFocusStorageKey(today: string): string {
  return `allset.focus.minutes.${today}`;
}

function loadTodayFocusMinutes(today: string): number {
  try {
    const raw = localStorage.getItem(getFocusStorageKey(today));
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

function saveTodayFocusMinutes(today: string, minutes: number) {
  try {
    localStorage.setItem(getFocusStorageKey(today), String(Math.max(0, Math.floor(minutes))));
  } catch {
    // ignore storage errors
  }
}

export function formatFocusClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function useFocusTimer(store: WorkspaceStore) {
  const { settings, locale } = store;
  const isZh = locale === "zh-CN";
  const remCfg = {
    ...DEFAULT_REMINDER_SETTINGS,
    ...(settings.reminders ?? {}),
  };

  const [session, setSession] = useState<FocusSession | null>(null);
  const [completedNotice, setCompletedNotice] =
    useState<CompletedFocusNotice | null>(null);
  const [todayFocusMinutes, setTodayFocusMinutes] = useState<number>(() =>
    loadTodayFocusMinutes(getTodayISO())
  );

  // Keep latest notification prefs in ref to avoid recreating tick interval
  const prefsRef = useRef({
    sound: remCfg.sound,
    nativeNotification: remCfg.nativeNotification,
    isZh,
  });
  prefsRef.current = {
    sound: remCfg.sound,
    nativeNotification: remCfg.nativeNotification,
    isZh,
  };

  const addFocusMinutes = useCallback((deltaMinutes: number) => {
    if (deltaMinutes <= 0) return;
    const today = getTodayISO();
    setTodayFocusMinutes((prev) => {
      const next = prev + deltaMinutes;
      saveTodayFocusMinutes(today, next);
      return next;
    });
  }, []);

  const startFocus = useCallback(
    (payload: {
      taskId?: string;
      taskTitle: string;
      mode?: FocusMode;
      minutes?: number;
    }) => {
      const mode: FocusMode = payload.mode ?? "countdown";
      const targetMinutes =
        mode === "break" ? (payload.minutes ?? 5) : (payload.minutes ?? 25);
      setCompletedNotice(null);
      setSession({
        taskId: payload.taskId,
        taskTitle: payload.taskTitle,
        mode,
        targetMinutes,
        seconds: mode === "stopwatch" ? 0 : targetMinutes * 60,
        elapsedFocusSeconds: 0,
        running: true,
      });
    },
    []
  );

  const switchMode = useCallback((mode: FocusMode, minutes?: number) => {
    setSession((prev) => {
      if (!prev) return null;
      const target =
        mode === "break"
          ? (minutes ?? 5)
          : mode === "stopwatch"
            ? 0
            : (minutes ?? 25);
      return {
        ...prev,
        mode,
        targetMinutes: target,
        seconds: mode === "stopwatch" ? prev.elapsedFocusSeconds : target * 60,
        running: true,
      };
    });
  }, []);

  const togglePause = useCallback(() => {
    setSession((prev) => (prev ? { ...prev, running: !prev.running } : null));
  }, []);

  const finishSession = useCallback(() => {
    setSession((prev) => {
      if (!prev) return null;
      const logged =
        prev.mode === "break"
          ? 0
          : Math.max(
              prev.elapsedFocusSeconds >= 30 ? 1 : 0,
              Math.round(prev.elapsedFocusSeconds / 60)
            );
      if (logged > 0) {
        addFocusMinutes(logged);
      }
      if (prev.mode !== "break") {
        setCompletedNotice({
          taskId: prev.taskId,
          taskTitle: prev.taskTitle,
          minutesLogged: logged,
          wasBreak: false,
        });
      }
      return null;
    });
  }, [addFocusMinutes]);

  const cancelSession = useCallback(() => {
    setSession(null);
  }, []);

  const dismissCompleted = useCallback(() => {
    setCompletedNotice(null);
  }, []);

  useEffect(() => {
    if (!session || !session.running) return;
    const timer = window.setInterval(() => {
      setSession((prev) => {
        if (!prev || !prev.running) return prev;
        if (prev.mode === "stopwatch") {
          return {
            ...prev,
            seconds: prev.seconds + 1,
            elapsedFocusSeconds: prev.elapsedFocusSeconds + 1,
          };
        }
        // countdown or break
        const nextSec = prev.seconds - 1;
        const nextElapsed =
          prev.mode === "countdown"
            ? prev.elapsedFocusSeconds + 1
            : prev.elapsedFocusSeconds;

        if (nextSec <= 0) {
          const logged =
            prev.mode === "countdown"
              ? Math.max(1, Math.round(nextElapsed / 60))
              : 0;
          if (logged > 0) {
            const today = getTodayISO();
            setTodayFocusMinutes((cur) => {
              const updated = cur + logged;
              saveTodayFocusMinutes(today, updated);
              return updated;
            });
          }
          const { sound, nativeNotification, isZh: zh } = prefsRef.current;
          if (sound) playGentleChime();
          if (nativeNotification) {
            if (prev.mode === "break") {
              void sendNativeNotification(
                zh ? "休息结束" : "Break finished",
                zh ? "准备好继续下一段专注了吗？" : "Ready for your next focus block?"
              );
            } else {
              void sendNativeNotification(
                zh ? `专注完成（${logged} 分钟）` : `Focus complete (${logged}m)`,
                prev.taskTitle
              );
            }
          }
          setCompletedNotice({
            taskId: prev.taskId,
            taskTitle: prev.taskTitle,
            minutesLogged: logged,
            wasBreak: prev.mode === "break",
          });
          return null;
        }

        return {
          ...prev,
          seconds: nextSec,
          elapsedFocusSeconds: nextElapsed,
        };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [session?.running, session?.mode]);

  return {
    session,
    todayFocusMinutes,
    completedNotice,
    startFocus,
    switchMode,
    togglePause,
    finishSession,
    cancelSession,
    dismissCompleted,
  };
}

export type FocusTimerController = ReturnType<typeof useFocusTimer>;
