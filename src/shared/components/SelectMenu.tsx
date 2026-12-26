import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  dotColor?: string;
}

interface SelectMenuProps<T extends string = string> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  align?: "left" | "right";
  size?: "sm" | "md";
  ariaLabel?: string;
}

export function SelectMenu<T extends string = string>({
  value,
  options,
  onChange,
  className = "",
  align = "left",
  size = "sm",
  ariaLabel,
}: SelectMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const current = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const padClass =
    size === "md" ? "px-3 py-2 text-xs" : "px-2.5 py-1.5 text-xs";

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-xl border font-medium transition ${padClass}`}
        style={{
          backgroundColor: open
            ? "var(--as-surface)"
            : "color-mix(in oklab, var(--as-surface-subtle) 75%, var(--as-surface))",
          borderColor: open ? "var(--as-accent)" : "var(--as-hairline)",
          color: "var(--as-ink)",
          boxShadow: open ? "0 0 0 3px var(--as-accent-soft)" : undefined,
        }}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {current?.dotColor && (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: current.dotColor }}
            />
          )}
          <span className="truncate">{current?.label ?? value}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
          strokeWidth={1.8}
          style={{ color: "var(--as-ink-muted)" }}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className={`absolute top-full z-50 mt-1.5 min-w-full overflow-hidden rounded-xl border p-1 ${
            align === "right" ? "right-0" : "left-0"
          }`}
          style={{
            backgroundColor: "var(--as-surface)",
            borderColor: "var(--as-hairline)",
            boxShadow: "var(--as-shadow-float)",
          }}
        >
          <div className="max-h-60 overflow-y-auto">
            {options.map((opt) => {
              const selected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  style={
                    selected
                      ? {
                          backgroundColor: "var(--as-nav-active-bg)",
                          color: "var(--as-ink)",
                        }
                      : { color: "var(--as-ink-secondary)" }
                  }
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs whitespace-nowrap transition hover:bg-[var(--as-nav-hover-bg)] hover:text-[var(--as-ink)]"
                >
                  <span className="flex items-center gap-2">
                    {opt.dotColor && (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: opt.dotColor }}
                      />
                    )}
                    <span className={selected ? "font-semibold" : "font-medium"}>
                      {opt.label}
                    </span>
                  </span>
                  {selected && (
                    <Check
                      className="h-3.5 w-3.5 shrink-0"
                      strokeWidth={2.2}
                      style={{ color: "var(--as-accent)" }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
