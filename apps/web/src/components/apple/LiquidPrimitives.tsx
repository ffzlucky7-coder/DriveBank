"use client";

import React, { useEffect, useId, useState } from "react";
import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import { AlertCircle, Check, CheckCircle2, ChevronRight, Info, X } from "lucide-react";

const clsx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

export type GlassQuality = "liquid" | "performance" | "off";

export const AppleSprings = {
  glass: { type: "spring" as const, stiffness: 380, damping: 32, mass: 0.9 },
  menuOpen: { type: "spring" as const, stiffness: 520, damping: 34, mass: 0.72 },
  contextPop: { type: "spring" as const, stiffness: 460, damping: 31, mass: 0.8 },
  switchThumb: { type: "spring" as const, stiffness: 680, damping: 40, mass: 0.9 },
  segmented: { type: "spring" as const, stiffness: 420, damping: 34, mass: 0.85 },
  tap: { type: "spring" as const, stiffness: 550, damping: 32 },
  sheetEase: { duration: 0.36, ease: [0.32, 0.72, 0, 1] as const },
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

/**
 * GPU-composited drifting Apple Mesh Gradient auroras behind frosted Liquid Glass chrome.
 */
export function AmbientMesh({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={clsx("pointer-events-none fixed inset-0 overflow-hidden select-none", className)}
    >
      <div className="db-mesh-orb-a absolute -left-32 -top-36 h-[560px] w-[560px] rounded-full bg-[#0A84FF]/[0.20] blur-[110px] dark:bg-[#0A84FF]/[0.24]" />
      <div className="db-mesh-orb-b absolute -right-28 top-6 h-[500px] w-[500px] rounded-full bg-[#5E5CE6]/[0.16] blur-[120px] dark:bg-[#5E5CE6]/[0.20]" />
      <div className="db-mesh-orb-c absolute -bottom-36 left-1/4 h-[480px] w-[620px] rounded-full bg-[#32ADE6]/[0.15] blur-[120px] dark:bg-[#64D2FF]/[0.14]" />
      <div className="db-mesh-orb-a absolute bottom-12 right-[14%] h-[360px] w-[360px] rounded-full bg-[#BF5AF2]/[0.10] blur-[115px] dark:bg-[#BF5AF2]/[0.13]" />
    </div>
  );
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
    <div className={clsx(elevated ? "db-glass-panel" : "liquid-glass", className)}>
      {children}
    </div>
  );
}

export function PressScale({
  children,
  className,
  disabled = false,
}: {
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <motion.div
      whileTap={disabled ? undefined : { scale: 0.97 }}
      transition={AppleSprings.tap}
      className={className}
    >
      {children}
    </motion.div>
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
        <div className="px-4 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6E6E73] dark:text-[#8E8E93]">
          {title}
        </div>
      )}
      <div className="apple-inset-group overflow-hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
        {children}
      </div>
      {footer && (
        <div className="px-4 text-[11.5px] leading-relaxed text-[#6E6E73] dark:text-[#8E8E93]">
          {footer}
        </div>
      )}
    </section>
  );
}

