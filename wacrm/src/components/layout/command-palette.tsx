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

  // Global Cmd+K / Ctrl+K listener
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
        keywords: "preferences account whatsapp team api",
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
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[14vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command menu"
    >
      <button
        type="button"
        aria-label="Close command menu"
        onClick={closePalette}
        className="fixed inset-0 bg-background/60 backdrop-blur-sm animate-in fade-in duration-150"
      />

      <div
        onKeyDown={handleKeyDown}
        className="apple-elevated relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-popover/95 backdrop-blur-2xl animate-in fade-in zoom-in-95 duration-150"
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <SearchSvg className="h-4 w-4 shrink-0 text-muted-foreground" />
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
            className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <CloseSvg className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[54vh] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No matching workspaces or actions.
            </p>
          ) : (
            <div className="space-y-3">
              {navGroup.length > 0 && (
                <div>
                  <p className="px-2.5 py-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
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
                            "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors",
                            isActive
                              ? "bg-primary-soft text-primary"
                              : "text-foreground hover:bg-muted/70",
                          )}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="flex-1 font-medium">{item.label}</span>
                          {isActive && <ArrowRightSvg className="h-3.5 w-3.5 opacity-70" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {actionGroup.length > 0 && (
                <div>
                  <p className="px-2.5 py-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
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
                            "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors",
                            isActive
                              ? "bg-primary-soft text-primary"
                              : "text-foreground hover:bg-muted/70",
                          )}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="flex-1 font-medium">{item.label}</span>
                          {isActive && <ArrowRightSvg className="h-3.5 w-3.5 opacity-70" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-muted/30 px-4 py-2 text-[11px] text-muted-foreground">
          <span>Navigate with ↑↓ · Open with ↵</span>
          <span>ESC to close</span>
        </div>
      </div>
    </div>
  );
}
