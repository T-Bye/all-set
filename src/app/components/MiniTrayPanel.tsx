import { useState } from "react";
import {
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  Globe,
  Plus,
  X,
} from "lucide-react";
import { DEFAULT_BOOKMARKS, DEFAULT_PROMPTS } from "@shared/api/seed";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import { getTodayISO } from "@shared/utils/date";

interface MiniTrayPanelProps {
  open: boolean;
  onClose: () => void;
  store: WorkspaceStore;
}

export function MiniTrayPanel({ open, onClose, store }: MiniTrayPanelProps) {
  const [quickTitle, setQuickTitle] = useState("");
  const [panelTab, setPanelTab] = useState<"today" | "vault">("today");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  if (!open) return null;

  const { t, locale } = store;
  const isZh = locale === "zh-CN";
  const today = getTodayISO();
  const nextEvent = store.workspace.events
    .filter((e) => e.date === today)
    .sort((a, b) => a.startTime.localeCompare(b.startTime))[0];

  const openTasks = store.workspace.tasks.filter((item) => !item.completed).slice(0, 4);
  const pinnedSites = (store.workspace.bookmarks ?? DEFAULT_BOOKMARKS)
    .filter((b) => b.pinned)
    .slice(0, 6);
  const pinnedPrompts = (store.workspace.prompts ?? DEFAULT_PROMPTS)
    .filter((p) => p.pinned)
    .slice(0, 4);

  const handleQuickAdd = () => {
    if (!quickTitle.trim()) return;
    store.addTask({ title: quickTitle.trim(), priority: "medium", dueDate: today });
    setQuickTitle("");
  };

  const handleCopyPrompt = (id: string, content: string) => {
    void navigator.clipboard?.writeText(content).catch(() => {});
    store.bumpPromptUsage(id);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1500);
  };

  return (
    <div
      data-testid="mini-tray-panel"
      className="as-sheet fixed right-5 bottom-5 z-40 w-88 rounded-2xl p-4"
      style={{ boxShadow: "var(--as-shadow-float)" }}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div
          className="flex rounded-lg p-0.5 text-[11px]"
          style={{ backgroundColor: "var(--as-surface-subtle)" }}
        >
          <button
            type="button"
            onClick={() => setPanelTab("today")}
            style={
              panelTab === "today"
                ? { backgroundColor: "var(--as-surface)", color: "var(--as-ink)" }
                : { color: "var(--as-ink-secondary)" }
            }
            className="rounded-md px-2.5 py-1 font-medium transition"
          >
            {isZh ? "今日" : "Today"}
          </button>
          <button
            type="button"
            onClick={() => setPanelTab("vault")}
            style={
              panelTab === "vault"
                ? { backgroundColor: "var(--as-surface)", color: "var(--as-ink)" }
                : { color: "var(--as-ink-secondary)" }
            }
            className="rounded-md px-2.5 py-1 font-medium transition"
          >
            {isZh ? "常用速取" : "Pinned"}
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="as-icon-btn rounded-lg p-1"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {panelTab === "today" ? (
        <>
          {nextEvent && (
            <div
              className="mb-3 rounded-xl px-3 py-2.5"
              style={{
                backgroundColor:
                  "color-mix(in oklab, var(--as-accent) 10%, var(--as-surface))",
                borderLeft: "3px solid var(--as-accent)",
              }}
            >
              <div
                className="flex items-center gap-1.5 text-[11px] font-medium"
                style={{ color: "var(--as-accent)" }}
              >
                <CalendarClock className="h-3.5 w-3.5" />
                <span className="tabular-nums">
                  {t("todayEventPrefix")} · {nextEvent.startTime}–{nextEvent.endTime}
                </span>
              </div>
              <div className="mt-0.5 truncate text-xs font-semibold">
                {nextEvent.title}
              </div>
            </div>
          )}

          <div className="mb-3 flex items-center gap-1.5">
            <input
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleQuickAdd()}
              placeholder={t("miniTrayPlaceholder")}
              className="as-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={handleQuickAdd}
              className="as-btn-primary rounded-lg p-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-1">
            {openTasks.length === 0 ? (
              <div
                className="py-3 text-center text-xs"
                style={{ color: "var(--as-ink-muted)" }}
              >
                {t("miniTrayEmpty")}
              </div>
            ) : (
              openTasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() =>
                    store.updateTask(task.id, { completed: !task.completed })
                  }
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-[var(--as-nav-hover-bg)]"
                >
                  {task.completed ? (
                    <CheckCircle2
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: "var(--as-sage)" }}
                    />
                  ) : (
                    <Circle
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: "var(--as-ink-muted)" }}
                    />
                  )}
                  <span className="truncate">{task.title}</span>
                </button>
              ))
            )}
          </div>
        </>
      ) : (
        <div className="space-y-3">
          <div>
            <div
              className="mb-1.5 text-[11px] font-medium"
              style={{ color: "var(--as-ink-muted)" }}
            >
              {isZh ? "置顶网站" : "Pinned Sites"}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {pinnedSites.map((bm) => (
                <button
                  key={bm.id}
                  type="button"
                  onClick={() => window.open(bm.url, "_blank", "noopener,noreferrer")}
                  className="flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition hover:bg-[var(--as-nav-hover-bg)]"
                  style={{ borderColor: "var(--as-hairline)" }}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Globe
                      className="h-3 w-3 shrink-0"
                      style={{ color: "var(--as-accent)" }}
                    />
                    <span className="truncate">{bm.title}</span>
                  </span>
                  <ExternalLink
                    className="h-2.5 w-2.5 shrink-0 opacity-50"
                  />
                </button>
              ))}
            </div>
          </div>

          <div>
            <div
              className="mb-1.5 text-[11px] font-medium"
              style={{ color: "var(--as-ink-muted)" }}
            >
              {isZh ? "一键复制提示语" : "Quick Prompts"}
            </div>
            <div className="space-y-1">
              {pinnedPrompts.map((pr) => {
                const copied = copiedId === pr.id;
                return (
                  <button
                    key={pr.id}
                    type="button"
                    onClick={() => handleCopyPrompt(pr.id, pr.content)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-[var(--as-nav-hover-bg)]"
                  >
                    <span className="truncate font-medium">{pr.title}</span>
                    <span
                      className="inline-flex shrink-0 items-center gap-1 text-[11px]"
                      style={{
                        color: copied ? "var(--as-sage)" : "var(--as-ink-muted)",
                      }}
                    >
                      {copied ? (
                        <>
                          <Check className="h-3 w-3" />
                          <span>{isZh ? "已复制" : "Copied"}</span>
                        </>
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
