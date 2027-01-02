"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { CommandPalette } from "@/components/layout/command-palette";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import {
  MobileChromeProvider,
  useMobileChrome,
} from "@/components/layout/mobile-chrome-context";
import { MobileBottomDock } from "@/components/layout/mobile-bottom-dock";
import { MobileQuickSheet } from "@/components/layout/mobile-quick-sheet";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";
import { MboWazapMark } from "@/components/icons/app-svg";
import { cn } from "@/lib/utils";

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations("DashboardShell");
  const { hideMobileDock } = useMobileChrome();
  const isInboxRoute = pathname.startsWith("/inbox");
  // The flow editor (/flows/<id>, not its /runs page) sizes itself to the
  // space it is given. In the padded, auto-height wrapper it collapses to 0.
  const isFlowEditorRoute = /^\/flows\/[^/]+\/?$/.test(pathname);
  const fillsViewport = isInboxRoute || isFlowEditorRoute;

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3.5">
          <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-card text-foreground shadow-xs">
            <MboWazapMark className="size-5" />
          </div>
          <div className="h-1 w-24 overflow-hidden rounded-full bg-muted">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-primary" />
          </div>
          <p className="text-xs font-medium text-muted-foreground">{t("loading")}</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-background">
      <PresenceHeartbeat />
      <BrowserNotificationsListener />
      <Sidebar open={sidebarOpen} onClose={closeSidebar} />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header
          onOpenSidebar={() => setSidebarOpen(true)}
          onOpenCommand={() => setCommandOpen(true)}
        />
        <main
          className={cn(
            "flex-1",
            fillsViewport
              ? "flex min-h-0 flex-col overflow-hidden p-0"
              : "overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-7",
            !isInboxRoute && !hideMobileDock && "pb-mobile-dock",
          )}
        >
          {isInboxRoute ? (
            <>
              <AccountAccessAlert />
              {children}
            </>
          ) : isFlowEditorRoute ? (
            <>
              <AccountAccessAlert />
              <div className="min-h-0 flex-1">{children}</div>
            </>
          ) : (
            <div className="mx-auto w-full max-w-[1380px]">
              <AccountAccessAlert />
              {children}
            </div>
          )}
        </main>
      </div>
      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
      <MobileBottomDock />
      <MobileQuickSheet onOpenSidebar={() => setSidebarOpen(true)} />
    </div>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <MobileChromeProvider>
        <DashboardShellInner>{children}</DashboardShellInner>
      </MobileChromeProvider>
    </AuthProvider>
  );
}
