"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/hooks/use-auth";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { cn } from "@/lib/utils";
import {
  BellSvg,
  ChevronRightSvg,
  LogOutSvg,
  MenuSvg,
  SearchSvg,
  SettingsSvg,
  UserSvg,
} from "@/components/icons/app-svg";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ModeToggle } from "@/components/layout/mode-toggle";

const pageTitles: Record<string, string> = {
  "/dashboard": "dashboard",
  "/inbox": "inbox",
  "/notifications": "notifications",
  "/contacts": "contacts",
  "/pipelines": "pipelines",
  "/marketing": "marketing",
  "/jarvis": "jarvis",
  "/broadcasts": "broadcasts",
  "/automations": "automations",
  "/flows": "flows",
  "/agents": "agents",
  "/settings": "settings",
};

function getPageTitleKey(pathname: string): string {
  if (pageTitles[pathname]) return pageTitles[pathname];
  const match = Object.entries(pageTitles).find(([path]) =>
    pathname.startsWith(path),
  );
  return match ? match[1] : "dashboard";
}

interface HeaderProps {
  onOpenSidebar?: () => void;
  onOpenCommand?: () => void;
}

export function Header({ onOpenSidebar, onOpenCommand }: HeaderProps) {
  const t = useTranslations("Header");
  const pathname = usePathname();
  const { profile, signOut } = useAuth();
  const unreadNotifications = useUnreadNotifications();
  const titleKey = getPageTitleKey(pathname);
  const isInboxRoute = pathname.startsWith("/inbox");
  const isNotificationsActive = pathname.startsWith("/notifications");

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-background/80 px-3.5 backdrop-blur-xl sm:px-5 lg:px-6">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label={t("openMenu")}
          className="tap-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border/80 bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:hidden"
        >
          <MenuSvg className="h-[18px] w-[18px]" />
        </button>

        {/* Quiet breadcrumb on pages that already render a primary <h1>;
            clear heading on Inbox which owns a full-bleed split view. */}
        {isInboxRoute ? (
          <h1 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
            {t(titleKey as string)}
          </h1>
        ) : (
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
            <Link
              href="/dashboard"
              className="hidden font-medium text-muted-foreground transition-colors hover:text-foreground sm:inline"
            >
              MboWazap
            </Link>
            <ChevronRightSvg className="hidden h-3.5 w-3.5 text-muted-foreground/60 sm:block" />
            <span className="truncate font-semibold text-foreground">
              {t(titleKey as string)}
            </span>
          </nav>
        )}
      </div>

      <div className="flex items-center gap-2">
        {/* Quick Command / Spotlight trigger */}
        {onOpenCommand && (
          <button
            type="button"
            onClick={onOpenCommand}
            aria-label="Open command menu"
            className="tap-press flex h-9 items-center gap-2 rounded-full border border-border/80 bg-card px-3 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <SearchSvg className="h-3.5 w-3.5" />
            <span className="hidden md:inline">{t("searchPlaceholder")}</span>
            <kbd className="hidden rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline">
              ⌘K
            </kbd>
          </button>
        )}

        {/* Canonical Notifications Bell — single location across desktop & mobile */}
        <Link
          href="/notifications"
          aria-label={t("notifications")}
          className={cn(
            "tap-press relative flex h-9 w-9 items-center justify-center rounded-full border transition-colors",
            isNotificationsActive
              ? "border-primary/40 bg-primary-soft text-primary"
              : "border-border/80 bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <BellSvg className="h-4 w-4" />
          {unreadNotifications > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground tabular-nums">
              {unreadNotifications > 9 ? "9+" : unreadNotifications}
            </span>
          )}
        </Link>

        <ModeToggle />

        {/* Mobile-only account menu (desktop owns its single menu in Sidebar footer) */}
        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex items-center rounded-full p-0.5 transition-colors hover:bg-muted focus:outline-none lg:hidden"
            aria-label={t("openAccountMenu")}
          >
            <Avatar className="size-8">
              {profile?.avatar_url ? (
                <AvatarImage
                  src={profile.avatar_url}
                  alt={profile.full_name ?? t("defaultAvatar")}
                />
              ) : null}
              <AvatarFallback className="bg-primary-soft text-xs font-semibold text-primary">
                {initial}
              </AvatarFallback>
            </Avatar>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={6}
            className="min-w-56 bg-popover text-popover-foreground ring-border"
          >
            <div className="px-2 py-1.5">
              <p className="truncate text-sm font-medium text-foreground">
                {profile?.full_name ?? t("defaultUser")}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {profile?.email ?? ""}
              </p>
            </div>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              render={
                <Link
                  href="/settings?tab=profile"
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <UserSvg className="size-4" />
              {t("menuProfile")}
            </DropdownMenuItem>
            <DropdownMenuItem
              render={
                <Link
                  href="/settings"
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <SettingsSvg className="size-4" />
              {t("menuSettings")}
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              onClick={signOut}
              className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
            >
              <LogOutSvg className="size-4" />
              {t("menuSignOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
