import { useRef, useState } from "react";
import {
  AlertCircle,
  BarChart3,
  Bot,
  CalendarClock,
  Check,
  ChevronDown,
  ListChecks,
  Play,
  Plus,
  Send,
  Server,
  Settings2,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { DEFAULT_PROMPTS } from "@shared/api/seed";
import {
  getLocalSecrets,
  parseEnvMap,
  probeMcpTools,
  runCliSkillSync,
} from "@shared/api/tauriBridge";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { McpServerConfig } from "@shared/types/workspace";
import { createId } from "@shared/utils/date";
import {
  requestAiAssistant,
  type AiChatMessage,
  type AiPresetAction,
  type AiSuggestedTask,
  type PendingToolApproval,
} from "./aiClient";

interface AiDrawerProps {
  open: boolean;
  onClose: () => void;
  store: WorkspaceStore;
  onOpenSettings: () => void;
}

export function AiDrawer({ open, onClose, store, onOpenSettings }: AiDrawerProps) {
  const { workspace, settings, locale, t } = store;
  const isZh = locale === "zh-CN";
  const enabledExts = settings.mcpServers.filter((m) => m.enabled);

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [addedKeys, setAddedKeys] = useState<Set<string>>(() => new Set());
  const [toolsPanelOpen, setToolsPanelOpen] = useState(false);
  const [runningDirectId, setRunningDirectId] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] =
    useState<PendingToolApproval | null>(null);
  const approvalResolverRef = useRef<((allowed: boolean) => void) | null>(null);

  if (!open) return null;

  const requestWriteApproval = (req: PendingToolApproval): Promise<boolean> => {
    setPendingApproval(req);
    return new Promise((resolve) => {
      approvalResolverRef.current = resolve;
    });
  };

  const resolveApproval = (allowed: boolean) => {
    setPendingApproval(null);
    const fn = approvalResolverRef.current;
    approvalResolverRef.current = null;
    fn?.(allowed);
  };

  const runDirectTool = async (srv: McpServerConfig) => {
    if (runningDirectId) return;
    setRunningDirectId(srv.id);
    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    try {
      const secrets = await getLocalSecrets();
      const envVars = parseEnvMap(secrets[`ext_env:${srv.id}`] ?? "");
      if ((srv.kind ?? "mcp") === "cli_skill") {
        const res = await runCliSkillSync({
          provider: srv.name,
          command: srv.command,
          envVars,
        });
        if (res.ok) {
          store.mergeExternalEntities({
            tasks: res.tasks,
            events: res.events,
            notes: res.notes,
          });
          store.updateSettings({
            mcpServers: settings.mcpServers.map((m) =>
              m.id === srv.id
                ? { ...m, lastSyncedAt: new Date().toLocaleTimeString() }
                : m
            ),
          });
        }
        setMessages((prev) => [
          ...prev,
          {
            id: createId("a"),
            role: "assistant",
            content: res.message,
            createdAt: nowTime,
            toolTraces: [
              {
                id: createId("tr"),
                serverName: srv.name,
                toolName: "CLI 同步",
                ok: res.ok,
                summary: res.message,
              },
            ],
          },
        ]);
      } else {
        const res = await probeMcpTools({
          serverName: srv.name,
          commandOrUrl: srv.command,
          envVars,
        });
        if (res.ok) {
          store.updateSettings({
            mcpServers: settings.mcpServers.map((m) =>
              m.id === srv.id
                ? {
                    ...m,
                    toolsCount: res.tools.length,
                    toolsPreview: res.tools.slice(0, 6).map((tl) => tl.name),
                    lastSyncedAt: new Date().toLocaleTimeString(),
                  }
                : m
            ),
          });
        }
        const toolList =
          res.ok && res.tools.length > 0
            ? `\n可用工具：${res.tools.slice(0, 8).map((x) => x.name).join("、")}${res.tools.length > 8 ? " …" : ""}\n直接发消息告诉我你想查什么即可调用。`
            : "";
        setMessages((prev) => [
          ...prev,
          {
            id: createId("a"),
            role: "assistant",
            content: `${res.message}${toolList}`,
            createdAt: nowTime,
            toolTraces: [
              {
                id: createId("tr"),
                serverName: srv.name,
                toolName: "tools/list",
                ok: res.ok,
                summary: res.message,
              },
            ],
          },
        ]);
      }
    } finally {
      setRunningDirectId(null);
    }
  };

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
    setProgressText(isZh ? "正在思考…" : "Thinking…");
    try {
      const res = await requestAiAssistant({
        prompt,
        preset,
        workspace,
        aiConfig: settings.ai,
        history: messages.map((m) => ({ role: m.role, content: m.content })),
        onProgress: setProgressText,
        requestWriteApproval,
        mutator: {
          addTask: (payload) => store.addTask(payload),
          addEvent: (payload) => store.addEvent(payload),
          addNote: (title, content) =>
            store.addNotePage(title, "✨", [
              { id: createId("b"), blockType: "h1", content: title },
              { id: createId("b"), blockType: "paragraph", content },
            ]),
          mergeExternal: (payload) => store.mergeExternalEntities(payload),
        },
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
          toolTraces: res.toolTraces,
          errorNote: res.errorNote,
        },
      ]);
    } finally {
      setLoading(false);
      setProgressText(null);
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
              <button
                type="button"
                data-testid="ai-tools-toggle-btn"
                onClick={() => setToolsPanelOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium transition hover:opacity-85"
                style={{
                  backgroundColor: "var(--as-accent-soft)",
                  color: "var(--as-accent)",
                }}
              >
                <Wrench className="h-2.5 w-2.5" />
                <span>
                  {isZh
                    ? `已连 ${enabledExts.length} 个工具`
                    : `${enabledExts.length} tools`}
                </span>
                <ChevronDown
                  className={`h-2.5 w-2.5 transition-transform ${
                    toolsPanelOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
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

        {/* 可展开：已开启外部工具直连栏 */}
        {toolsPanelOpen && enabledExts.length > 0 && (
          <div
            data-testid="ai-tools-panel"
            className="space-y-1.5 border-b px-4 py-3"
            style={{
              borderColor: "var(--as-border)",
              backgroundColor: "var(--as-surface-subtle)",
            }}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span style={{ color: "var(--as-ink-secondary)" }} className="font-medium">
                {isZh ? "对话时可自动调用以下工具" : "Available during chat"}
              </span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-[11px] font-medium hover:underline"
                style={{ color: "var(--as-accent)" }}
              >
                {isZh ? "管理" : "Manage"}
              </button>
            </div>
            {enabledExts.map((srv) => {
              const isCli = (srv.kind ?? "mcp") === "cli_skill";
              return (
                <div
                  key={srv.id}
                  className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
                  style={{
                    borderColor: "var(--as-hairline)",
                    backgroundColor: "var(--as-surface)",
                  }}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    {isCli ? (
                      <Terminal
                        className="h-3 w-3 shrink-0"
                        style={{ color: "var(--as-ochre)" }}
                      />
                    ) : (
                      <Server
                        className="h-3 w-3 shrink-0"
                        style={{ color: "var(--as-accent)" }}
                      />
                    )}
                    <span className="truncate font-medium">{srv.name}</span>
                    {typeof srv.toolsCount === "number" && (
                      <span
                        className="shrink-0 text-[10px]"
                        style={{ color: "var(--as-sage)" }}
                      >
                        {srv.toolsCount} tools
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={runningDirectId === srv.id}
                    onClick={() => void runDirectTool(srv)}
                    className="as-btn-ghost inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium disabled:opacity-45"
                  >
                    <Play className="h-2.5 w-2.5" />
                    <span>
                      {isCli
                        ? isZh
                          ? "同步"
                          : "Sync"
                        : isZh
                          ? "检查工具"
                          : "Inspect"}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}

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
              {/* 外部工具执行轨迹胶囊 */}
              {msg.toolTraces && msg.toolTraces.length > 0 && (
                <div className="mb-1.5 flex max-w-[92%] flex-wrap gap-1">
                  {msg.toolTraces.map((tr) => (
                    <span
                      key={tr.id}
                      title={tr.summary}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                      style={
                        tr.ok
                          ? {
                              backgroundColor: "var(--as-sage-soft)",
                              color: "var(--as-sage)",
                            }
                          : {
                              backgroundColor: "var(--as-warm-soft)",
                              color: "var(--as-warm)",
                            }
                      }
                    >
                      {tr.ok ? (
                        <Check className="h-2.5 w-2.5" />
                      ) : (
                        <AlertCircle className="h-2.5 w-2.5" />
                      )}
                      <span>
                        {tr.serverName} · {tr.toolName}
                      </span>
                    </span>
                  ))}
                </div>
              )}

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

          {/* 写入前审批确认卡片 */}
          {pendingApproval && (
            <div
              data-testid="ai-tool-approval-card"
              className="rounded-2xl border p-3.5 text-xs"
              style={{
                borderColor: "var(--as-warm-border)",
                backgroundColor: "var(--as-warm-soft)",
              }}
            >
              <div className="flex items-center gap-1.5 font-semibold" style={{ color: "var(--as-warm)" }}>
                <ShieldCheck className="h-4 w-4" />
                <span>{isZh ? "确认调用外部工具" : "Approve External Tool"}</span>
              </div>
              <div className="mt-1.5 font-medium">
                {pendingApproval.serverName} ·{" "}
                <span className="font-mono">{pendingApproval.toolName}</span>
              </div>
              <pre
                className="mt-1.5 max-h-28 overflow-auto rounded-lg p-2 font-mono text-[10.5px]"
                style={{
                  backgroundColor: "var(--as-surface)",
                  color: "var(--as-ink-secondary)",
                }}
              >
                {pendingApproval.argsPreview}
              </pre>
              <div className="mt-2.5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => resolveApproval(false)}
                  className="as-btn-ghost rounded-lg px-2.5 py-1 text-xs"
                >
                  {isZh ? "拒绝" : "Deny"}
                </button>
                <button
                  type="button"
                  onClick={() => resolveApproval(true)}
                  className="as-btn-primary rounded-lg px-3 py-1 text-xs font-medium"
                >
                  {isZh ? "允许执行" : "Allow"}
                </button>
              </div>
            </div>
          )}

          {loading && progressText && !pendingApproval && (
            <div
              className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px]"
              style={{
                backgroundColor: "var(--as-surface-subtle)",
                color: "var(--as-ink-muted)",
              }}
            >
              <span
                className="h-1.5 w-1.5 animate-pulse rounded-full"
                style={{ backgroundColor: "var(--as-accent)" }}
              />
              <span>{progressText}</span>
            </div>
          )}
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
