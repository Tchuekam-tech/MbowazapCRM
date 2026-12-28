"use client";

import { useEffect, useState, type ComponentType } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2, Play } from "lucide-react";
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
  VideoSvg,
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

  const secondaryWorkspaces: Array<{
    href: string;
    label: string;
    icon: ComponentType<SvgIconProps>;
  }> = [
    { href: "/videos", label: tSidebar("videos"), icon: VideoSvg },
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
        className="absolute inset-0 bg-black/45 backdrop-blur-[2px] animate-in fade-in duration-150 dark:bg-black/65"
      />

      <div
        className="surface-elevated relative z-10 max-h-[82dvh] overflow-y-auto rounded-t-2xl border-t border-border bg-card px-5 pt-3 animate-in slide-in-from-bottom-4 duration-200"
        style={{ paddingBottom: "calc(5.25rem + env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto mb-3.5 h-1 w-9 rounded-full bg-border" />

        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
              {t("sheetTitle")}
            </h2>
            <p className="text-xs text-muted-foreground">{t("sheetSubtitle")}</p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={t("closeActions")}
            className="tap-press flex size-8 cursor-pointer items-center justify-center rounded-lg bg-muted text-muted-foreground hover:text-foreground"
          >
            <CloseSvg className="size-4" />
          </button>
        </div>

        {/* 1-Tap Jarvis Autonomous Scan */}
        <button
          type="button"
          onClick={() => void handleRunJarvisScan()}
          disabled={scanning}
          className="tap-press mb-4 flex w-full cursor-pointer items-center justify-between rounded-xl border border-primary/25 bg-primary-soft px-3.5 py-3 text-left transition-colors hover:bg-primary-soft-2"
        >
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              {scanning ? (
                <Loader2 className="size-4.5 animate-spin" />
              ) : (
                <IntelligenceSvg className="size-4.5" />
              )}
            </div>
            <div>
              <p className="text-[13.5px] font-semibold text-foreground">{t("sheetRunScan")}</p>
              <p className="text-[11px] text-muted-foreground">{t("sheetRunScanSub")}</p>
            </div>
          </div>
          <span className="flex size-7 items-center justify-center rounded-lg border border-border/70 bg-card text-primary">
            <Play className="size-3.5" />
          </span>
        </button>

        {/* Create & Run */}
        <p className="mb-2 text-[10.5px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
          Create & Run
        </p>
        <div className="grid grid-cols-2 gap-2">
          {createActions.map((tile) => {
            const Icon = tile.icon;
            return (
              <Link
                key={tile.href}
                href={tile.href}
                onClick={close}
                className="tap-press flex items-center gap-2.5 rounded-xl border border-border/90 bg-card p-3 text-foreground transition-colors hover:bg-muted/50"
              >
                <div className="flex size-8.5 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold">{tile.label}</p>
                  <p className="truncate text-[10.5px] text-muted-foreground">
                    {tile.sub}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>

        {/* Secondary Workspaces */}
        <p className="mt-4 mb-2 text-[10.5px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
          More Workspaces
        </p>
        <div className="flex flex-wrap gap-1.5">
          {secondaryWorkspaces.map((ws) => {
            const Icon = ws.icon;
            return (
              <Link
                key={ws.href}
                href={ws.href}
                onClick={close}
                className="tap-press inline-flex items-center gap-1.5 rounded-lg border border-border/90 bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
              >
                <Icon className="size-3.5 text-muted-foreground" />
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
            className="tap-press inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-muted px-3 py-1.5 text-xs font-medium text-foreground"
          >
            <MenuSvg className="size-3.5" />
            {t("sheetAllMenu")}
          </button>
        </div>
      </div>
    </div>
  );
}
