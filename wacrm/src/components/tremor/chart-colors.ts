// ============================================================
// Refined, restrained chart color registry (Stripe × Linear)
// Zero garish neon pinks/fuchsias/purples — uses semantic
// accents and calibrated neutral/data tones.
// ============================================================

export type ColorUtility = "bg" | "stroke" | "fill" | "text"

export const chartColors = {
  primary: {
    bg: "bg-primary",
    stroke: "stroke-primary",
    fill: "fill-primary",
    text: "text-primary",
  },
  blue: {
    bg: "bg-blue-600 dark:bg-blue-500",
    stroke: "stroke-blue-600 dark:stroke-blue-500",
    fill: "fill-blue-600 dark:fill-blue-500",
    text: "text-blue-600 dark:text-blue-400",
  },
  emerald: {
    bg: "bg-emerald-600 dark:bg-emerald-500",
    stroke: "stroke-emerald-600 dark:stroke-emerald-500",
    fill: "fill-emerald-600 dark:fill-emerald-500",
    text: "text-emerald-700 dark:text-emerald-400",
  },
  teal: {
    bg: "bg-teal-600 dark:bg-teal-500",
    stroke: "stroke-teal-600 dark:stroke-teal-500",
    fill: "fill-teal-600 dark:fill-teal-500",
    text: "text-teal-700 dark:text-teal-400",
  },
  amber: {
    bg: "bg-amber-600 dark:bg-amber-500",
    stroke: "stroke-amber-600 dark:stroke-amber-500",
    fill: "fill-amber-600 dark:fill-amber-500",
    text: "text-amber-700 dark:text-amber-400",
  },
  sky: {
    bg: "bg-sky-600 dark:bg-sky-500",
    stroke: "stroke-sky-600 dark:stroke-sky-500",
    fill: "fill-sky-600 dark:fill-sky-500",
    text: "text-sky-700 dark:text-sky-400",
  },
  rose: {
    bg: "bg-rose-600 dark:bg-rose-500",
    stroke: "stroke-rose-600 dark:stroke-rose-500",
    fill: "fill-rose-600 dark:fill-rose-500",
    text: "text-rose-700 dark:text-rose-400",
  },
  gray: {
    bg: "bg-muted-foreground",
    stroke: "stroke-muted-foreground",
    fill: "fill-muted-foreground",
    text: "text-muted-foreground",
  },
} as const satisfies {
  [color: string]: {
    [key in ColorUtility]: string
  }
}

export type AvailableChartColorsKeys = keyof typeof chartColors

export const AvailableChartColors: AvailableChartColorsKeys[] = Object.keys(
  chartColors,
) as Array<AvailableChartColorsKeys>

export const constructCategoryColors = (
  categories: string[],
  colors: AvailableChartColorsKeys[],
): Map<string, AvailableChartColorsKeys> => {
  const categoryColors = new Map<string, AvailableChartColorsKeys>()
  categories.forEach((category, index) => {
    categoryColors.set(category, colors[index % colors.length])
  })
  return categoryColors
}

export const getColorClassName = (
  color: AvailableChartColorsKeys,
  type: ColorUtility,
): string => {
  const fallbackColor = {
    bg: "bg-muted-foreground",
    stroke: "stroke-muted-foreground",
    fill: "fill-muted-foreground",
    text: "text-muted-foreground",
  }
  return chartColors[color]?.[type] ?? fallbackColor[type]
}
