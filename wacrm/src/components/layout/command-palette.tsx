"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useTheme } from "@/hooks/use-theme";
import {
  AgentsSvg,
  ArrowRightSvg,
  AutomationsSvg,
  BellSvg,
  BroadcastsSvg,
  CloseSvg,
  ContactsSvg,
  FlowsSvg,
  InboxSvg,
  IntelligenceSvg,
  MarketingSvg,
  MoonSvg,
  OverviewSvg,
  PipelinesSvg,
  PlusSvg,
  SearchSvg,
  SettingsSvg,
  SunSvg,
  VideoSvg,
  type SvgIconProps,
} from "@/components/icons/app-svg";

interface CommandItem {
  id: string;
  label: string;
  category: "navigate" | "action";
  keywords: string;
  icon: ComponentType<SvgIconProps>;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const { mode, toggleMode } = useTheme();
  const tSidebar = useTranslations("Sidebar");
  const tHeader = useTranslations("Header");
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const closePalette = useCallback(() => {
    setQuery("");
    setActiveIndex(0);
    onOpenChange(false);
  }, [onOpenChange]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) {
          closePalette();
        } else {
          onOpenChange(true);
        }
      } else if (e.key === "Escape" && open) {
        e.preventDefault();
        closePalette();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange, closePalette]);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const items: CommandItem[] = useMemo(() => {
    const go = (href: string) => () => {
      closePalette();
      router.push(href);
    };

    return [
      {
        id: "nav-dashboard",
        label: tSidebar("dashboard"),
        category: "navigate",
        keywords: "overview home analytics kpis",
        icon: OverviewSvg,
        run: go("/dashboard"),
      },
      {
        id: "nav-inbox",
        label: tSidebar("inbox"),
        category: "navigate",
        keywords: "messages whatsapp chat conversations",
        icon: InboxSvg,
        run: go("/inbox"),
      },
      {
        id: "nav-contacts",
        label: tSidebar("contacts"),
        category: "navigate",
        keywords: "leads customers directory",
        icon: ContactsSvg,
        run: go("/contacts"),
      },
      {
        id: "nav-pipelines",
        label: tSidebar("pipelines"),
        category: "navigate",
        keywords: "deals stages sales kanban",
        icon: PipelinesSvg,
        run: go("/pipelines"),
      },
      {
        id: "nav-marketing",
        label: tSidebar("marketing"),
        category: "navigate",
        keywords: "growth links qr buffer omnichannel roi",
        icon: MarketingSvg,
        run: go("/marketing"),
      },
      {
        id: "nav-videos",
        label: tSidebar("videos"),
        category: "navigate",
        keywords: "video studio reels shorts tiktok youtube buffer schedule analytics",
        icon: VideoSvg,
        run: go("/videos"),
      },
      {
        id: "nav-broadcasts",
        label: tSidebar("broadcasts"),
        category: "navigate",
        keywords: "campaigns bulk messages",
        icon: BroadcastsSvg,
        run: go("/broadcasts"),
      },
      {
        id: "nav-jarvis",
        label: tSidebar("jarvis"),
        category: "navigate",
        keywords: "ai assistant brain knowledge autonomy",
        icon: IntelligenceSvg,
        run: go("/jarvis"),
      },
      {
        id: "nav-agents",
        label: tSidebar("aiAgents"),
        category: "navigate",
        keywords: "ai playground usage setup",
        icon: AgentsSvg,
        run: go("/agents"),
      },
      {
        id: "nav-automations",
        label: tSidebar("automations"),
        category: "navigate",
        keywords: "rules triggers workflows",
        icon: AutomationsSvg,
        run: go("/automations"),
      },
      {
        id: "nav-flows",
        label: tSidebar("flows"),
        category: "navigate",
        keywords: "visual canvas builder bot",
        icon: FlowsSvg,
        run: go("/flows"),
      },
      {
        id: "nav-notifications",
        label: tSidebar("notifications"),
        category: "navigate",
        keywords: "alerts activity inbox",
        icon: BellSvg,
        run: go("/notifications"),
      },
      {
        id: "nav-settings",
        label: tSidebar("settings"),
        category: "navigate",
        keywords: "preferences account whatsapp team api webhooks",
        icon: SettingsSvg,
        run: go("/settings"),
      },
      {
        id: "act-broadcast",
        label: "New Broadcast",
        category: "action",
        keywords: "create send campaign",
        icon: PlusSvg,
        run: go("/broadcasts/new"),
      },
      {
        id: "act-schedule-video",
        label: "Schedule Video",
        category: "action",
        keywords: "upload post video tiktok reels youtube buffer",
        icon: VideoSvg,
        run: go("/videos?tab=compose"),
      },
      {
        id: "act-automation",
        label: "New Automation",
        category: "action",
        keywords: "create trigger rule",
        icon: PlusSvg,
        run: go("/automations/new"),
      },
      {
        id: "act-knowledge",
        label: "Jarvis Knowledge Hub",
        category: "action",
        keywords: "company dna bio websites docs",
        icon: IntelligenceSvg,
        run: go("/jarvis?tab=knowledge"),
      },
      {
        id: "act-appearance",
        label: mode === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode",
        category: "action",
        keywords: "theme appearance color light dark",
        icon: mode === "dark" ? SunSvg : MoonSvg,
        run: () => {
          toggleMode();
          closePalette();
        },
      },
    ];
  }, [mode, closePalette, router, tSidebar, toggleMode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    );
  }, [items, query]);

  const clampedIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));

  if (!open) return null;

  const navGroup = filtered.filter((i) => i.category === "navigate");
  const actionGroup = filtered.filter((i) => i.category === "action");

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) =>
        filtered.length ? (i - 1 + filtered.length) % filtered.length : 0,
      );
    } else if (e.key === "Enter" && filtered[clampedIndex]) {
      e.preventDefault();
      filtered[clampedIndex].run();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[13vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command menu"
    >
      <button
        type="button"
        aria-label="Close command menu"
        onClick={closePalette}
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px] animate-in fade-in duration-150 dark:bg-black/65"
      />

      <div
        onKeyDown={handleKeyDown}
        className="surface-elevated relative z-10 w-full max-w-xl overflow-hidden rounded-xl border border-border bg-popover animate-in fade-in zoom-in-[0.98] duration-150"
      >
        <div className="flex items-center gap-3 border-b border-border/80 px-4 py-3">
          <SearchSvg className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={tHeader("searchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <button
            type="button"
            onClick={closePalette}
            aria-label="Close"
            className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <CloseSvg className="size-4" />
          </button>
        </div>

        <div className="max-h-[54vh] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-muted-foreground">
              No matching workspaces or actions.
            </p>
          ) : (
            <div className="space-y-2.5">
              {navGroup.length > 0 && (
                <div>
                  <p className="px-2.5 py-1 text-[10.5px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
                    Workspaces
                  </p>
                  <div className="space-y-0.5">
                    {navGroup.map((item) => {
                      const idx = filtered.indexOf(item);
                      const isActive = idx === clampedIndex;
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={item.run}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px] transition-colors",
                            isActive
                              ? "bg-accent text-foreground"
                              : "text-foreground/85 hover:bg-muted/60",
                          )}
                        >
                          <Icon
                            className={cn(
                              "size-4 shrink-0",
                              isActive ? "text-primary" : "text-muted-foreground",
                            )}
                          />
                          <span className="flex-1 font-medium">{item.label}</span>
                          {isActive && (
                            <ArrowRightSvg className="size-3.5 text-muted-foreground" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {actionGroup.length > 0 && (
                <div>
                  <p className="px-2.5 py-1 text-[10.5px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
                    Quick Actions
                  </p>
                  <div className="space-y-0.5">
                    {actionGroup.map((item) => {
                      const idx = filtered.indexOf(item);
                      const isActive = idx === clampedIndex;
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={item.run}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px] transition-colors",
                            isActive
                              ? "bg-accent text-foreground"
                              : "text-foreground/85 hover:bg-muted/60",
                          )}
                        >
                          <Icon
                            className={cn(
                              "size-4 shrink-0",
                              isActive ? "text-primary" : "text-muted-foreground",
                            )}
                          />
                          <span className="flex-1 font-medium">{item.label}</span>
                          {isActive && (
                            <ArrowRightSvg className="size-3.5 text-muted-foreground" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border/80 bg-muted/30 px-4 py-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-card px-1 py-px font-mono text-[10px]">↑↓</kbd>
              Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-card px-1 py-px font-mono text-[10px]">↵</kbd>
              Open
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border bg-card px-1 py-px font-mono text-[10px]">ESC</kbd>
            Close
          </span>
        </div>
      </div>
    </div>
  );
}
