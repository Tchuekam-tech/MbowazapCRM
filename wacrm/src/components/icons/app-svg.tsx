import type { SVGProps } from "react";

export type SvgIconProps = SVGProps<SVGSVGElement>;

/**
 * MboWazap geometric brand emblem — refined rounded conversation mark
 * with crisp horizontal signal stroke.
 */
export function MboWazapMark({ className, ...props }: SvgIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7A2.5 2.5 0 0 1 16.5 16H10.2L5.5 19.5V16H7.5A2.5 2.5 0 0 1 5 13.5v-7Z" />
      <path d="M9.2 10h5.6" />
    </svg>
  );
}

export function OverviewSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.75" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.75" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.75" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.75" />
    </svg>
  );
}

export function InboxSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h10a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 17 16h-6.4L6 19.5V16H7a2.5 2.5 0 0 1-2.5-2.5v-7Z" />
    </svg>
  );
}

export function ContactsSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="9.5" cy="8.5" r="3.25" />
      <path d="M3.75 19.25a5.75 5.75 0 0 1 11.5 0" />
      <path d="M16.5 6.25a2.75 2.75 0 0 1 0 5" />
      <path d="M17.5 14.5a4.5 4.5 0 0 1 3 4.75" />
    </svg>
  );
}

export function PipelinesSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <rect x="3.5" y="4.5" width="4.5" height="14" rx="1.25" />
      <rect x="9.75" y="4.5" width="4.5" height="9.5" rx="1.25" />
      <rect x="16" y="4.5" width="4.5" height="12" rx="1.25" />
    </svg>
  );
}

export function MarketingSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17" />
      <path d="M12 3.5a12.5 12.5 0 0 1 0 17 12.5 12.5 0 0 1 0-17Z" />
    </svg>
  );
}

export function VideoSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <rect x="3.5" y="5.5" width="12.5" height="13" rx="2.5" />
      <path d="m16 10 4.5-2.75v9.5L16 14" />
    </svg>
  );
}

export function BroadcastsSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="12" cy="12" r="2" />
      <path d="M7.75 16.25a6 6 0 0 1 0-8.5" />
      <path d="M16.25 7.75a6 6 0 0 1 0 8.5" />
      <path d="M4.75 19.25a10.25 10.25 0 0 1 0-14.5" />
      <path d="M19.25 4.75a10.25 10.25 0 0 1 0 14.5" />
    </svg>
  );
}

export function IntelligenceSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="12" cy="12" r="8.25" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.75V6" />
      <path d="M12 18v2.25" />
      <path d="M3.75 12H6" />
      <path d="M18 12h2.25" />
    </svg>
  );
}

export function AgentsSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <rect x="4" y="6.5" width="16" height="12" rx="3" />
      <path d="M12 3.5v3" />
      <circle cx="9.25" cy="12.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="14.75" cy="12.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function AutomationsSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M13.25 3.5 5.75 13h5.5l-.5 7.5L18.25 11h-5.5l.5-7.5Z" />
    </svg>
  );
}

export function FlowsSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="6.5" cy="6.5" r="2.25" />
      <circle cx="17.5" cy="6.5" r="2.25" />
      <circle cx="12" cy="17.5" r="2.25" />
      <path d="M6.5 8.75v2.25a2.5 2.5 0 0 0 2.5 2.5h6a2.5 2.5 0 0 0 2.5-2.5V8.75" />
      <path d="M12 13.5v1.75" />
    </svg>
  );
}

export function SettingsSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M4 7h10" />
      <path d="M18 7h2" />
      <circle cx="16" cy="7" r="2" />
      <path d="M4 17h4" />
      <path d="M12 17h8" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  );
}

export function BellSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M6.5 10a5.5 5.5 0 1 1 11 0c0 4.25 1.75 5.75 2.25 6.5H4.25c.5-.75 2.25-2.25 2.25-6.5Z" />
      <path d="M10 19.5a2.25 2.25 0 0 0 4 0" />
    </svg>
  );
}

export function SearchSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="11" cy="11" r="6.75" />
      <path d="m16 16 4.25 4.25" />
    </svg>
  );
}

export function SunSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2" />
      <path d="M12 19v2" />
      <path d="m5.64 5.64 1.41 1.41" />
      <path d="m16.95 16.95 1.41 1.41" />
      <path d="M3 12h2" />
      <path d="M19 12h2" />
      <path d="m5.64 18.36 1.41-1.41" />
      <path d="m16.95 7.05 1.41-1.41" />
    </svg>
  );
}

