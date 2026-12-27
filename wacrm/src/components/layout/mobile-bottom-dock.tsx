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

const LEFT_ITEMS: DockItem[] = [
  { href: "/dashboard", labelKey: "home", icon: OverviewSvg },
  { href: "/inbox", labelKey: "inbox", icon: InboxSvg },
];

const RIGHT_ITEMS: DockItem[] = [
  { href: "/jarvis", labelKey: "jarvis", icon: IntelligenceSvg },
  { href: "/marketing", labelKey: "growth", icon: MarketingSvg },
];

export function MobileBottomDock() {
  const pathname = usePathname();
  const t = useTranslations("MobileDock");
  const totalUnread = useTotalUnread();
  const { hideMobileDock, quickSheetOpen, toggleQuickSheet } = useMobileChrome();

  if (hideMobileDock) return null;

  const renderLink = (item: DockItem) => {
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
          "tap-press relative flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg py-1 transition-colors",
          isActive
            ? "text-primary"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <span className="relative flex items-center justify-center">
          <Icon className="size-[19px]" />
          {showUnread && (
            <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-md bg-primary px-1 text-[9px] font-bold text-primary-foreground tabular-nums">
              {totalUnread > 9 ? "9+" : totalUnread}
            </span>
          )}
        </span>
        <span className="text-[10px] font-medium tracking-[-0.01em]">
          {t(item.labelKey)}
        </span>
      </Link>
    );
  };

  return (
    <div
      className={cn(
        "fixed inset-x-0 bottom-0 border-t border-border/90 bg-card/95 backdrop-blur-md lg:hidden",
        quickSheetOpen ? "z-50" : "z-30",
      )}
    >
      <nav
        aria-label={t("navLabel")}
        className="safe-bottom mx-auto flex max-w-md items-center justify-around gap-1 px-2 pt-1.5"
      >
        {LEFT_ITEMS.map(renderLink)}

        <button
          type="button"
          onClick={toggleQuickSheet}
          aria-expanded={quickSheetOpen}
          aria-label={quickSheetOpen ? t("closeActions") : t("quickActions")}
          className={cn(
            "tap-press mx-1 flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl transition-colors",
            quickSheetOpen
              ? "bg-primary text-primary-foreground"
              : "bg-foreground text-background hover:opacity-90",
          )}
        >
          {quickSheetOpen ? (
            <CloseSvg className="size-4.5" />
          ) : (
            <PlusSvg className="size-4.5" />
          )}
        </button>

        {RIGHT_ITEMS.map(renderLink)}
      </nav>
    </div>
  );
}
