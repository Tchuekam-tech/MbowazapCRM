"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useTheme } from "@/hooks/use-theme";
import { MODES, THEMES, type Mode, type ThemeId } from "@/lib/themes";
import {
  LOCALE_COOKIE,
  LOCALE_META,
  SUPPORTED_LOCALES,
  type AppLocale,
} from "@/i18n/locales";
import { cn } from "@/lib/utils";
import { CheckSvg } from "@/components/icons/app-svg";
import { SettingsPanelHead } from "./settings-panel-head";

export function AppearancePanel() {
  const router = useRouter();
  const locale = useLocale();
  const { theme, setTheme, mode, setMode } = useTheme();
  const t = useTranslations("Settings.appearance");

  function handleSelectLocale(nextLocale: AppLocale) {
    if (nextLocale === locale) return;
    document.cookie = `${LOCALE_COOKIE}=${nextLocale}; Path=/; Max-Age=31536000; SameSite=Lax`;
    toast.success(t("languageUpdated", { language: LOCALE_META[nextLocale].nativeLabel }));
    router.refresh();
  }

  return (
    <section className="max-w-3xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title={t("title")}
        description={t("description")}
      />

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-foreground">{t("mode")}</h3>

        <div
          role="radiogroup"
          aria-label={t("colorMode")}
          className="grid max-w-lg grid-cols-2 gap-3"
        >
          {MODES.map((m) => (
            <ModeCard
              key={m}
              mode={m}
              isActive={m === mode}
              onPick={() => setMode(m)}
            />
          ))}
        </div>
      </div>

      <div className="mt-8 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            {t("language")}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("languageDescription")}
          </p>
        </div>

        <div
          role="radiogroup"
          aria-label={t("language")}
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5"
        >
          {SUPPORTED_LOCALES.map((loc) => {
            const meta = LOCALE_META[loc];
            const isActive = loc === locale;
            return (
              <button
                key={loc}
                type="button"
                role="radio"
                aria-checked={isActive}
                onClick={() => handleSelectLocale(loc)}
                className={cn(
                  "surface-card flex cursor-pointer flex-col items-start gap-1 rounded-xl border bg-card px-3.5 py-2.5 text-left transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring/35",
                  isActive
                    ? "border-primary ring-2 ring-primary/20"
                    : "border-border/90 hover:bg-muted/40",
                )}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="text-sm font-semibold text-foreground">
                    {meta.nativeLabel}
                  </span>
                  {isActive && (
                    <CheckSvg className="h-3.5 w-3.5 shrink-0 text-primary" />
                  )}
                </div>
                <span className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  {loc}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-8 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">
          {t("accentColor")}
        </h3>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {THEMES.map((tObj) => (
            <ThemeCard
              key={tObj.id}
              id={tObj.id}
              name={tObj.name}
              tagline={tObj.tagline}
              swatch={tObj.swatch}
              isActive={tObj.id === theme}
              onPick={() => setTheme(tObj.id)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function ModeCard({
  mode,
  isActive,
  onPick,
}: {
  mode: Mode;
  isActive: boolean;
  onPick: () => void;
}) {
  const t = useTranslations("Settings.appearance");
  const isLight = mode === "light";

  return (
    <button
      type="button"
      role="radio"
      onClick={onPick}
      aria-checked={isActive}
      aria-label={t("useMode", { mode })}
      className={cn(
        "surface-card flex cursor-pointer flex-col gap-3 rounded-xl border bg-card p-3.5 text-left transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring/35",
        isActive
          ? "border-primary ring-2 ring-primary/20"
          : "border-border/90 hover:bg-muted/40",
      )}
    >
      {/* Mini macOS-style window preview */}
      <div
        aria-hidden
        className={cn(
          "flex h-16 w-full overflow-hidden rounded-xl border",
          isLight
            ? "border-zinc-200 bg-[#f5f5f7]"
            : "border-zinc-800 bg-[#141414]",
        )}
      >
        <div
          className={cn(
            "w-1/4 border-r p-1.5 space-y-1",
            isLight
              ? "border-zinc-200 bg-white"
              : "border-zinc-800 bg-[#1b1b1b]",
          )}
        >
          <div className="flex gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-zinc-400/60" />
            <span className="h-1.5 w-1.5 rounded-full bg-zinc-400/40" />
          </div>
          <div className="h-1.5 w-full rounded-full bg-primary/60" />
          <div className={cn("h-1 w-4/5 rounded-full", isLight ? "bg-zinc-200" : "bg-zinc-800")} />
        </div>
        <div className="flex-1 p-2 space-y-1.5">
          <div className={cn("h-2 w-1/2 rounded-full", isLight ? "bg-zinc-300" : "bg-zinc-700")} />
          <div
            className={cn(
              "h-6 w-full rounded-md border",
              isLight
                ? "border-zinc-200/80 bg-white"
                : "border-zinc-800 bg-[#1e1e1e]",
            )}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-sm font-semibold capitalize text-foreground">
          {mode}
        </span>
        {isActive && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary">
            <CheckSvg className="h-3 w-3" />
            {t("active")}
          </span>
        )}
      </div>
    </button>
  );
}

function ThemeCard({
  id,
  name,
  tagline,
  swatch,
  isActive,
  onPick,
}: {
  id: ThemeId;
  name: string;
  tagline: string;
  swatch: string;
  isActive: boolean;
  onPick: () => void;
}) {
  const t = useTranslations("Settings.appearance");
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={isActive}
      aria-label={t("useTheme", { name })}
      className={cn(
        "surface-card flex cursor-pointer flex-col gap-3 rounded-xl border bg-card p-4 text-left transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring/35",
        isActive
          ? "border-primary ring-2 ring-primary/20"
          : "border-border/90 hover:bg-muted/40",
      )}
    >
      <div className="flex items-center justify-between">
        <span
          aria-hidden
          className="h-7 w-7 shrink-0 rounded-full"
          style={{
            background: swatch,
            boxShadow: "inset 0 0 0 1px oklch(0 0 0 / 0.12)",
          }}
        />
        {isActive && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary">
            <CheckSvg className="h-3 w-3" />
            {t("active")}
          </span>
        )}
      </div>
      <div>
        <div className="text-sm font-semibold text-foreground">{name}</div>
        <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {tagline}
        </div>
      </div>
      <span className="sr-only">Theme id: {id}</span>
    </button>
  );
}