export function MoonSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M20.25 14.25A8.25 8.25 0 0 1 9.75 3.75a8.25 8.25 0 1 0 10.5 10.5Z" />
    </svg>
  );
}

export function MenuSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true" className={className} {...props}>
      <path d="M4.5 7.5h15" />
      <path d="M4.5 12h15" />
      <path d="M4.5 16.5h10.5" />
    </svg>
  );
}

export function CloseSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true" className={className} {...props}>
      <path d="M6.5 6.5 17.5 17.5" />
      <path d="M17.5 6.5 6.5 17.5" />
    </svg>
  );
}

export function PlusSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.85} strokeLinecap="round" aria-hidden="true" className={className} {...props}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

export function ArrowRightSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

export function ChevronRightSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="m9.5 6.5 5.5 5.5-5.5 5.5" />
    </svg>
  );
}

export function UserSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 19.25a7 7 0 0 1 14 0" />
    </svg>
  );
}

export function LogOutSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M9 4.5H6A1.5 1.5 0 0 0 4.5 6v12A1.5 1.5 0 0 0 6 19.5h3" />
      <path d="M15.5 16.5 20 12l-4.5-4.5" />
      <path d="M20 12H9.5" />
    </svg>
  );
}

export function CheckSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="m5.5 12.5 4.25 4.25L18.5 7.5" />
    </svg>
  );
}

export function SparkPulseSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M12 3.5v4" />
      <path d="M12 16.5v4" />
      <path d="M3.5 12h4" />
      <path d="M16.5 12h4" />
      <circle cx="12" cy="12" r="2.75" />
    </svg>
  );
}

/* ============================================================
 * Minimalist Architectural Empty-State SVGs
 * ============================================================ */

export function EmptyInboxSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className} {...props}>
      <rect x="10" y="14" width="44" height="32" rx="8" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.45" />
      <path d="M18 26h20" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.45" />
      <path d="M18 33h13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.28" />
      <circle cx="48" cy="44" r="8" fill="var(--card)" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.5" />
      <path d="M45 44h6M48 41v6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.65" />
    </svg>
  );
}

export function EmptyChartSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 64 48" fill="none" aria-hidden="true" className={className} {...props}>
      <path d="M8 40h48" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.25" />
      <rect x="14" y="26" width="6" height="10" rx="2" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.4" />
      <rect x="25" y="18" width="6" height="18" rx="2" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.55" />
      <rect x="36" y="22" width="6" height="14" rx="2" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.4" />
      <rect x="47" y="12" width="6" height="24" rx="2" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.65" />
    </svg>
  );
}

/* ============================================================
 * Monochrome Reaction Picker SVGs (render cleanly instead of OS emojis)
 * ============================================================ */

export function ReactionLikeSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M7 11v9H4.5A1.5 1.5 0 0 1 3 18.5v-6A1.5 1.5 0 0 1 4.5 11H7Zm0 0 3.2-6.4A1.5 1.5 0 0 1 13 5.3V9h5.2a2 2 0 0 1 1.97 2.34l-1.1 6.5A2 2 0 0 1 17.1 19.5H7" />
    </svg>
  );
}

export function ReactionLoveSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="M12 20s-7.5-4.7-7.5-10.25A4.25 4.25 0 0 1 12 6.8a4.25 4.25 0 0 1 7.5 2.95C19.5 15.3 12 20 12 20Z" />
    </svg>
  );
}

export function ReactionJoySvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 14a3.75 3.75 0 0 0 7 0" />
      <path d="M9 10.25h.01" strokeWidth={2.2} />
      <path d="M15 10.25h.01" strokeWidth={2.2} />
    </svg>
  );
}

export function ReactionWowSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="15" r="1.5" />
      <path d="M9 9.75h.01" strokeWidth={2.2} />
      <path d="M15 9.75h.01" strokeWidth={2.2} />
    </svg>
  );
}

export function ReactionSadSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9 15.75a3.75 3.75 0 0 1 6 0" />
      <path d="M9 10.25h.01" strokeWidth={2.2} />
      <path d="M15 10.25h.01" strokeWidth={2.2} />
    </svg>
  );
}

export function ReactionThanksSvg({ className, ...props }: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      <path d="m7.5 12.5 3.25 3.25 6-6.5" />
      <circle cx="12" cy="12" r="8.5" />
    </svg>
  );
}
