import { useState } from "react";
import { Award, Check, Flame, Pencil, Plus, Trash2, TrendingUp, X } from "lucide-react";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { EventColor, HabitItem } from "@shared/types/workspace";
import {
  computeStreak,
  formatShortLabel,
  getLastNDates,
  getTodayISO,
} from "@shared/utils/date";

interface HabitsViewProps {
  store: WorkspaceStore;
}

const COLOR_SWATCH: Record<EventColor, string> = {
  indigo: "var(--as-accent)",
  emerald: "var(--as-sage)",
  amber: "var(--as-ochre)",
  rose: "var(--as-warm)",
};

const ALL_COLORS: EventColor[] = ["indigo", "emerald", "amber", "rose"];

export function HabitsView({ store }: HabitsViewProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const today = getTodayISO();
  const days28 = getLastNDates(28, today);

  const [name, setName] = useState("");
  const [color, setColor] = useState<EventColor>("indigo");
  const [editingHabitId, setEditingHabitId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<EventColor>("indigo");
  const [hoveredCell, setHoveredCell] = useState<{
    habitId: string;
    iso: string;
  } | null>(null);

  const doneToday = workspace.habits.filter((h) =>
    h.completedDates.includes(today)
  ).length;
  const rate =
    workspace.habits.length > 0
      ? Math.round((doneToday / workspace.habits.length) * 100)
      : 0;
  const maxStreak = workspace.habits.reduce(
    (max, h) => Math.max(max, computeStreak(h.completedDates, today).current),
    0
  );
  const totalCheckins = workspace.habits.reduce(
    (sum, h) => sum + h.completedDates.length,
    0
  );

  const handleAdd = () => {
    if (!name.trim()) return;
    store.addHabit(name.trim(), color);
    setName("");
  };

  const startEdit = (habit: HabitItem) => {
    setEditingHabitId(habit.id);
    setEditName(habit.name);
    setEditColor(habit.color);
  };

  const cancelEdit = () => {
    setEditingHabitId(null);
    setEditName("");
  };

  const saveEdit = (habitId: string) => {
    const trimmed = editName.trim();
    if (!trimmed) return;
    store.replaceWorkspace({
      ...workspace,
      habits: workspace.habits.map((h) =>
        h.id === habitId
          ? { ...h, name: trimmed, color: editColor, updatedAt: Date.now() }
          : h
      ),
    });
    setEditingHabitId(null);
  };

  return (
    <div className="space-y-5">
      {/* 顶部三统计卡 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="as-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: "var(--as-ink-muted)" }}>{t("habitTodayRate")}</span>
            <TrendingUp className="h-4 w-4" style={{ color: "var(--as-accent)" }} />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-2xl font-bold">{rate}%</span>
            <span className="text-xs" style={{ color: "var(--as-ink-muted)" }}>
              ({doneToday}/{workspace.habits.length})
            </span>
          </div>
        </div>

        <div className="as-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: "var(--as-ink-muted)" }}>{t("habitBestStreak")}</span>
            <Flame className="h-4 w-4" style={{ color: "var(--as-warm)" }} />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-2xl font-bold" style={{ color: "var(--as-warm)" }}>
              {maxStreak}
            </span>
            <span className="text-xs" style={{ color: "var(--as-ink-muted)" }}>
              {t("daysUnit")}
            </span>
          </div>
        </div>

        <div className="as-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: "var(--as-ink-muted)" }}>{t("habitTotalCheckins")}</span>
            <Award className="h-4 w-4" style={{ color: "var(--as-sage)" }} />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums">{totalCheckins}</div>
        </div>
      </div>

      {/* 新建习惯栏 */}
      <div className="as-card flex flex-wrap items-center gap-3 rounded-2xl p-4">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleAdd()}
          placeholder={t("newHabitPlaceholder")}
          className="as-input min-w-52 flex-1 rounded-xl px-3 py-2 text-sm"
        />
        <div className="flex items-center gap-1.5">
          {ALL_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              className="h-6 w-6 rounded-full transition"
              style={{
                backgroundColor: COLOR_SWATCH[c],
                outline: color === c ? "2px solid var(--as-ink)" : "none",
                outlineOffset: "2px",
              }}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={handleAdd}
          className="as-btn-primary flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium"
        >
          <Plus className="h-4 w-4" />
          <span>{t("addHabit")}</span>
        </button>
      </div>

      {/* 习惯卡片网格 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {workspace.habits.map((habit) => {
          const checkedToday = habit.completedDates.includes(today);
          const { current, best } = computeStreak(habit.completedDates, today);
          const swatch = COLOR_SWATCH[habit.color] ?? COLOR_SWATCH.indigo;
          const count28 = days28.filter((d) => habit.completedDates.includes(d)).length;
          const isEditing = editingHabitId === habit.id;
          const activeHover =
            hoveredCell && hoveredCell.habitId === habit.id ? hoveredCell : null;
          const hoveredDone = activeHover
            ? habit.completedDates.includes(activeHover.iso)
            : false;

          return (
            <div key={habit.id} className="as-card group rounded-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {isEditing ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        autoFocus
                        data-testid={`habit-edit-input-${habit.id}`}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") saveEdit(habit.id);
                          if (e.key === "Escape") cancelEdit();
                        }}
                        className="as-input min-w-36 flex-1 rounded-lg px-2.5 py-1 text-sm font-semibold"
                      />
                      <div className="flex items-center gap-1">
                        {ALL_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setEditColor(c)}
                            className="h-4.5 w-4.5 rounded-full transition"
                            style={{
                              backgroundColor: COLOR_SWATCH[c],
                              outline:
                                editColor === c ? "2px solid var(--as-ink)" : "none",
                              outlineOffset: "1.5px",
                            }}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        data-testid={`habit-edit-save-${habit.id}`}
                        onClick={() => saveEdit(habit.id)}
                        className="as-btn-primary rounded-lg p-1.5"
                        title={t("save")}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={cancelEdit}
                        className="as-icon-btn rounded-lg p-1.5"
                        title={t("cancel")}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: swatch }}
                      />
                      <h3 className="truncate text-sm font-semibold">{habit.name}</h3>
                      <button
                        type="button"
                        data-testid={`habit-edit-${habit.id}`}
                        title={isZh ? "编辑名称与颜色" : "Edit habit"}
                        onClick={() => startEdit(habit)}
                        className="rounded-md p-1 opacity-0 transition group-hover:opacity-100 hover:bg-[var(--as-surface-subtle)]"
                        style={{ color: "var(--as-ink-muted)" }}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>
                  )}

                  <div
                    className="mt-1.5 flex items-center gap-3 text-xs tabular-nums"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    <span style={{ color: "var(--as-warm)" }}>
                      🔥 {t("currentStreak")} {current} {t("daysUnit")}
                    </span>
                    <span>
                      {t("bestRecord")} {best} {t("daysUnit")}
                    </span>
                    <span>{count28}/28</span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => store.toggleHabitDate(habit.id, today)}
                    style={
                      checkedToday
                        ? { backgroundColor: swatch, color: "#fff" }
                        : undefined
                    }
                    className={`flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                      checkedToday ? "" : "as-btn-ghost"
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{checkedToday ? t("checkedIn") : t("checkIn")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => store.deleteHabit(habit.id)}
                    className="rounded-lg p-1.5 opacity-60 transition hover:bg-[var(--as-warm-soft)] hover:opacity-100"
                    style={{ color: "var(--as-warm)" }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-4">
                <div
                  className="mb-2 flex items-center justify-between gap-2 text-[11px]"
                  style={{ color: "var(--as-ink-muted)" }}
                >
                  {activeHover ? (
                    <span
                      className="tabular-nums font-medium"
                      style={{
                        color: hoveredDone ? swatch : "var(--as-ink-secondary)",
                      }}
                    >
                      {activeHover.iso} ({formatShortLabel(activeHover.iso, locale)}) ·{" "}
                      {hoveredDone
                        ? isZh
                          ? "已打卡（点击取消）"
                          : "Checked in (click to undo)"
                        : isZh
                          ? "未打卡（点击补卡）"
                          : "Missed (click to check in)"}
                    </span>
                  ) : (
                    <span>
                      {t("last28Days")} ·{" "}
                      <span className="opacity-75">
                        {isZh ? "点击任意一天可补卡" : "Click any day to toggle"}
                      </span>
                    </span>
                  )}
                  <span
                    className="inline-flex shrink-0 items-center gap-1 font-semibold"
                    style={{ color: "var(--as-accent)" }}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: "var(--as-accent)" }}
                    />
                    {t("today")} ({today.slice(5)})
                  </span>
                </div>
                <div
                  className="grid grid-cols-14 gap-1.5"
                  onMouseLeave={() =>
                    setHoveredCell((cur) => (cur?.habitId === habit.id ? null : cur))
                  }
                >
                  {days28.map((iso) => {
                    const active = habit.completedDates.includes(iso);
                    const isTodayCell = iso === today;
                    const cellTitle = `${iso}${isTodayCell ? ` (${t("today")})` : ""} · ${
                      active
                        ? isZh
                          ? "已打卡，点击取消"
                          : "Done, click to undo"
                        : isZh
                          ? "未打卡，点击补卡"
                          : "Missed, click to check in"
                    }`;
                    return (
                      <button
                        key={iso}
                        type="button"
                        data-testid={`habit-day-${habit.id}-${iso}`}
                        aria-label={cellTitle}
                        title={cellTitle}
                        onMouseEnter={() => setHoveredCell({ habitId: habit.id, iso })}
                        onFocus={() => setHoveredCell({ habitId: habit.id, iso })}
                        onClick={() => store.toggleHabitDate(habit.id, iso)}
                        className="relative flex aspect-square items-center justify-center rounded-md transition hover:scale-110"
                        style={{
                          backgroundColor: active
                            ? swatch
                            : isTodayCell
                              ? "var(--as-accent-soft)"
                              : "var(--as-surface-subtle)",
                          border: isTodayCell
                            ? "2px solid var(--as-accent)"
                            : "1px solid var(--as-hairline)",
                          boxShadow: isTodayCell
                            ? "0 0 0 2px var(--as-surface), 0 0 0 3.5px var(--as-accent)"
                            : undefined,
                        }}
                      >
                        {isTodayCell && !active && (
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: "var(--as-accent)" }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
