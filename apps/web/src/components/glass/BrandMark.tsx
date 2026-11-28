import React, { useId } from "react";

/**
 * DriveBank V3 — Apple Liquid Glass Precision Vault Emblem.
 * Minimalist geometric twin-aperture drive plates suspended inside a beveled squircle lens.
 */
export function BrandMark({
  className = "h-8 w-8",
  monochrome = false,
  animated = false,
}: {
  className?: string;
  monochrome?: boolean;
  animated?: boolean;
}) {
  const uid = useId().replace(/:/g, "");

  if (monochrome) {
    return (
      <svg
        viewBox="0 0 128 128"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect x="10" y="10" width="108" height="108" rx="30" stroke="currentColor" strokeWidth="5.5" />
        <rect x="30" y="34" width="68" height="24" rx="12" fill="currentColor" fillOpacity="0.92" />
        <rect x="30" y="70" width="68" height="24" rx="12" fill="currentColor" fillOpacity="0.46" />
        <circle cx="82" cy="46" r="4.5" fill="var(--lg-bg, #ffffff)" />
        <circle cx="82" cy="82" r="4.5" fill="var(--lg-bg, #ffffff)" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 128 128"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        {/* Brushed Apple Dark Titanium Lens */}
        <linearGradient id={`dbShell-${uid}`} x1="16" y1="8" x2="112" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#262629" />
          <stop offset="52%" stopColor="#121214" />
          <stop offset="100%" stopColor="#050507" />
        </linearGradient>

        {/* Soft Directional 45-deg Specular Sheen */}
        <linearGradient id={`dbSpecular-${uid}`} x1="14" y1="10" x2="108" y2="114" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.44" />
          <stop offset="32%" stopColor="#FFFFFF" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.16" />
        </linearGradient>

        {/* System Blue Translucent Optical Plate */}
        <linearGradient id={`dbPlateTop-${uid}`} x1="30" y1="30" x2="98" y2="66" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#64D2FF" />
          <stop offset="55%" stopColor="#0A84FF" />
          <stop offset="100%" stopColor="#0055D4" />
        </linearGradient>

        {/* Frosted Quartz Secondary Plate */}
        <linearGradient id={`dbPlateBot-${uid}`} x1="28" y1="68" x2="100" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#D1D1D6" stopOpacity="0.88" />
        </linearGradient>

        {/* Subtle Inner Radial Ambient Light */}
        <radialGradient
          id={`dbAura-${uid}`}
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(46 32) rotate(48) scale(72)"
        >
          <stop offset="0%" stopColor="#0A84FF" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#0A84FF" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Outer iOS Squircle Vessel */}
      <rect x="6" y="6" width="116" height="116" rx="31" fill={`url(#dbShell-${uid})`} />
      <rect x="6" y="6" width="116" height="116" rx="31" fill={`url(#dbAura-${uid})`} />
      <rect x="7" y="7" width="114" height="114" rx="30" stroke={`url(#dbSpecular-${uid})`} strokeWidth="1.75" />

      {/* Precision Twin-Drive Plates */}
      <g className={animated ? "origin-center transition-transform duration-500 ease-spring" : undefined}>
        {/* Primary Pool Plate */}
        <rect x="28" y="34" width="72" height="25" rx="12.5" fill={`url(#dbPlateTop-${uid})`} />
        <rect
          x="28.75"
          y="34.75"
          width="70.5"
          height="23.5"
          rx="11.75"
          stroke="#FFFFFF"
          strokeOpacity="0.36"
          strokeWidth="1.2"
        />
        <circle cx="84" cy="46.5" r="4" fill="#FFFFFF" fillOpacity="0.95" />

        {/* Frosted Unified Index Plate */}
        <rect x="28" y="69" width="72" height="25" rx="12.5" fill={`url(#dbPlateBot-${uid})`} />
        <rect
          x="28.75"
          y="69.75"
          width="70.5"
          height="23.5"
          rx="11.75"
          stroke="#FFFFFF"
          strokeOpacity="0.7"
          strokeWidth="1.2"
        />
        {/* Live Integrity Mint Dot */}
        <circle cx="84" cy="81.5" r="4.5" fill="#30D158" />
        <path
          d="M40 81.5H68"
          stroke="#1C1C1E"
          strokeOpacity="0.22"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
