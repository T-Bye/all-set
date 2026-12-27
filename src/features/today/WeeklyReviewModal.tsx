import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  CalendarBlank,
  Check,
  CheckCircle,
  Fire,
  NotePencil,
  Notebook,
  X,
} from "@phosphor-icons/react";
import { ModalShell, PRIORITY_TONES, SegmentGroup } from "@shared/components/UiPrimitives";
import type { Locale, NoteBlock, WorkspaceSnapshot } from "@shared/types/workspace";
import {
  buildWeeklyReview,
  formatMinutesLabel,
  formatWeeklyReviewBlocks,
  formatWeeklyReviewTitle,
} from "@shared/utils/weeklyReview";

export interface WeeklyReviewModalProps {
  workspace: WorkspaceSnapshot;
  locale?: Locale;
  onClose: () => void;
  onSaveAsNote?: (title: string, blocks: NoteBlock[]) => string | void;
  onOpenNote?: (noteId: string) => void;
}

function formatRangeShort(startISO: string, endISO: string): string {
  const sM = Number(startISO.slice(5, 7));
  const sD = Number(startISO.slice(8, 10));
  const eM = Number(endISO.slice(5, 7));
  const eD = Number(endISO.slice(8, 10));
  return `${sM}/${sD} – ${eM}/${eD}`;
}

