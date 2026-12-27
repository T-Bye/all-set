import { useEffect, type CSSProperties, type ReactNode } from "react";
import type { EventColor, Priority } from "@shared/types/workspace";

export const pillStyle = (active: boolean, subtleIdle = false): CSSProperties =>
  active
    ? { backgroundColor: "var(--as-accent-soft)", borderColor: "var(--as-accent-border)", color: "var(--as-accent-text, var(--as-accent))" }
    : { backgroundColor: subtleIdle ? "var(--as-surface-subtle)" : "transparent", borderColor: subtleIdle ? "transparent" : "var(--as-hairline)", color: "var(--as-ink-secondary)" };

export const EVENT_TONES: Record<EventColor, { bar: string; bg: string; border: string; labelZh: string; labelEn: string }> = {
  indigo: { bar: "var(--as-accent)", bg: "color-mix(in oklab, var(--as-accent) 12%, var(--as-surface))", border: "color-mix(in oklab, var(--as-accent) 30%, transparent)", labelZh: "主题", labelEn: "Accent" },
  emerald: { bar: "var(--as-sage)", bg: "color-mix(in oklab, var(--as-sage) 12%, var(--as-surface))", border: "color-mix(in oklab, var(--as-sage) 30%, transparent)", labelZh: "青翠", labelEn: "Sage" },
  amber: { bar: "var(--as-ochre)", bg: "color-mix(in oklab, var(--as-ochre) 13%, var(--as-surface))", border: "color-mix(in oklab, var(--as-ochre) 32%, transparent)", labelZh: "琥珀", labelEn: "Amber" },
  rose: { bar: "#6f86f7", bg: "color-mix(in oklab, #6f86f7 13%, var(--as-surface))", border: "color-mix(in oklab, #6f86f7 32%, transparent)", labelZh: "靛蓝", labelEn: "Indigo" },
};

export const PRIORITY_TONES: Record<Priority, { bg: string; color: string; dot: string }> = {
  high: { bg: "var(--as-warm-soft)", color: "var(--as-warm)", dot: "var(--as-warm)" },
  medium: { bg: "var(--as-ochre-soft)", color: "var(--as-ochre)", dot: "var(--as-ochre)" },
  low: { bg: "var(--as-surface-subtle)", color: "var(--as-ink-muted)", dot: "var(--as-ink-muted)" },
};

export function SegmentGroup<T extends string>({
  options,
  value,
  onChange,
  testIdPrefix,
  className = "",
}: {
  options: { value: T; label: string; dot?: string; activeColor?: string }[];
  value: T;
  onChange: (val: T) => void;
  testIdPrefix?: string;
  className?: string;
}) {
  return (
    <div
      className={`inline-flex items-center rounded-xl p-0.5 ${className}`}
      style={{ backgroundColor: "var(--as-surface-subtle)", border: "1px solid var(--as-border)" }}
      role="group"
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            data-testid={testIdPrefix ? `${testIdPrefix}-${opt.value}` : undefined}
            onClick={() => onChange(opt.value)}
            className="flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium transition"
            style={
              active
                ? { backgroundColor: "var(--as-surface)", color: opt.activeColor ?? opt.dot ?? "var(--as-accent)", boxShadow: "0 1px 2px rgba(0,0,0,0.06)" }
                : { color: "var(--as-ink-secondary)" }
            }
          >
            {opt.dot && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: opt.dot, opacity: active ? 1 : 0.5 }} />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function AiSpriteIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      {/* Soft rounded companion silhouette adapting to active theme accent */}
      <path
        d="M12 2.5C7.3 2.5 3.7 6 3.7 10.6c0 2.5 1 4.6 2.7 6l-.7 3.6c-.1.5.4.9.9.7l3.3-1.4c.7.1 1.4.2 2.1.2 4.7 0 8.3-3.5 8.3-8.1S16.7 2.5 12 2.5Z"
        fill="var(--as-accent)"
        fillOpacity="0.2"
        stroke="var(--as-accent)"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      {/* Friendly eyes & warm smile */}
      <circle cx="9.4" cy="10.4" r="1.25" fill="var(--as-accent)" />
      <circle cx="14.6" cy="10.4" r="1.25" fill="var(--as-accent)" />
      <path
        d="M9.6 13.7c.7.8 1.5 1.2 2.4 1.2s1.7-.4 2.4-1.2"
        stroke="var(--as-accent)"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ModalShell({
  onClose,
  maxWidth = "max-w-lg",
  testId,
  children,
}: {
  onClose: () => void;
  maxWidth?: string;
  testId?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
      <div
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
        className={`as-card w-full ${maxWidth} overflow-hidden rounded-2xl`}
        style={{ boxShadow: "var(--as-shadow-float)" }}
      >
        {children}
      </div>
    </div>
  );
}
