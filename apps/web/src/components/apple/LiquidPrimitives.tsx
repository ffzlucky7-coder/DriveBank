"use client";

import React, { useEffect, useState } from "react";
import { motion, MotionConfig } from "framer-motion";

const clsx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

export type GlassQuality = "liquid" | "performance" | "off";

export const AppleSprings = {
  glass: { type: "spring" as const, mass: 1, stiffness: 320, damping: 25.8 },
  menuOpen: { type: "spring" as const, mass: 1, stiffness: 600, damping: 49.0 },
  contextPop: { type: "spring" as const, mass: 1, stiffness: 420, damping: 29.5 },
  switchThumb: { type: "spring" as const, mass: 1, stiffness: 700, damping: 41.3 },
  segmented: { type: "spring" as const, mass: 1, stiffness: 400, damping: 32.0 },
  sheetEase: { duration: 0.42, ease: [0.32, 0.72, 0, 1] as const },
};

export function useGlassQuality() {
  const [quality, setQualityState] = useState<GlassQuality>("liquid");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("db_glass_quality") as GlassQuality | null;
      if (saved === "liquid" || saved === "performance" || saved === "off") {
        setQualityState(saved);
      }
    } catch {}
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-glass-quality", quality);
    try {
      window.localStorage.setItem("db_glass_quality", quality);
    } catch {}
  }, [quality]);

  return [quality, setQualityState] as const;
}

export function AppleMotionProvider({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

export function GlassSurface({
  children,
  className,
  elevated = false,
}: {
  children: React.ReactNode;
  className?: string;
  elevated?: boolean;
}) {
  return (
    <div
      className={clsx(
        elevated ? "db-glass-panel" : "liquid-glass",
        className
      )}
    >
      {children}
    </div>
  );
}

export function InsetGroup({
  title,
  footer,
  children,
  className,
}: {
  title?: string;
  footer?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={clsx("space-y-1.5", className)}>
      {title && (
        <div className="px-4 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-[#8E8E93]">
          {title}
        </div>
      )}
      <div className="apple-inset-group overflow-hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
        {children}
      </div>
      {footer && (
        <div className="px-4 text-[11.5px] leading-relaxed text-slate-500 dark:text-[#8E8E93]">
          {footer}
        </div>
      )}
    </section>
  );
}

export function IconTile({
  tone = "blue",
  size = "md",
  children,
  className,
}: {
  tone?: "blue" | "green" | "orange" | "red" | "purple" | "cyan" | "neutral";
  size?: "sm" | "md" | "lg";
  children: React.ReactNode;
  className?: string;
}) {
  const palette: Record<string, string> = {
    blue: "bg-gradient-to-br from-[#2B97FF] to-[#0070E0] text-white shadow-[0_2px_8px_-1px_rgba(10,132,255,0.4)]",
    green: "bg-gradient-to-br from-[#3AE364] to-[#24B24A] text-white shadow-[0_2px_8px_-1px_rgba(48,209,88,0.36)]",
    orange: "bg-gradient-to-br from-[#FFB340] to-[#F08600] text-white shadow-[0_2px_8px_-1px_rgba(255,159,10,0.35)]",
    red: "bg-gradient-to-br from-[#FF6159] to-[#E02E24] text-white shadow-[0_2px_8px_-1px_rgba(255,69,58,0.36)]",
    purple: "bg-gradient-to-br from-[#CF79FA] to-[#9F3FD6] text-white shadow-[0_2px_8px_-1px_rgba(191,90,242,0.38)]",
    cyan: "bg-gradient-to-br from-[#70D7FF] to-[#0A9CE0] text-white shadow-[0_2px_8px_-1px_rgba(100,210,255,0.36)]",
    neutral: "bg-black/[0.06] text-black dark:bg-white/[0.11] dark:text-white",
  };
  const dims =
    size === "sm"
      ? "h-7 w-7 rounded-[8px]"
      : size === "lg"
      ? "h-10 w-10 rounded-[12px]"
      : "h-[34px] w-[34px] rounded-[10px]";

  return (
    <span className={clsx("inline-flex shrink-0 items-center justify-center", dims, palette[tone], className)}>
      {children}
    </span>
  );
}

export function IosSwitch({
  checked,
  onChange,
  disabled = false,
  tone = "green",
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  tone?: "green" | "blue";
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={clsx(
        "relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]",
        disabled && "cursor-not-allowed opacity-45",
        checked
          ? tone === "blue"
            ? "bg-[#0A84FF]"
            : "bg-[#30D158]"
          : "bg-black/[0.14] dark:bg-white/[0.16]"
      )}
    >
      <motion.span
        layout
        transition={AppleSprings.switchThumb}
        whileTap={{ width: 31 }}
        className={clsx(
          "block h-[27px] w-[27px] rounded-full bg-white shadow-[0_3px_8px_rgba(0,0,0,0.18),0_1px_1px_rgba(0,0,0,0.12)]",
          checked ? "ml-auto" : "mr-auto"
        )}
      />
    </button>
  );
}

export function PillSegmentedControl<T extends string>({
  value,
  onChange,
  options,
  layoutGroupId,
  className,
}: {
  value: T;
  onChange: (val: T) => void;
  options: Array<{ id: T; label: string; icon?: React.ReactNode }>;
  layoutGroupId: string;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "inline-flex items-center rounded-full border border-black/[0.08] bg-black/[0.045] p-0.5 dark:border-white/[0.10] dark:bg-white/[0.07]",
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={clsx(
              "relative inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors",
              active
                ? "text-black dark:text-white"
                : "text-[#6E6E73] hover:text-black dark:text-[#8E8E93] dark:hover:text-white"
            )}
          >
            {active && (
              <motion.span
                key={`${layoutGroupId}-${opt.id}`}
                initial={{ opacity: 0.75, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={AppleSprings.segmented}
                className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.04)] dark:bg-[#2C2C2E] dark:shadow-[0_2px_6px_rgba(0,0,0,0.45)]"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5 whitespace-nowrap">
              {opt.icon}
              {opt.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function CapsuleButton({
  variant = "secondary",
  children,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "destructive" | "ghost";
}) {
  const style =
    variant === "primary"
      ? "db-btn-primary"
      : variant === "destructive"
      ? "inline-flex items-center justify-center gap-1.5 rounded-full bg-[#FF453A] px-4 py-1.5 text-[13px] font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-[0.96] disabled:opacity-45"
      : variant === "ghost"
      ? "db-btn-ghost"
      : "db-btn-secondary";

  return (
    <button className={clsx(style, className)} {...rest}>
      {children}
    </button>
  );
}
