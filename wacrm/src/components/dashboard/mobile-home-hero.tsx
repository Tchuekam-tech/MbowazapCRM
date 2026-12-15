"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import {
  ArrowRightSvg,
  CloseSvg,
  IntelligenceSvg,
  SparkPulseSvg,
} from "@/components/icons/app-svg";
import type { JarvisOverviewPayload } from "@/types";

interface ExecutiveCommandBarProps {
  jarvis: JarvisOverviewPayload | null;
}

const QUICK_AI_CHIPS = [
  {
    label: "24h Briefing",
    prompt: "Give me a crisp 24h executive briefing across inbox, leads, pipeline & social",
  },
  {
    label: "Hot Leads",
    prompt: "Which hot leads haven't we replied to yet? Queue follow-ups",
  },
  {
    label: "Stalled Deals",
    prompt: "Audit our stalled deals and suggest immediate next moves",
  },
  {
    label: "Buffer ROI",
    prompt: "How is our Buffer social presence driving WhatsApp leads?",
  },
];

export function ExecutiveCommandBar({ jarvis }: ExecutiveCommandBarProps) {
  const t = useTranslations("Dashboard.mobileHero");
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);

  const agentName = jarvis?.config?.agent_name || "Jarvis";

  const askJarvis = async (promptOverride?: string) => {
    const text = (promptOverride ?? query).trim();
    if (!text || asking) return;
    setAsking(true);
    setQuery("");
    try {
      const res = await fetch("/api/jarvis/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || "Jarvis could not answer right now");
        if (!promptOverride) setQuery(text);
        return;
      }
      setAnswer(String(json.assistantMessage?.content ?? ""));
      if (Array.isArray(json.proposedActions) && json.proposedActions.length > 0) {
        toast.success(
          `Jarvis queued ${json.proposedActions.length} action(s) for approval`,
        );
      }
    } catch {
      toast.error("Network error talking to Jarvis");
      if (!promptOverride) setQuery(text);
    } finally {
      setAsking(false);
    }
  };

  return (
    <section className="apple-card rounded-2xl border border-border/80 bg-card p-4 sm:p-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void askJarvis();
        }}
        className="flex items-center gap-2.5 rounded-xl border border-border bg-background/70 p-1.5 pl-3.5 transition-colors focus-within:border-primary/50"
      >
        <SparkPulseSvg className="h-4 w-4 shrink-0 text-primary" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("askPlaceholder", { name: agentName })}
          disabled={asking}
          className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        <button
          type="submit"
          disabled={asking || !query.trim()}
          aria-label={t("askSubmit")}
          className="tap-press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs transition-opacity disabled:opacity-40"
        >
          {asking ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ArrowRightSvg className="h-4 w-4" />
          )}
        </button>
      </form>

      <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-0.5">
        {QUICK_AI_CHIPS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={asking}
            onClick={() => void askJarvis(chip.prompt)}
            className="tap-press shrink-0 rounded-full border border-border bg-secondary/70 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {answer && (
        <div className="mt-3.5 rounded-xl border border-border bg-muted/40 p-3.5 text-xs leading-relaxed text-foreground">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
              <IntelligenceSvg className="h-3.5 w-3.5" />
              {agentName}
            </span>
            <div className="flex items-center gap-2.5">
              <Link
                href="/jarvis"
                className="text-[11px] font-semibold text-primary hover:underline"
              >
                Open Console
              </Link>
              <button
                type="button"
                onClick={() => setAnswer(null)}
                aria-label="Dismiss reply"
                className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
              >
                <CloseSvg className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <p className="whitespace-pre-wrap text-foreground/90">{answer}</p>
        </div>
      )}
    </section>
  );
}

export const MobileHomeHero = ExecutiveCommandBar;
