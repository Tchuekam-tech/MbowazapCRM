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
        "tap-press flex h-9 w-9 items-center justify-center rounded-full border border-border/80 bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        className,
      )}
    >
      {mode === "dark" ? (
        <SunSvg className="h-4 w-4" />
      ) : (
        <MoonSvg className="h-4 w-4" />
      )}
    </button>
  );
}
