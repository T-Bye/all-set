import { useState } from "react";
import { Award, Check, Flame, Plus, Trash2, TrendingUp } from "lucide-react";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { EventColor } from "@shared/types/workspace";
import { computeStreak, getLastNDates, getTodayISO } from "@shared/utils/date";

interface HabitsViewProps {
  store: WorkspaceStore;
}

const COLOR_SWATCH: Record<EventColor, string> = {
  indigo: "var(--as-accent)",
  emerald: "var(--as-sage)",
  amber: "var(--as-ochre)",
  rose: "var(--as-warm)",
};

export function HabitsView({ store }: HabitsViewProps) {
  const { workspace, t } = store;
  const today = getTodayISO();
  const days28 = getLastNDates(28, today);

  const [name, setName] = useState("");
  const [color, setColor] = useState<EventColor>("indigo");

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
          {(["indigo", "emerald", "amber", "rose"] as EventColor[]).map((c) => (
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

          return (
            <div key={habit.id} className="as-card rounded-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: swatch }}
                    />
                    <h3 className="text-sm font-semibold">{habit.name}</h3>
                  </div>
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

                <div className="flex items-center gap-2">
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
                    className="rounded-lg p-1.5 hover:bg-[var(--as-warm-soft)]"
                    style={{ color: "var(--as-warm)" }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-4">
                <div
                  className="mb-2 flex items-center justify-between text-[11px]"
                  style={{ color: "var(--as-ink-muted)" }}
                >
                  <span>{t("last28Days")}</span>
                  <span
                    className="inline-flex items-center gap-1 font-semibold"
                    style={{ color: "var(--as-accent)" }}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: "var(--as-accent)" }}
                    />
                    {t("today")} ({today.slice(5)})
                  </span>
                </div>
                <div className="grid grid-cols-14 gap-1.5">
                  {days28.map((iso) => {
                    const active = habit.completedDates.includes(iso);
                    const isTodayCell = iso === today;
                    return (
                      <button
                        key={iso}
                        type="button"
                        title={isTodayCell ? `${iso} (${t("today")})` : iso}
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
