"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, type ComponentType } from "react";
import { useTranslations } from "next-intl";
import { Crown, Shield, UserCog, UsersRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import type { AccountRole } from "@/lib/auth/roles";
import {
  AgentsSvg,
  AutomationsSvg,
  BroadcastsSvg,
  CloseSvg,
  ContactsSvg,
  FlowsSvg,
  InboxSvg,
  IntelligenceSvg,
  LogOutSvg,
  MarketingSvg,
  MboWazapMark,
  OverviewSvg,
  PipelinesSvg,
  SettingsSvg,
  UserSvg,
  type SvgIconProps,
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

const ROLE_CHIP: Record<
  AccountRole,
  { icon: ComponentType<{ className?: string }>; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    className:
      "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    className: "border-primary/35 bg-primary-soft text-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    className: "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: UserSvg,
    labelKey: "roleViewer",
    className: "border-border bg-card text-muted-foreground",
  },
};

interface NavItem {
  href: string;
  labelKey: string;
  icon: ComponentType<SvgIconProps>;
  beta?: boolean;
}

interface NavGroup {
  groupKey: "groupCore" | "groupCrm" | "groupGrowth" | "groupAutomation";
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    groupKey: "groupCore",
    items: [
      { href: "/dashboard", labelKey: "dashboard", icon: OverviewSvg },
      { href: "/inbox", labelKey: "inbox", icon: InboxSvg },
    ],
  },
  {
    groupKey: "groupCrm",
    items: [
      { href: "/contacts", labelKey: "contacts", icon: ContactsSvg },
      { href: "/pipelines", labelKey: "pipelines", icon: PipelinesSvg },
    ],
  },
  {
    groupKey: "groupGrowth",
    items: [
      { href: "/marketing", labelKey: "marketing", icon: MarketingSvg },
      { href: "/broadcasts", labelKey: "broadcasts", icon: BroadcastsSvg },
    ],
  },
  {
    groupKey: "groupAutomation",
    items: [
      { href: "/jarvis", labelKey: "jarvis", icon: IntelligenceSvg },
      { href: "/agents", labelKey: "aiAgents", icon: AgentsSvg },
      { href: "/automations", labelKey: "automations", icon: AutomationsSvg },
      { href: "/flows", labelKey: "flows", icon: FlowsSvg, beta: true },
    ],
  },
];

interface SidebarProps {
  open?: boolean;
  onClose?: () => void;
}

export function Sidebar({ open = false, onClose }: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole, signOut } = useAuth();
  const totalUnread = useTotalUnread();

  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  useEffect(() => {
    onClose?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const settingsActive = pathname.startsWith("/settings");

  return (
    <>
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/60 backdrop-blur-sm transition-opacity lg:hidden",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
        )}
      />

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex h-full w-68 flex-col border-r border-sidebar-border bg-sidebar/95 backdrop-blur-xl",
          "transition-transform duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "-translate-x-full",
          "lg:static lg:z-0 lg:w-60 lg:translate-x-0 lg:transition-none",
        )}
        aria-label={t("primaryNav")}
      >
        {/* Brand header */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-sidebar-border px-4">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-foreground text-background shadow-xs">
              <MboWazapMark className="h-4.5 w-4.5" />
            </div>
            <span className="text-[15px] font-semibold tracking-tight text-sidebar-foreground">
              {t("title")}
            </span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeMenu")}
            className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground lg:hidden"
          >
            <CloseSvg className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Categorized primary navigation */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.groupKey}>
              <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-muted-foreground/80 uppercase">
                {t(group.groupKey)}
              </p>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const isActive =
                    pathname === item.href ||
                    (item.href !== "/dashboard" &&
                      pathname.startsWith(item.href));

                  const showUnreadBadge =
                    item.href === "/inbox" && totalUnread > 0;
                  const Icon = item.icon;

                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={isActive ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px] font-medium transition-colors lg:py-2",
                          isActive
                            ? "bg-primary-soft text-primary font-semibold"
                            : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
                        )}
                      >
                        <Icon className="h-[17px] w-[17px] shrink-0" />
                        <span className="flex-1 truncate">
                          {t(item.labelKey as string)}
                        </span>
                        {item.beta && (
                          <span
                            aria-label={t("beta")}
                            className="rounded-full border border-border bg-muted px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-muted-foreground uppercase"
                          >
                            {t("beta")}
                          </span>
                        )}
                        {showUnreadBadge && (
                          <span
                            aria-label={t("unreadConversations", {
                              count: totalUnread,
                            })}
                            className={cn(
                              "flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold tabular-nums",
                              isActive
                                ? "bg-primary text-primary-foreground"
                                : "bg-foreground text-background",
                            )}
                          >
                            {totalUnread > 99 ? "99+" : totalUnread}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Pinned Settings + Single Canonical Desktop Account Menu */}
        <div className="shrink-0 space-y-2 border-t border-sidebar-border p-3">
          <Link
            href="/settings"
            aria-current={settingsActive ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium transition-colors",
              settingsActive
                ? "bg-primary-soft text-primary font-semibold"
                : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
            )}
          >
            <SettingsSvg className="h-[17px] w-[17px] shrink-0" />
            <span>{t("settings")}</span>
          </Link>

          {showAccountStrip && account?.name ? (
            <div className="flex items-center gap-2 px-3 pt-1 text-xs text-muted-foreground">
              <UsersRound className="size-3.5 shrink-0" />
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole
                ? (() => {
                    const meta = ROLE_CHIP[accountRole];
                    const Icon = meta.icon;
                    return (
                      <span
                        className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium tracking-wider uppercase ${meta.className}`}
                      >
                        <Icon className="size-3" />
                        {t(meta.labelKey as string)}
                      </span>
                    );
                  })()
                : null}
            </div>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-sidebar-accent focus:bg-sidebar-accent focus:outline-none data-popup-open:bg-sidebar-accent">
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage
                    src={profile.avatar_url}
                    alt={profile.full_name ?? t("defaultAvatar")}
                  />
                ) : null}
                <AvatarFallback className="bg-primary-soft text-xs font-semibold text-primary">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "U"}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-sidebar-foreground">
                  {profile?.full_name ?? t("defaultUser")}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {profile?.email ?? ""}
                </p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="min-w-56 bg-popover text-popover-foreground ring-border"
            >
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=profile"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <UserSvg className="size-4" />
                {t("menuProfile")}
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
      </aside>
    </>
  );
}
