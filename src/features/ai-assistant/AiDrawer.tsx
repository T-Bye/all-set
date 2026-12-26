import { useState } from "react";
import {
  BarChart3,
  Bot,
  CalendarClock,
  Check,
  ListChecks,
  Plus,
  Send,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { DEFAULT_PROMPTS } from "@shared/api/seed";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import { createId } from "@shared/utils/date";
import {
  requestAiAssistant,
  type AiChatMessage,
  type AiPresetAction,
  type AiSuggestedTask,
} from "./aiClient";

interface AiDrawerProps {
  open: boolean;
  onClose: () => void;
  store: WorkspaceStore;
  onOpenSettings: () => void;
}

export function AiDrawer({ open, onClose, store, onOpenSettings }: AiDrawerProps) {
  const { workspace, settings, locale, t } = store;
  const enabledExts = settings.mcpServers.filter((m) => m.enabled);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [addedKeys, setAddedKeys] = useState<Set<string>>(() => new Set());

  if (!open) return null;

  const runPrompt = async (prompt: string, preset?: AiPresetAction) => {
    if (!prompt.trim() || loading) return;
    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    const userMsg: AiChatMessage = {
      id: createId("u"),
      role: "user",
      content: prompt,
      createdAt: nowTime,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);
    try {
      const res = await requestAiAssistant({
        prompt,
        preset,
        workspace,
        aiConfig: settings.ai,
        history: messages.map((m) => ({ role: m.role, content: m.content })),
      });
      setMessages((prev) => [
        ...prev,
        {
          id: createId("a"),
          role: "assistant",
          content: res.content,
          createdAt: nowTime,
          mode: res.mode,
          suggestedTasks: res.suggestedTasks,
          errorNote: res.errorNote,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleAddSuggested = (msgId: string, idx: number, task: AiSuggestedTask) => {
    const key = `${msgId}-${idx}`;
    if (addedKeys.has(key)) return;
    store.addTask({
      title: task.title,
      priority: task.priority,
      scheduledTime: task.scheduledTime,
      tags: task.tags ?? ["AI"],
    });
    setAddedKeys((prev) => new Set(prev).add(key));
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]"
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="as-card flex h-full w-full max-w-md flex-col border-l shadow-2xl"
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: "var(--as-border)" }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 items-center justify-center rounded-xl"
              style={{
                backgroundColor: "var(--as-warm-soft)",
                color: "var(--as-warm)",
              }}
            >
              <Bot className="h-4 w-4" />
            </div>
            <h3 className="text-sm font-semibold">{t("aiTitle")}</h3>
            {enabledExts.length > 0 && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: "var(--as-accent-soft)",
                  color: "var(--as-accent)",
                }}
              >
                {locale === "zh-CN"
                  ? `已授权 ${enabledExts.length} 扩展`
                  : `${enabledExts.length} ext`}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              title={t("aiConfigBtn")}
              onClick={onOpenSettings}
              className="rounded-lg p-1.5 hover:bg-[var(--as-surface-subtle)]"
              style={{ color: "var(--as-ink-muted)" }}
            >
              <Settings2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setMessages([])}
              className="rounded-lg p-1.5 hover:bg-[var(--as-surface-subtle)]"
              style={{ color: "var(--as-ink-muted)" }}
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 hover:bg-[var(--as-surface-subtle)]"
              style={{ color: "var(--as-ink-muted)" }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 三个一键指令 */}
        <div
          className="grid grid-cols-3 gap-2 border-b p-3"
          style={{ borderColor: "var(--as-border)" }}
        >
          <button
            type="button"
            onClick={() => void runPrompt(t("aiPlanToday"), "plan_today")}
            className="as-btn-ghost flex flex-col items-start gap-1 rounded-xl p-2.5 text-left text-xs font-medium"
          >
            <CalendarClock className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
            <span className="line-clamp-1">{t("aiPlanToday")}</span>
          </button>
          <button
            type="button"
            onClick={() => void runPrompt(t("aiDailyReview"), "daily_review")}
            className="as-btn-ghost flex flex-col items-start gap-1 rounded-xl p-2.5 text-left text-xs font-medium"
          >
            <BarChart3 className="h-4 w-4" style={{ color: "var(--as-sage)" }} />
            <span className="line-clamp-1">{t("aiDailyReview")}</span>
          </button>
          <button
            type="button"
            onClick={() => void runPrompt(t("aiDecompose"), "decompose_goal")}
            className="as-btn-ghost flex flex-col items-start gap-1 rounded-xl p-2.5 text-left text-xs font-medium"
          >
            <ListChecks className="h-4 w-4" style={{ color: "var(--as-warm)" }} />
            <span className="line-clamp-1">{t("aiDecompose")}</span>
          </button>
        </div>

        {/* 对话内容 */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === "user" ? "items-end" : "items-start"
              }`}
            >
              <div
                style={
                  msg.role === "user"
                    ? {
                        backgroundColor: "var(--as-accent)",
                        color: "var(--as-accent-fg)",
                      }
                    : {
                        backgroundColor: "var(--as-surface-subtle)",
                        color: "var(--as-ink)",
                      }
                }
                className="max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap"
              >
                {msg.content}
                {msg.errorNote && (
                  <div
                    className="mt-2 rounded-lg px-2 py-1 text-[10.5px]"
                    style={{
                      backgroundColor: "var(--as-warm-soft)",
                      color: "var(--as-warm)",
                    }}
                  >
                    {msg.errorNote}
                  </div>
                )}
              </div>

              {msg.suggestedTasks && msg.suggestedTasks.length > 0 && (
                <div
                  className="mt-2 w-full rounded-xl border p-3"
                  style={{ borderColor: "var(--as-border)" }}
                >
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                    <span>
                      {t("aiAddOneTask")} ({msg.suggestedTasks.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        msg.suggestedTasks?.forEach((st, idx) =>
                          handleAddSuggested(msg.id, idx, st)
                        )
                      }
                      className="as-btn-primary rounded-lg px-2 py-1 text-[11px]"
                    >
                      + {t("aiAddAllTasks")}
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {msg.suggestedTasks.map((st, idx) => {
                      const added = addedKeys.has(`${msg.id}-${idx}`);
                      return (
                        <div
                          key={idx}
                          className="as-subtle flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs"
                        >
                          <span className="min-w-0 flex-1 truncate">{st.title}</span>
                          <button
                            type="button"
                            disabled={added}
                            onClick={() => handleAddSuggested(msg.id, idx, st)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
                            style={
                              added
                                ? {
                                    backgroundColor: "var(--as-sage-soft)",
                                    color: "var(--as-sage)",
                                  }
                                : {
                                    backgroundColor: "var(--as-accent-soft)",
                                    color: "var(--as-accent)",
                                  }
                            }
                          >
                            {added ? (
                              <>
                                <Check className="h-3 w-3" />
                                <span>{t("aiAdded")}</span>
                              </>
                            ) : (
                              <>
                                <Plus className="h-3 w-3" />
                                <span>{t("add")}</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* 底部输入框 + 常用提示语快捷胶囊 */}
        <div
          className="border-t p-3.5"
          style={{ borderColor: "var(--as-hairline)" }}
        >
          {(workspace.prompts ?? DEFAULT_PROMPTS).length > 0 && (
            <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1">
              {(workspace.prompts ?? DEFAULT_PROMPTS).slice(0, 6).map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => setInput(pr.content)}
                  className="shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition hover:border-[var(--as-accent)]"
                  style={{
                    borderColor: "var(--as-hairline)",
                    backgroundColor: "var(--as-surface-subtle)",
                    color: "var(--as-ink-secondary)",
                  }}
                >
                  {pr.title}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void runPrompt(input)}
              placeholder={t("aiInputPlaceholder")}
              className="as-input flex-1 rounded-xl px-3 py-2 text-xs"
            />
            <button
              type="button"
              disabled={loading || !input.trim()}
              onClick={() => void runPrompt(input)}
              className="as-btn-primary rounded-xl p-2 disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