export function WeeklyReviewModal({
  workspace,
  locale = "zh-CN",
  onClose,
  onSaveAsNote,
  onOpenNote,
}: WeeklyReviewModalProps) {
  const isZh = locale === "zh-CN";
  const [period, setPeriod] = useState<"current" | "last">("current");
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [savedFlag, setSavedFlag] = useState(false);

  const weekOffset = period === "current" ? 0 : -1;
  const summary = useMemo(
    () => buildWeeklyReview(workspace, weekOffset),
    [workspace, weekOffset]
  );

  const handlePeriodChange = (next: "current" | "last") => {
    setPeriod(next);
    setSavedFlag(false);
    setSavedNoteId(null);
  };

  const handleSaveAsNote = () => {
    if (!onSaveAsNote) return;
    const title = formatWeeklyReviewTitle(summary, locale);
    const blocks = formatWeeklyReviewBlocks(summary, locale);
    const createdId = onSaveAsNote(title, blocks);
    setSavedFlag(true);
    if (typeof createdId === "string" && createdId) {
      setSavedNoteId(createdId);
    }
  };

  const metrics = [
    {
      key: "tasks",
      label: isZh ? "已完成待办" : "Tasks Done",
      value: `${summary.completedTasksCount}`,
      sub:
        summary.totalTasksCount > 0
          ? isZh
            ? `完成率 ${summary.taskCompletionRate}%（共 ${summary.totalTasksCount} 项）`
            : `${summary.taskCompletionRate}% of ${summary.totalTasksCount}`
          : isZh
            ? "本周暂无待办"
            : "No tasks this week",
      accent: "var(--as-accent)",
      soft: "var(--as-accent-soft)",
      icon: CheckCircle,
    },
    {
      key: "events",
      label: isZh ? "日程安排" : "Scheduled",
      value: isZh ? `${summary.eventCount} 场` : `${summary.eventCount}`,
      sub:
        summary.totalEventMinutes > 0
          ? isZh
            ? `累计 ${formatMinutesLabel(summary.totalEventMinutes, locale)}`
            : `${formatMinutesLabel(summary.totalEventMinutes, locale)} total`
          : isZh
            ? "暂无日程记录"
            : "Open schedule",
      accent: "var(--as-warm)",
      soft: "var(--as-warm-soft)",
      icon: CalendarBlank,
    },
    {
      key: "habits",
      label: isZh ? "习惯打卡" : "Habits",
      value: isZh ? `${summary.habitCheckins} 次` : `${summary.habitCheckins}`,
      sub:
        summary.habitTargetTotal > 0
          ? isZh
            ? `达标 ${summary.habitCompletionRate}% · 连胜 ${summary.bestHabitStreak} 天`
            : `${summary.habitCompletionRate}% · Best ${summary.bestHabitStreak}d`
          : isZh
            ? "暂未设置习惯"
            : "No habits yet",
      accent: "var(--as-sage)",
      soft: "var(--as-sage-soft)",
      icon: Fire,
    },
    {
      key: "notes",
      label: isZh ? "笔记沉淀" : "Notes",
      value: isZh ? `${summary.notesCount} 篇` : `${summary.notesCount}`,
      sub: isZh ? "本周新建或更新" : "Created or updated",
      accent: "var(--as-ochre)",
      soft: "var(--as-ochre-soft)",
      icon: Notebook,
    },
  ];

  return (
    <ModalShell onClose={onClose} maxWidth="max-w-2xl" testId="weekly-review-modal">
      {/* Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
        style={{ borderBottom: "1px solid var(--as-hairline)" }}
      >
        <div className="flex items-center gap-2.5">
          <h2 className="text-[17px] font-semibold tracking-[-0.02em]">
            {isZh ? "周复盘" : "Weekly Review"}
          </h2>
          <span
            className="tabular-nums rounded-full px-2.5 py-0.5 text-[11.5px] font-medium"
            style={{
              backgroundColor: "var(--as-surface-subtle)",
              color: "var(--as-ink-secondary)",
            }}
          >
            {formatRangeShort(summary.weekStart, summary.weekEnd)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <SegmentGroup
            value={period}
            onChange={handlePeriodChange}
            testIdPrefix="weekly-review-period"
            options={[
              { value: "current", label: isZh ? "本周" : "This Week" },
              { value: "last", label: isZh ? "上周" : "Last Week" },
            ]}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? "关闭" : "Close"}
            className="as-icon-btn flex h-8 w-8 items-center justify-center rounded-lg"
          >
            <X className="h-4 w-4" weight="bold" />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="max-h-[64vh] space-y-5 overflow-y-auto px-6 py-5">
        {/* 4 Metric Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {metrics.map((m) => {
            const Icon = m.icon;
            return (
              <div
                key={m.key}
                data-testid={`weekly-metric-${m.key}`}
                className="rounded-xl p-3.5"
                style={{
                  backgroundColor: "var(--as-surface-subtle)",
                  border: "1px solid var(--as-hairline)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[11.5px] font-medium"
                    style={{ color: "var(--as-ink-secondary)" }}
                  >
                    {m.label}
                  </span>
                  <span
                    className="flex h-6 w-6 items-center justify-center rounded-lg"
                    style={{ backgroundColor: m.soft, color: m.accent }}
                  >
                    <Icon className="h-3.5 w-3.5" weight="duotone" />
                  </span>
                </div>
                <div className="tabular-nums mt-2 text-[22px] font-semibold leading-tight tracking-[-0.02em]">
                  {m.value}
                </div>
                <div
                  className="tabular-nums mt-1 truncate text-[11px]"
                  style={{ color: "var(--as-ink-muted)" }}
                >
                  {m.sub}
                </div>
              </div>
            );
          })}
        </div>

        {/* Completed Highlights */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <h3
              className="text-[12.5px] font-semibold tracking-[-0.01em]"
              style={{ color: "var(--as-ink)" }}
            >
              {isZh ? "完成亮点" : "Completed Highlights"}
            </h3>
            <span className="tabular-nums text-[11.5px]" style={{ color: "var(--as-ink-muted)" }}>
              {isZh
                ? `${summary.completedTasksCount} 项已完成`
                : `${summary.completedTasksCount} completed`}
            </span>
          </div>

          {summary.completedTasks.length === 0 ? (
            <div
              className="rounded-xl px-4 py-6 text-center text-[12.5px]"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                color: "var(--as-ink-muted)",
                border: "1px dashed var(--as-border)",
              }}
            >
              {isZh
                ? "这一周还没有勾选完成的待办，稳住节奏慢慢推进。"
                : "No completed tasks for this week yet."}
            </div>
          ) : (
            <div
              className="overflow-hidden rounded-xl"
              style={{
                backgroundColor: "var(--as-surface)",
                border: "1px solid var(--as-hairline)",
              }}
            >
              {summary.completedTasks.slice(0, 8).map((task) => {
                const prio = PRIORITY_TONES[task.priority];
                return (
                  <div
                    key={task.id}
                    className="as-list-row flex items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                        style={{
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent-text, var(--as-accent))",
                        }}
                      >
                        <Check className="h-2.5 w-2.5" weight="bold" />
                      </span>
                      <span className="truncate text-[13px] font-medium">{task.title}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {task.tags.slice(0, 2).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md px-1.5 py-0.5 text-[10.5px]"
                          style={{
                            backgroundColor: "var(--as-surface-subtle)",
                            color: "var(--as-ink-secondary)",
                          }}
                        >
                          #{tag}
                        </span>
                      ))}
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: prio.dot }}
                        title={task.priority}
                      />
                    </div>
                  </div>
                );
              })}
              {summary.completedTasks.length > 8 && (
                <div
                  className="px-3.5 py-2 text-center text-[11.5px]"
                  style={{
                    color: "var(--as-ink-muted)",
                    borderTop: "1px solid var(--as-hairline)",
                  }}
                >
                  {isZh
                    ? `还有 ${summary.completedTasks.length - 8} 项将在周复盘笔记中完整保留`
                    : `+${summary.completedTasks.length - 8} more included in the saved review note`}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Habits & Notes Compact Row */}
        {(summary.habits.length > 0 || summary.notes.length > 0) && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Habits Summary */}
            <div
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                border: "1px solid var(--as-hairline)",
              }}
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[12px] font-semibold">
                  {isZh ? "习惯节奏" : "Habits"}
                </span>
                <span className="tabular-nums text-[11px]" style={{ color: "var(--as-ink-muted)" }}>
                  {summary.habitCompletionRate}%
                </span>
              </div>
              {summary.habits.length === 0 ? (
                <p className="text-[12px]" style={{ color: "var(--as-ink-muted)" }}>
                  {isZh ? "暂未添加习惯" : "No habits yet"}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {summary.habits.slice(0, 4).map((h) => (
                    <div key={h.id} className="flex items-center justify-between text-[12px]">
                      <span className="truncate" style={{ color: "var(--as-ink-secondary)" }}>
                        {h.name}
                      </span>
                      <span className="tabular-nums shrink-0 font-medium">
                        {h.checkins}/7
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Notes Summary */}
            <div
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                border: "1px solid var(--as-hairline)",
              }}
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[12px] font-semibold">
                  {isZh ? "本周笔记" : "Updated Notes"}
                </span>
                <span className="tabular-nums text-[11px]" style={{ color: "var(--as-ink-muted)" }}>
                  {summary.notesCount}
                </span>
              </div>
              {summary.notes.length === 0 ? (
                <p className="text-[12px]" style={{ color: "var(--as-ink-muted)" }}>
                  {isZh ? "本周暂无更新的笔记" : "No notes updated this week"}
                </p>
              ) : (
                <div className="space-y-1">
                  {summary.notes.slice(0, 4).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      disabled={!onOpenNote}
                      onClick={() => {
                        if (!onOpenNote) return;
                        onOpenNote(n.id);
                        onClose();
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-1.5 py-0.5 text-left text-[12px] transition hover:bg-[var(--as-nav-hover-bg)] disabled:cursor-default"
                    >
                      <span className="truncate" style={{ color: "var(--as-ink-secondary)" }}>
                        {n.icon} {n.title}
                      </span>
                      {onOpenNote && (
                        <ArrowUpRight
                          className="h-3 w-3 shrink-0"
                          style={{ color: "var(--as-ink-muted)" }}
                        />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5"
        style={{
          borderTop: "1px solid var(--as-hairline)",
          backgroundColor: "var(--as-surface-subtle)",
        }}
      >
        <span className="text-[12px]" style={{ color: "var(--as-ink-muted)" }}>
          {savedFlag
            ? isZh
              ? "已生成并保存到你的笔记列表中"
              : "Saved to your Notes"
            : isZh
              ? "将本周数据与反思模板一键沉淀为笔记"
              : "Save metrics and reflection prompts as a structured note"}
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-[12.5px] font-medium"
          >
            {isZh ? "关闭" : "Close"}
          </button>

          {savedFlag && savedNoteId && onOpenNote ? (
            <button
              type="button"
              data-testid="weekly-review-open-note"
              onClick={() => {
                onOpenNote(savedNoteId);
                onClose();
              }}
              className="as-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-[12.5px] font-medium"
            >
              <ArrowUpRight className="h-3.5 w-3.5" weight="bold" />
              <span>{isZh ? "打开复盘笔记" : "Open Review Note"}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="weekly-review-save-note"
              disabled={!onSaveAsNote || savedFlag}
              onClick={handleSaveAsNote}
              className="as-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-[12.5px] font-medium disabled:opacity-60"
            >
              {savedFlag ? (
                <>
                  <Check className="h-3.5 w-3.5" weight="bold" />
                  <span>{isZh ? "已存为笔记" : "Saved"}</span>
                </>
              ) : (
                <>
                  <NotePencil className="h-3.5 w-3.5" weight="bold" />
                  <span>{isZh ? "存为周复盘笔记" : "Save as Review Note"}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
