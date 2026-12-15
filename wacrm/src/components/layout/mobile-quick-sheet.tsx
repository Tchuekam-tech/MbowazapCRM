"use client";

import { useEffect, useState, type ComponentType } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMobileChrome } from "./mobile-chrome-context";
import {
  AgentsSvg,
  AutomationsSvg,
  BroadcastsSvg,
  CloseSvg,
  ContactsSvg,
  FlowsSvg,
  IntelligenceSvg,
  MenuSvg,
  PipelinesSvg,
  SettingsSvg,
  type SvgIconProps,
} from "@/components/icons/app-svg";

interface MobileQuickSheetProps {
  onOpenSidebar: () => void;
}

interface SheetLink {
  href: string;
  label: string;
  sub: string;
  icon: ComponentType<SvgIconProps>;
}

export function MobileQuickSheet({ onOpenSidebar }: MobileQuickSheetProps) {
  const { quickSheetOpen, setQuickSheetOpen, hideMobileDock } = useMobileChrome();
  const router = useRouter();
  const t = useTranslations("MobileDock");
  const tSidebar = useTranslations("Sidebar");
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    if (hideMobileDock && quickSheetOpen) {
      setQuickSheetOpen(false);
    }
  }, [hideMobileDock, quickSheetOpen, setQuickSheetOpen]);

  useEffect(() => {
    if (!quickSheetOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setQuickSheetOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [quickSheetOpen, setQuickSheetOpen]);

  if (!quickSheetOpen) return null;

  const close = () => setQuickSheetOpen(false);

  const handleRunJarvisScan = async () => {
    setScanning(true);
    try {
      const res = await fetch("/api/jarvis/run", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not start Jarvis scan");
        return;
      }
      toast.success(
        `Jarvis scan complete — Ecosystem Health ${data.run?.health_score ?? "—"}/100`,
      );
      close();
      router.push("/jarvis?tab=actions");
    } catch {
      toast.error("Network error running Jarvis scan");
    } finally {
      setScanning(false);
    }
  };

  // Group 1: Immediate Creation Actions (no overlap with bottom dock tabs)
  const createActions: SheetLink[] = [
    {
      href: "/contacts",
      label: t("sheetContact"),
      sub: t("sheetContactSub"),
      icon: ContactsSvg,
    },
    {
      href: "/pipelines",
      label: t("sheetDeal"),
      sub: t("sheetDealSub"),
      icon: PipelinesSvg,
    },
    {
      href: "/broadcasts/new",
      label: t("sheetBroadcast"),
      sub: t("sheetBroadcastSub"),
      icon: BroadcastsSvg,
    },
    {
      href: "/automations/new",
      label: "New Automation",
      sub: "Trigger workflow",
      icon: AutomationsSvg,
    },
  ];

  // Group 2: Secondary Workspaces (strictly destinations NOT in the 4-tab bottom dock)
  const secondaryWorkspaces: Array<{
    href: string;
    label: string;
    icon: ComponentType<SvgIconProps>;
  }> = [
    { href: "/agents", label: tSidebar("aiAgents"), icon: AgentsSvg },
    { href: "/flows", label: tSidebar("flows"), icon: FlowsSvg },
    { href: "/broadcasts", label: tSidebar("broadcasts"), icon: BroadcastsSvg },
    { href: "/settings", label: t("sheetSettings"), icon: SettingsSvg },
  ];

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end lg:hidden">
      <button
        type="button"
        aria-label={t("closeActions")}
        onClick={close}
        className="absolute inset-0 bg-background/60 backdrop-blur-sm animate-in fade-in duration-150"
      />

      <div
        className="apple-elevated relative z-10 mx-3 max-h-[82dvh] overflow-y-auto rounded-[28px] border border-border bg-card p-5 animate-in slide-in-from-bottom-6 duration-200"
        style={{ marginBottom: "calc(5.2rem + env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted-foreground/25" />

        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {t("sheetTitle")}
            </h2>
            <p className="text-xs text-muted-foreground">{t("sheetSubtitle")}</p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={t("closeActions")}
            className="tap-press flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground hover:text-foreground"
          >
            <CloseSvg className="h-4 w-4" />
          </button>
        </div>

        {/* 1-Tap Jarvis Autonomous Scan */}
        <button
          type="button"
          onClick={() => void handleRunJarvisScan()}
          disabled={scanning}
          className="tap-press mb-4 flex w-full items-center justify-between rounded-2xl border border-primary/25 bg-primary-soft px-4 py-3.5 text-left transition-colors hover:bg-primary-soft-2"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              {scanning ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <IntelligenceSvg className="h-5 w-5" />
              )}
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">{t("sheetRunScan")}</p>
              <p className="text-[11px] text-muted-foreground">{t("sheetRunScanSub")}</p>
            </div>
          </div>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-card text-primary shadow-xs">
            <Play className="h-3.5 w-3.5" />
          </span>
        </button>

        {/* Create & Run */}
        <p className="mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          Create & Run
        </p>
        <div className="grid grid-cols-2 gap-2.5">
          {createActions.map((tile) => {
            const Icon = tile.icon;
            return (
              <Link
                key={tile.href}
                href={tile.href}
                onClick={close}
                className="tap-press flex items-center gap-2.5 rounded-2xl border border-border bg-muted/35 p-3 text-foreground transition-colors hover:bg-muted/60"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-card text-primary shadow-xs">
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold">{tile.label}</p>
                  <p className="truncate text-[10px] text-muted-foreground">
                    {tile.sub}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>

        {/* Secondary Workspaces */}
        <p className="mt-4 mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          More Workspaces
        </p>
        <div className="flex flex-wrap gap-2">
          {secondaryWorkspaces.map((ws) => {
            const Icon = ws.icon;
            return (
              <Link
                key={ws.href}
                href={ws.href}
                onClick={close}
                className="tap-press inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-xs hover:bg-muted"
              >
                <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                {ws.label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => {
              close();
              onOpenSidebar();
            }}
            className={cn(
              "tap-press inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 text-xs font-semibold text-foreground",
            )}
          >
            <MenuSvg className="h-3.5 w-3.5" />
            {t("sheetAllMenu")}
          </button>
        </div>
      </div>
    </div>
  );
}
