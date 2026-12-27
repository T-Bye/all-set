import {
  ArrowSquareOut,
  Bell,
  CalendarDots,
  Check,
  CheckSquare,
  Clock,
  Fire,
  X,
} from "@phosphor-icons/react";
import type { ActiveReminder } from "@shared/reminders/useReminders";
import type { Locale, NavTab } from "@shared/types/workspace";

interface ReminderToastStackProps {
  reminders: ActiveReminder[];
  locale: Locale;
  onDismiss: (id: string) => void;
  onSnooze: (item: ActiveReminder, minutes: number) => void;
  onCompleteTask: (taskId: string) => void;
  onNavigate: (tab: NavTab) => void;
}

export function ReminderToastStack({
  reminders,
  locale,
  onDismiss,
  onSnooze,
  onCompleteTask,
  onNavigate,
}: ReminderToastStackProps) {
  if (reminders.length === 0) return null;
  const isZh = locale === "zh-CN";

  return (
    <div
      data-testid="reminder-toast-stack"
      className="pointer-events-none fixed top-16 right-6 z-50 flex w-[348px] max-w-[calc(100vw-2rem)] flex-col gap-2.5"
    >
      {reminders.map((rem) => {
        const Icon =
          rem.kind === "event"
            ? CalendarDots
            : rem.kind === "task"
              ? CheckSquare
              : rem.kind === "habit"
                ? Fire
                : Bell;

        const accentColor =
          rem.kind === "habit"
            ? "var(--as-warm)"
            : rem.kind === "task"
              ? "var(--as-sage)"
              : "var(--as-accent)";

        return (
          <div
            key={rem.id}
            data-testid={`reminder-card-${rem.kind}`}
            className="as-sheet pointer-events-auto overflow-hidden rounded-2xl border p-4"
            style={{
              borderColor: "var(--as-border-strong)",
              borderLeft: `3.5px solid ${accentColor}`,
              boxShadow: "var(--as-shadow-float)",
            }}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 items-start gap-2.5">
                <div
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    backgroundColor: `color-mix(in oklab, ${accentColor} 15%, var(--as-surface-subtle))`,
                    color: accentColor,
                  }}
                >
                  <Icon className="h-4 w-4" weight="duotone" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-semibold">
                      {rem.title}
                    </span>
                    {rem.timeLabel && (
                      <span
                        className="tabular-nums shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: "var(--as-surface-subtle)",
                          color: "var(--as-ink-muted)",
                        }}
                      >
                        {rem.timeLabel}
                      </span>
                    )}
                  </div>
                  <p
                    className="mt-0.5 text-xs leading-relaxed"
                    style={{ color: "var(--as-ink-secondary)" }}
                  >
                    {rem.subtitle}
                  </p>
                </div>
              </div>

              <button
                type="button"
                aria-label={isZh ? "关闭提醒" : "Dismiss"}
                onClick={() => onDismiss(rem.id)}
                className="as-icon-btn shrink-0 rounded-lg p-1"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5">
              {rem.meetingUrl && (
                <a
                  href={rem.meetingUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => onDismiss(rem.id)}
                  className="as-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                >
                  <ArrowSquareOut className="h-3 w-3" weight="bold" />
                  <span>{isZh ? "一键入会" : "Join"}</span>
                </a>
              )}

              {rem.kind === "task" && rem.taskId && (
                <button
                  type="button"
                  onClick={() => {
                    onCompleteTask(rem.taskId!);
                    onDismiss(rem.id);
                  }}
                  className="as-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                >
                  <Check className="h-3 w-3" />
                  <span>{isZh ? "标为完成" : "Done"}</span>
                </button>
              )}

              {rem.kind === "habit" && (
                <button
                  type="button"
                  onClick={() => {
                    onNavigate("habits");
                    onDismiss(rem.id);
                  }}
                  className="as-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                >
                  <Fire className="h-3 w-3" weight="fill" />
                  <span>{isZh ? "去打卡" : "Check in"}</span>
                </button>
              )}

              <button
                type="button"
                data-testid={`reminder-snooze-${rem.kind}`}
                onClick={() => onSnooze(rem, 5)}
                className="as-btn-ghost inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
              >
                <Clock className="h-3 w-3" />
                <span>{isZh ? "5 分钟后" : "Snooze 5m"}</span>
              </button>

              <button
                type="button"
                onClick={() => onDismiss(rem.id)}
                className="as-btn-ghost rounded-lg px-2.5 py-1 text-[11px] font-medium"
              >
                {isZh ? "知道了" : "Got it"}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
