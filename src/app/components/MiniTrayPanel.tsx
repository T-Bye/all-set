import { useState } from "react";
import { CalendarClock, CheckCircle2, Circle, Plus, X } from "lucide-react";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import { getTodayISO } from "@shared/utils/date";

interface MiniTrayPanelProps {
  open: boolean;
  onClose: () => void;
  store: WorkspaceStore;
}

export function MiniTrayPanel({ open, onClose, store }: MiniTrayPanelProps) {
  const [quickTitle, setQuickTitle] = useState("");
  if (!open) return null;

  const { t } = store;
  const today = getTodayISO();
  const nextEvent = store.workspace.events
    .filter((e) => e.date === today)
    .sort((a, b) => a.startTime.localeCompare(b.startTime))[0];

  const openTasks = store.workspace.tasks.filter((item) => !item.completed).slice(0, 4);

  const handleQuickAdd = () => {
    if (!quickTitle.trim()) return;
    store.addTask({ title: quickTitle.trim(), priority: "medium", dueDate: today });
    setQuickTitle("");
  };

  return (
    <div
      data-testid="mini-tray-panel"
      className="as-card fixed right-5 bottom-5 z-40 w-88 rounded-2xl p-4 shadow-2xl"
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: "var(--as-accent)" }}
          />
          <span className="text-xs font-semibold">{t("miniTrayTitle")}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 hover:bg-[var(--as-surface-subtle)]"
          style={{ color: "var(--as-ink-muted)" }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {nextEvent && (
        <div
          className="mb-3 rounded-xl border p-2.5"
          style={{
            backgroundColor: "var(--as-accent-soft)",
            borderColor: "var(--as-accent-border)",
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
          <div className="mt-0.5 truncate text-xs font-semibold">{nextEvent.title}</div>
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
              onClick={() => store.updateTask(task.id, { completed: !task.completed })}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-[var(--as-surface-subtle)]"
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
    </div>
  );
}