export function IosRow({
  icon,
  title,
  subtitle,
  trailing,
  onClick,
  active = false,
  chevron = false,
  className,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  trailing?: React.ReactNode;
  onClick?: () => void;
  active?: boolean;
  chevron?: boolean;
  className?: string;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      {...(onClick ? { type: "button" as const, onClick } : {})}
      className={clsx(
        "flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150",
        onClick && "cursor-pointer hover:bg-black/[0.03] active:bg-black/[0.05] dark:hover:bg-white/[0.045] dark:active:bg-white/[0.07]",
        active && "bg-[#0A84FF]/[0.08] dark:bg-[#0A84FF]/[0.14]",
        className
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {icon && <div className="shrink-0">{icon}</div>}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-semibold text-[#111113] dark:text-white">{title}</div>
          {subtitle && (
            <div className="mt-0.5 truncate text-[11.5px] text-[#6E6E73] dark:text-[#8E8E93]">
              {subtitle}
            </div>
          )}
        </div>
      </div>
      {(trailing || chevron) && (
        <div className="flex shrink-0 items-center gap-2">
          {trailing}
          {chevron && <ChevronRight className="h-4 w-4 text-[#AEAEB2] dark:text-[#636366]" />}
        </div>
      )}
    </Tag>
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
    blue: "bg-gradient-to-br from-[#35A0FF] to-[#0070E0] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_3px_10px_-2px_rgba(10,132,255,0.45)]",
    green: "bg-gradient-to-br from-[#3DE568] to-[#22B048] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_3px_10px_-2px_rgba(48,209,88,0.4)]",
    orange: "bg-gradient-to-br from-[#FFB444] to-[#EE8200] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_3px_10px_-2px_rgba(255,159,10,0.38)]",
    red: "bg-gradient-to-br from-[#FF645C] to-[#DD2C22] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_3px_10px_-2px_rgba(255,69,58,0.4)]",
    purple: "bg-gradient-to-br from-[#D17BFA] to-[#9B3CD4] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_3px_10px_-2px_rgba(191,90,242,0.4)]",
    cyan: "bg-gradient-to-br from-[#72D8FF] to-[#089AD8] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_3px_10px_-2px_rgba(100,210,255,0.4)]",
    neutral: "bg-black/[0.06] text-[#111113] dark:bg-white/[0.11] dark:text-white",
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

/**
 * Authentic macOS Tahoe / Apple Files beveled Liquid Glass Folder Emblem.
 */
export function AppleFolderEmblem({
  variant = "pooled",
  size = "md",
  selected = false,
  className,
}: {
  variant?: "pooled" | "physical" | "shared" | "starred" | "system";
  size?: "sm" | "md" | "lg";
  selected?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const dimClass =
    size === "sm"
      ? "h-6 w-7"
      : size === "lg"
      ? "h-12 w-14"
      : "h-9 w-10";

  const gradients: Record<string, { back: [string, string]; front: [string, string]; edge: string }> = {
    pooled: {
      back: ["#2D93FF", "#0A6AD8"],
      front: ["#69C0FF", "#0A84FF"],
      edge: "#BEE5FF",
    },
    physical: {
      back: ["#2FB5E8", "#0A82B8"],
      front: ["#7BE0FF", "#32ADE6"],
      edge: "#D4F5FF",
    },
    shared: {
      back: ["#2DC758", "#18963A"],
      front: ["#5EEB83", "#28CD41"],
      edge: "#C9FAD6",
    },
    starred: {
      back: ["#EE9B1A", "#C46D00"],
      front: ["#FFC966", "#FF9F0A"],
      edge: "#FFEAC0",
    },
    system: {
      back: ["#5E72E4", "#364BC5"],
      front: ["#8CA6FF", "#5878F5"],
      edge: "#DCE4FF",
    },
  };
  const g = gradients[variant] || gradients.pooled;

  return (
    <span
      className={clsx(
        "relative inline-flex shrink-0 items-center justify-center transition-transform duration-200 ease-spring",
        selected && "scale-[1.05]",
        dimClass,
        className
      )}
    >
      <svg viewBox="0 0 44 38" fill="none" className="h-full w-full drop-shadow-[0_3px_8px_rgba(10,132,255,0.24)]">
        <defs>
          <linearGradient id={`af-back-${uid}`} x1="4" y1="2" x2="36" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={g.back[0]} />
            <stop offset="100%" stopColor={g.back[1]} />
          </linearGradient>
          <linearGradient id={`af-front-${uid}`} x1="8" y1="9" x2="38" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={g.front[0]} />
            <stop offset="100%" stopColor={g.front[1]} />
          </linearGradient>
        </defs>
        {/* Back Tab Silhouette */}
        <path
          d="M2 8.5C2 5.46 4.46 3 7.5 3H15.2C16.75 3 18.21 3.74 19.12 4.99L21.05 7.64C21.52 8.28 22.27 8.66 23.06 8.66H36.5C39.54 8.66 42 11.12 42 14.16V29.5C42 32.54 39.54 35 36.5 35H7.5C4.46 35 2 32.54 2 29.5V8.5Z"
          fill={`url(#af-back-${uid})`}
        />
        {/* Frosted Paper Lip Hint */}
        <rect x="6" y="9.2" width="32" height="4" rx="2" fill="#FFFFFF" fillOpacity="0.48" />
        {/* Front Glass Leaf */}
        <rect x="2" y="10.8" width="40" height="24.2" rx="6" fill={`url(#af-front-${uid})`} />
        {/* Top Specular Specular Lip */}
        <rect
          x="2.5"
          y="11.3"
          width="39"
          height="23.2"
          rx="5.5"
          stroke={g.edge}
          strokeOpacity="0.58"
          strokeWidth="1"
        />
      </svg>
    </span>
  );
}

/**
 * Circular Apple Files / Finder Selection Ring.
 */
export function GlassCheckbox({
  checked,
  onChange,
  onClick,
  ariaLabel,
  className,
}: {
  checked: boolean;
  onChange?: (next: boolean) => void;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented && onChange) {
          onChange(!checked);
        }
      }}
      className={clsx(
        "inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-all duration-150 ease-spring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]",
        checked
          ? "border-[#0A84FF] bg-[#0A84FF] text-white shadow-[0_2px_6px_rgba(10,132,255,0.45)]"
          : "border-black/20 bg-white/60 hover:border-[#0A84FF]/65 dark:border-white/25 dark:bg-white/[0.06] dark:hover:border-[#0A84FF]/80",
        className
      )}
    >
      <motion.span
        initial={false}
        animate={checked ? { scale: 1, opacity: 1 } : { scale: 0.4, opacity: 0 }}
        transition={AppleSprings.switchThumb}
        className="flex items-center justify-center"
      >
        <Check className="h-2.5 w-2.5 stroke-[3]" />
      </motion.span>
    </button>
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
        whileTap={disabled ? undefined : { width: 31 }}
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
                ? "text-[#111113] dark:text-white"
                : "text-[#6E6E73] hover:text-[#111113] dark:text-[#8E8E93] dark:hover:text-white"
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutGroupId}
                transition={AppleSprings.segmented}
                className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_1px_4px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.04)] dark:bg-[#2C2C2E] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_2px_6px_rgba(0,0,0,0.45)]"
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
  disabled,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "destructive" | "ghost";
}) {
  const style =
    variant === "primary"
      ? "db-btn-primary"
      : variant === "destructive"
      ? "inline-flex items-center justify-center gap-1.5 rounded-full bg-[#FF453A] px-4 py-1.5 text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_2px_10px_-2px_rgba(255,69,58,0.4)] transition hover:brightness-110 active:scale-[0.96] disabled:opacity-45"
      : variant === "ghost"
      ? "db-btn-ghost"
      : "db-btn-secondary";

  const {
    onDrag: _ignoredOnDrag,
    onDragStart: _ignoredOnDragStart,
    onDragEnd: _ignoredOnDragEnd,
    onAnimationStart: _ignoredOnAnimStart,
    ...buttonProps
  } = rest;

  return (
    <motion.button
      whileTap={disabled ? undefined : { scale: 0.965 }}
      transition={AppleSprings.tap}
      disabled={disabled}
      className={clsx(style, className)}
      {...buttonProps}
    >
      {children}
    </motion.button>
  );
}

export function CapsuleProgress({
  percent,
  tone = "blue",
  heightClass = "h-1.5",
  className,
}: {
  percent: number;
  tone?: "blue" | "green" | "orange" | "red";
  heightClass?: string;
  className?: string;
}) {
  const fill =
    tone === "green"
      ? "bg-[#30D158]"
      : tone === "orange"
      ? "bg-[#FF9F0A]"
      : tone === "red"
      ? "bg-[#FF453A]"
      : "bg-[#0A84FF]";
  const clamped = Math.max(0, Math.min(100, percent));

  return (
    <div
      className={clsx(
        "w-full overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.10]",
        heightClass,
        className
      )}
    >
      <div
        className={clsx("h-full rounded-full transition-all duration-300 ease-spring", fill)}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export function FloatingGlassToast({
  banner,
  onDismiss,
}: {
  banner: { kind: "info" | "error" | "success"; text: string } | null;
  onDismiss: () => void;
}) {
  return (
    <AnimatePresence>
      {banner && (
        <motion.div
          key={`${banner.kind}-${banner.text}`}
          initial={{ opacity: 0, y: 18, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.96 }}
          transition={AppleSprings.menuOpen}
          className="app-no-drag pointer-events-auto fixed bottom-5 right-5 z-[60] flex max-w-[min(460px,calc(100vw-2rem))] items-center gap-2.5 rounded-full border border-black/[0.10] bg-white/95 px-4 py-2.5 text-[12.5px] font-medium text-[#111113] shadow-[0_18px_48px_-12px_rgba(0,0,0,0.22)] backdrop-blur-2xl dark:border-white/[0.18] dark:bg-[#1C1C1E]/95 dark:text-white dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.88)]"
        >
          {banner.kind === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#30D158]" />
          ) : banner.kind === "error" ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-[#FF453A]" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[#0A84FF]" />
          )}
          <span className="line-clamp-2 leading-snug">{banner.text}</span>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="ml-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[#8E8E93] transition hover:bg-black/[0.06] hover:text-black dark:hover:bg-white/[0.10] dark:hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function GlassModal({
  open,
  onClose,
  maxWidthClass = "max-w-md",
  children,
}: {
  open: boolean;
  onClose: () => void;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-md dark:bg-black/60"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.955, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={AppleSprings.sheetEase}
            onClick={(e) => e.stopPropagation()}
            className={clsx("db-glass-panel w-full rounded-[28px] p-6", maxWidthClass)}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
