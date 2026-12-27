import { useEffect, useRef, useState } from "react";
import { DotsThree, type Icon as PhosphorIcon } from "@phosphor-icons/react";

export interface MoreMenuItem {
  id: string;
  label: string;
  icon?: PhosphorIcon;
  danger?: boolean;
  onClick: () => void;
}

interface MoreMenuProps {
  items: MoreMenuItem[];
  align?: "left" | "right";
  title?: string;
  testId?: string;
}

export function MoreMenu({
  items,
  align = "right",
  title,
  testId,
}: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-flex">
      <button
        type="button"
        data-testid={testId}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="as-icon-btn flex h-8 w-8 items-center justify-center rounded-xl border transition"
        style={{
          borderColor: open ? "var(--as-accent)" : "var(--as-hairline)",
          backgroundColor: open ? "var(--as-nav-active-bg)" : "transparent",
        }}
      >
        <DotsThree className="h-4 w-4" weight="bold" />
      </button>

      {open && (
        <div
          role="menu"
          className={`absolute top-full z-50 mt-1.5 min-w-[156px] overflow-hidden rounded-xl border p-1 ${
            align === "left" ? "left-0" : "right-0"
          }`}
          style={{
            backgroundColor: "var(--as-surface)",
            borderColor: "var(--as-hairline)",
            boxShadow: "var(--as-shadow-float)",
          }}
        >
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
                style={
                  item.danger
                    ? { color: "var(--as-warm)" }
                    : { color: "var(--as-ink-secondary)" }
                }
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium whitespace-nowrap transition hover:bg-[var(--as-nav-hover-bg)] hover:text-[var(--as-ink)]"
              >
                {Icon && <Icon className="h-3.5 w-3.5 shrink-0" weight="regular" />}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
