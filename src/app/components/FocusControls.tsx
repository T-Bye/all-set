import { useEffect, useRef, useState } from "react";
import { Check, Coffee, Pause, Play, Timer, X } from "lucide-react";
import {
  formatFocusClock,
  type FocusTimerController,
} from "@shared/focus/useFocusTimer";
import type { Locale } from "@shared/types/workspace";

interface FocusHeaderPillProps {
  focus: FocusTimerController;
  locale: Locale;
}

export function FocusHeaderPill({ focus, locale }: FocusHeaderPillProps) {
  const { session } = focus;
  const isZh = locale === "zh-CN";
  const [popoverOpen, setPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopoverOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [popoverOpen]);

  // 100% invisible when idle
  if (!session) return null;

  const isBreak = session.mode === "break";
  const dotColor = !session.running
    ? "var(--as-ink-muted)"
    : isBreak
      ? "var(--as-sage)"
      : "var(--as-accent)";

  return (
    <div ref={containerRef} className="relative flex items-center">
      <div
        data-testid="focus-header-pill"
        className="flex h-8 items-center gap-1 rounded-full border pl-2.5 pr-1 text-[12px] transition"
        style={{
          backgroundColor: isBreak
            ? "var(--as-sage-soft)"
            : "var(--as-accent-soft)",
          borderColor: isBreak
            ? "color-mix(in oklab, var(--as-sage) 35%, transparent)"
            : "var(--as-accent-border)",
          color: "var(--as-ink)",
        }}
      >
        <button
          type="button"
          data-testid="focus-pill-trigger"
          onClick={() => setPopoverOpen((v) => !v)}
          className="flex items-center gap-1.5 pr-1 text-left transition hover:opacity-85"
          title={isZh ? "切换专注时长或心流正计时" : "Switch focus mode"}
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              session.running ? "animate-pulse" : ""
            }`}
            style={{ backgroundColor: dotColor }}
          />
          <span
            className="tabular-nums font-semibold tracking-tight"
            style={{ color: isBreak ? "var(--as-sage)" : "var(--as-accent)" }}
          >
            {formatFocusClock(session.seconds)}
          </span>
          <span
            className="hidden max-w-[128px] truncate text-[11.5px] font-medium sm:inline"
            style={{ color: "var(--as-ink-secondary)" }}
          >
            {isBreak ? (isZh ? "小憩中" : "Break") : session.taskTitle}
          </span>
        </button>

        <span
          className="h-3.5 w-px"
          style={{ backgroundColor: "var(--as-hairline)" }}
        />

        <button
          type="button"
          data-testid="focus-pause-btn"
          onClick={focus.togglePause}
          title={
            session.running
              ? isZh
                ? "暂停"
                : "Pause"
              : isZh
                ? "继续"
                : "Resume"
          }
          className="flex h-6 w-6 items-center justify-center rounded-full transition hover:bg-black/10"
          style={{ color: "var(--as-ink-secondary)" }}
        >
          {session.running ? (
            <Pause className="h-3 w-3" />
          ) : (
            <Play className="h-3 w-3" />
          )}
        </button>

        <button
          type="button"
          data-testid="focus-finish-btn"
          onClick={() => {
            setPopoverOpen(false);
            focus.finishSession();
          }}
          title={isZh ? "结束并记录本次专注" : "Finish & log focus"}
          className="flex h-6 w-6 items-center justify-center rounded-full transition hover:bg-black/10"
          style={{ color: "var(--as-sage)" }}
        >
          <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
        </button>

        <button
          type="button"
          data-testid="focus-cancel-btn"
          onClick={() => {
            setPopoverOpen(false);
            focus.cancelSession();
          }}
          title={isZh ? "关闭计时" : "Cancel timer"}
          className="flex h-6 w-6 items-center justify-center rounded-full transition hover:bg-black/10"
          style={{ color: "var(--as-ink-muted)" }}
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      {popoverOpen && (
        <div
          data-testid="focus-mode-popover"
          className="as-sheet absolute top-full right-0 z-50 mt-2 w-64 rounded-2xl border p-3.5 text-xs"
          style={{
            borderColor: "var(--as-border-strong)",
            boxShadow: "var(--as-shadow-float)",
          }}
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span
              className="truncate font-semibold"
              style={{ color: "var(--as-ink)" }}
            >
              {session.taskTitle}
            </span>
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                color: "var(--as-ink-muted)",
              }}
            >
              {session.mode === "stopwatch"
                ? isZh
                  ? "心流正计时"
                  : "Flow"
                : session.mode === "break"
                  ? isZh
                    ? "休息"
                    : "Break"
                  : isZh
                    ? "倒计时"
                    : "Timer"}
            </span>
          </div>

          <div
            className="mb-1.5 text-[11px]"
            style={{ color: "var(--as-ink-muted)" }}
          >
            {isZh ? "切换专注节奏" : "Switch rhythm"}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {([25, 45, 60] as const).map((mins) => {
              const active =
                session.mode === "countdown" && session.targetMinutes === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  data-testid={`focus-mode-${mins}`}
                  onClick={() => {
                    focus.switchMode("countdown", mins);
                    setPopoverOpen(false);
                  }}
                  className="rounded-xl border py-1.5 text-center text-[11.5px] font-medium transition hover:border-[var(--as-border-strong)]"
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
                >
                  {isZh ? `${mins} 分` : `${mins}m`}
                </button>
              );
            })}
          </div>

          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-testid="focus-mode-stopwatch"
              onClick={() => {
                focus.switchMode("stopwatch");
                setPopoverOpen(false);
              }}
              className="flex items-center justify-center gap-1 rounded-xl border py-1.5 text-[11.5px] font-medium transition hover:border-[var(--as-border-strong)]"
              style={
                session.mode === "stopwatch"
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
            >
              <Timer className="h-3 w-3" />
              <span>{isZh ? "心流正计时" : "Flow"}</span>
            </button>

            <button
              type="button"
              data-testid="focus-mode-break"
              onClick={() => {
                focus.switchMode("break", 5);
                setPopoverOpen(false);
              }}
              className="flex items-center justify-center gap-1 rounded-xl border py-1.5 text-[11.5px] font-medium transition hover:border-[var(--as-border-strong)]"
              style={
                session.mode === "break"
                  ? {
                      backgroundColor: "var(--as-sage-soft)",
                      borderColor:
                        "color-mix(in oklab, var(--as-sage) 35%, transparent)",
                      color: "var(--as-sage)",
                    }
                  : {
                      backgroundColor: "var(--as-surface-subtle)",
                      borderColor: "transparent",
                      color: "var(--as-ink-secondary)",
                    }
              }
            >
              <Coffee className="h-3 w-3" />
              <span>{isZh ? "休息 5 分" : "5m break"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface FocusCompleteCardProps {
  focus: FocusTimerController;
  locale: Locale;
  onCompleteTask: (taskId: string) => void;
}

export function FocusCompleteCard({
  focus,
  locale,
  onCompleteTask,
}: FocusCompleteCardProps) {
  const { completedNotice } = focus;
  const isZh = locale === "zh-CN";

  if (!completedNotice) return null;

  const { taskId, taskTitle, minutesLogged, wasBreak } = completedNotice;

  return (
    <div
      data-testid="focus-complete-card"
      className="as-sheet fixed top-[64px] right-5 z-50 w-[332px] rounded-2xl border p-4 text-xs"
      style={{
        borderColor: "var(--as-border-strong)",
        boxShadow: "var(--as-shadow-float)",
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
            style={{
              backgroundColor: wasBreak
                ? "var(--as-sage-soft)"
                : "var(--as-accent-soft)",
              color: wasBreak ? "var(--as-sage)" : "var(--as-accent)",
            }}
          >
            {wasBreak ? (
              <Coffee className="h-3.5 w-3.5" />
            ) : (
              <Timer className="h-3.5 w-3.5" />
            )}
          </span>
          <div>
            <div className="text-[13px] font-semibold">
              {wasBreak
                ? isZh
                  ? "小憩结束"
                  : "Break finished"
                : minutesLogged > 0
                  ? isZh
                    ? `专注完成 · 计入 ${minutesLogged} 分钟`
                    : `Focus done · +${minutesLogged}m`
                  : isZh
                    ? "专注结束"
                    : "Focus ended"}
            </div>
            <div
              className="mt-0.5 max-w-[230px] truncate text-[11.5px]"
              style={{ color: "var(--as-ink-secondary)" }}
            >
              {taskTitle}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={focus.dismissCompleted}
          aria-label={isZh ? "关闭" : "Close"}
          className="as-icon-btn rounded-lg p-1"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
        {!wasBreak && taskId && (
          <button
            type="button"
            data-testid="focus-complete-task-btn"
            onClick={() => {
              onCompleteTask(taskId);
              focus.dismissCompleted();
            }}
            className="as-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11.5px] font-medium"
          >
            <Check className="h-3 w-3" strokeWidth={2.5} />
            <span>{isZh ? "标为完成" : "Mark done"}</span>
          </button>
        )}

        <button
          type="button"
          data-testid="focus-extend-15-btn"
          onClick={() =>
            focus.startFocus({
              taskId,
              taskTitle,
              mode: "countdown",
              minutes: 15,
            })
          }
          className="as-btn-ghost rounded-xl px-2.5 py-1.5 text-[11.5px] font-medium"
        >
          {isZh ? "再专注 15 分钟" : "+15m focus"}
        </button>

        {!wasBreak && (
          <button
            type="button"
            data-testid="focus-break-5-btn"
            onClick={() =>
              focus.startFocus({
                taskId,
                taskTitle,
                mode: "break",
                minutes: 5,
              })
            }
            className="as-btn-ghost rounded-xl px-2.5 py-1.5 text-[11.5px] font-medium"
          >
            {isZh ? "休息 5 分钟" : "5m break"}
          </button>
        )}

        <button
          type="button"
          onClick={focus.dismissCompleted}
          className="ml-auto rounded-xl px-2 py-1.5 text-[11.5px] font-medium transition hover:bg-[var(--as-surface-subtle)]"
          style={{ color: "var(--as-ink-muted)" }}
        >
          {isZh ? "结束" : "Done"}
        </button>
      </div>
    </div>
  );
}
