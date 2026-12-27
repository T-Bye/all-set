import { ArrowRight, Leaf, Sparkle } from "@phosphor-icons/react";
import { ModalShell } from "@shared/components/UiPrimitives";
import type { Locale } from "@shared/types/workspace";

export interface WelcomeModalProps {
  locale?: Locale;
  onStartWithSample: () => void;
  onStartBlank: () => void;
  onClose?: () => void;
}

export function WelcomeModal({
  locale = "zh-CN",
  onStartWithSample,
  onStartBlank,
  onClose,
}: WelcomeModalProps) {
  const isZh = locale === "zh-CN";
  const handleDismiss = onClose ?? onStartWithSample;

  return (
    <ModalShell onClose={handleDismiss} maxWidth="max-w-lg" testId="welcome-modal">
      <div className="px-7 pt-7 pb-6">
        {/* Subtle Crimson Seal */}
        <div
          className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl text-[15px] font-semibold"
          style={{
            backgroundColor: "var(--as-accent-soft)",
            color: "var(--as-accent-text, var(--as-accent))",
            border: "1px solid var(--as-accent-border)",
          }}
        >
          <Sparkle className="h-5 w-5" weight="duotone" />
        </div>

        <h2 className="text-[21px] font-semibold tracking-[-0.025em]">
          {isZh ? "欢迎来到 All Set" : "Welcome to All Set"}
        </h2>
        <p
          className="mt-2 text-[13.5px] leading-relaxed"
          style={{ color: "var(--as-ink-secondary)" }}
        >
          {isZh
            ? "日程、待办、习惯与双链笔记都收拢在这里，安静顺手，一切保存在本地。选一种你舒服的方式开始："
            : "Your schedule, tasks, habits, and connected notes in one calm, local-first place. Choose how you'd like to begin:"}
        </p>

        {/* Two clear start choices */}
        <div className="mt-5 space-y-3">
          <button
            type="button"
            data-testid="welcome-start-sample"
            onClick={onStartWithSample}
            className="group flex w-full items-start justify-between gap-4 rounded-xl p-4 text-left transition"
            style={{
              backgroundColor: "var(--as-accent-soft)",
              border: "1px solid var(--as-accent-border)",
            }}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className="text-[14px] font-semibold"
                  style={{ color: "var(--as-ink)" }}
                >
                  {isZh ? "带着示例数据体验" : "Start with sample data"}
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                  style={{
                    backgroundColor: "var(--as-accent)",
                    color: "var(--as-accent-fg)",
                  }}
                >
                  {isZh ? "推荐" : "Recommended"}
                </span>
              </div>
              <p
                className="mt-1 text-[12.5px] leading-relaxed"
                style={{ color: "var(--as-ink-secondary)" }}
              >
                {isZh
                  ? "预置今日日程、待办、习惯与双链笔记，几分钟即可直观感受完整节奏。"
                  : "Explore pre-filled events, tasks, habits, and notes to get a feel right away."}
              </p>
            </div>
            <ArrowRight
              className="mt-1 h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5"
              weight="bold"
              style={{ color: "var(--as-accent-text, var(--as-accent))" }}
            />
          </button>

          <button
            type="button"
            data-testid="welcome-start-blank"
            onClick={onStartBlank}
            className="group flex w-full items-start justify-between gap-4 rounded-xl p-4 text-left transition hover:bg-[var(--as-surface-hover)]"
            style={{
              backgroundColor: "var(--as-surface-subtle)",
              border: "1px solid var(--as-hairline)",
            }}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Leaf
                  className="h-4 w-4 shrink-0"
                  weight="duotone"
                  style={{ color: "var(--as-sage)" }}
                />
                <span
                  className="text-[14px] font-semibold"
                  style={{ color: "var(--as-ink)" }}
                >
                  {isZh ? "从空白空间开始" : "Start with a blank space"}
                </span>
              </div>
              <p
                className="mt-1 text-[12.5px] leading-relaxed"
                style={{ color: "var(--as-ink-secondary)" }}
              >
                {isZh
                  ? "保持清爽零干扰，直接写下你今天的第一件待办或笔记。"
                  : "Begin with a clean slate and add your very first task or note."}
              </p>
            </div>
            <ArrowRight
              className="mt-1 h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5"
              weight="bold"
              style={{ color: "var(--as-ink-muted)" }}
            />
          </button>
        </div>

        <p
          className="mt-5 text-[11.5px]"
          style={{ color: "var(--as-ink-muted)" }}
        >
          {isZh
            ? "随时可以在「设置」中恢复示例数据或导出备份，不用担心弄乱。"
            : "You can reset sample data or export a backup anytime from Settings."}
        </p>
      </div>
    </ModalShell>
  );
}
