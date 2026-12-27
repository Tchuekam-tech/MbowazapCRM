"use client";

import { useTranslations } from "next-intl";
import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";
import { MoonSvg, SunSvg } from "@/components/icons/app-svg";

export function ModeToggle({ className }: { className?: string }) {
  const t = useTranslations("ModeToggle");
  const { mode, toggleMode } = useTheme();
  const goingTo = mode === "dark" ? "light" : "dark";
  const switchLabel = t("switchMode", { mode: goingTo });

  return (
    <button
      type="button"
      onClick={toggleMode}
      aria-label={switchLabel}
      title={switchLabel}
      className={cn(
        "tap-press flex size-9 cursor-pointer items-center justify-center rounded-lg border border-border/90 bg-card text-muted-foreground shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/35 focus-visible:outline-none",
        className,
      )}
    >
      {/* CSS-driven icon swap matches data-mode before React hydrates (zero flash, zero hydration mismatch) */}
      <SunSvg className="hidden size-4 dark:block" />
      <MoonSvg className="block size-4 dark:hidden" />
    </button>
  );
}
