"use client";

import type { ComponentType } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useMobileChrome } from "./mobile-chrome-context";
import {
  CloseSvg,
  InboxSvg,
  IntelligenceSvg,
  MarketingSvg,
  OverviewSvg,
  PlusSvg,
  type SvgIconProps,
} from "@/components/icons/app-svg";

interface DockItem {
  href: string;
  labelKey: string;
  icon: ComponentType<SvgIconProps>;
}

const DOCK_ITEMS: DockItem[] = [
  { href: "/dashboard", labelKey: "home", icon: OverviewSvg },
  { href: "/inbox", labelKey: "inbox", icon: InboxSvg },
  { href: "/jarvis", labelKey: "jarvis", icon: IntelligenceSvg },
  { href: "/marketing", labelKey: "growth", icon: MarketingSvg },
];

export function MobileBottomDock() {
  const pathname = usePathname();
  const t = useTranslations("MobileDock");
  const totalUnread = useTotalUnread();
  const { hideMobileDock, quickSheetOpen, toggleQuickSheet } = useMobileChrome();

  if (hideMobileDock) return null;

  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-x-0 flex items-center justify-center gap-2.5 px-4 lg:hidden",
        quickSheetOpen ? "z-50" : "z-30",
      )}
      style={{ bottom: "max(0.85rem, env(safe-area-inset-bottom))" }}
    >
      <nav
        aria-label={t("navLabel")}
        className="apple-elevated pointer-events-auto flex items-center gap-1 rounded-full border border-border/80 bg-card/88 p-1.5 backdrop-blur-2xl"
      >
        {DOCK_ITEMS.map((item) => {
          const isActive =
            pathname === item.href ||
            (item.href !== "/dashboard" && pathname.startsWith(item.href));
          const Icon = item.icon;
          const showUnread = item.href === "/inbox" && totalUnread > 0;

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={t(item.labelKey)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "tap-press relative flex h-11 items-center justify-center gap-1.5 rounded-full transition-all duration-200",
                isActive
                  ? "bg-foreground px-4 text-background shadow-xs"
                  : "w-11 text-muted-foreground hover:bg-muted/70 hover:text-foreground",
              )}
            >
              <span className="relative flex items-center justify-center">
                <Icon className="h-[18px] w-[18px]" />
                {showUnread && (
                  <span
                    className={cn(
                      "absolute -right-2 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold tabular-nums",
                      isActive
                        ? "bg-primary text-primary-foreground"
                        : "bg-primary text-primary-foreground ring-2 ring-card",
                    )}
                  >
                    {totalUnread > 9 ? "9+" : totalUnread}
                  </span>
                )}
              </span>
              {isActive && (
                <span className="text-xs font-semibold tracking-tight">
                  {t(item.labelKey)}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <button
        type="button"
        onClick={toggleQuickSheet}
        aria-expanded={quickSheetOpen}
        aria-label={quickSheetOpen ? t("closeActions") : t("quickActions")}
        className={cn(
          "apple-elevated tap-press pointer-events-auto flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-full border border-border/60 transition-all duration-200",
          quickSheetOpen
            ? "bg-primary text-primary-foreground"
            : "bg-foreground text-background hover:opacity-95",
        )}
      >
        {quickSheetOpen ? (
          <CloseSvg className="h-5 w-5" />
        ) : (
          <PlusSvg className="h-5 w-5" />
        )}
      </button>
    </div>
  );
}
