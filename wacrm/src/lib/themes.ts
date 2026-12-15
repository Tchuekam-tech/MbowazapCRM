/**
 * Single source of truth for the color-theme catalog.
 *
 * The CSS variables live in `src/app/globals.css` under
 * `html[data-theme="..."]` blocks. This module carries the metadata
 * used by the Settings appearance picker and the no-flash boot script.
 */

export const THEME_IDS = [
  "cobalt",
  "graphite",
  "emerald",
  "teal",
  "amber",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME: ThemeId = "cobalt";

export const STORAGE_KEY = "wacrm.theme";

/**
 * MODE — light/dark surface axis, orthogonal to the accent theme.
 * Defaults to light for a crisp Apple-grade workspace.
 */
export const MODES = ["light", "dark"] as const;

export type Mode = (typeof MODES)[number];

export const DEFAULT_MODE: Mode = "light";

export const MODE_STORAGE_KEY = "wacrm.mode";

export const UI_VERSION_STORAGE_KEY = "wacrm.ui_version";
export const UI_VERSION = "2";

export function isMode(value: unknown): value is Mode {
  return (
    typeof value === "string" && (MODES as ReadonlyArray<string>).includes(value)
  );
}

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  tagline: string;
  swatch: string;
}

export const THEMES: ReadonlyArray<ThemeMeta> = [
  {
    id: "cobalt",
    name: "Apple Blue",
    tagline: "Crisp system blue — focused, legible, and calm.",
    swatch: "oklch(0.546 0.215 256)",
  },
  {
    id: "graphite",
    name: "Graphite",
    tagline: "Monochrome ink — pure editorial restraint.",
    swatch: "oklch(0.32 0.006 260)",
  },
  {
    id: "emerald",
    name: "Forest",
    tagline: "Balanced emerald — natural signal for messaging.",
    swatch: "oklch(0.527 0.145 155)",
  },
  {
    id: "teal",
    name: "Ocean",
    tagline: "Refined slate-teal — steady and composed.",
    swatch: "oklch(0.52 0.115 186)",
  },
  {
    id: "amber",
    name: "Bronze",
    tagline: "Warm executive bronze — approachable and clear.",
    swatch: "oklch(0.58 0.155 58)",
  },
];

export function isThemeId(value: unknown): value is ThemeId {
  return (
    typeof value === "string" &&
    (THEME_IDS as ReadonlyArray<string>).includes(value)
  );
}
