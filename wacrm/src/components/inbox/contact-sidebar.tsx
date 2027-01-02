"use client";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import type { Contact, Deal, ContactNote, Tag, ContactLeadScore } from "@/types";
import {
  Phone,
  Mail,
  Copy,
  Check,
  Tag as TagIcon,
  DollarSign,
  StickyNote,
  Plus,
  Flame,
  Zap,
  Snowflake,
  Loader2,
} from "lucide-react";
import { SparkPulseSvg } from "@/components/icons/app-svg";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import { formatCurrency } from "@/lib/currency";

interface ContactSidebarProps {
  contact: Contact | null;
}

export function ContactSidebar({ contact }: ContactSidebarProps) {
  const tSidebar = useTranslations("Inbox.sidebar");
  const tThread = useTranslations("Inbox.messageThread");

  const { accountId, defaultCurrency } = useAuth();
  const [copied, setCopied] = useState(false);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [tags, setTags] = useState<(Tag & { contact_tag_id: string })[]>([]);
  const [newNote, setNewNote] = useState("");
  const [addingNote, setAddingNote] = useState(false);
  const [leadScore, setLeadScore] = useState<ContactLeadScore | null>(null);
  const [analyzingLead, setAnalyzingLead] = useState(false);

  // Load on contact change with cancellation guard so fast switching cannot
  // let an older contact's async response clobber the newly selected contact.
  useEffect(() => {
    if (!contact) return;
    let cancelled = false;
    const supabase = createClient();
    const targetId = contact.id;

    (async () => {
      const [dealsRes, notesRes, tagsRes, leadRes] = await Promise.all([
        supabase
          .from("deals")
          .select("*, stage:pipeline_stages(*)")
          .eq("contact_id", targetId)
          .order("created_at", { ascending: false }),
        supabase
          .from("contact_notes")
          .select("*")
          .eq("contact_id", targetId)
          .order("created_at", { ascending: false }),
        supabase
          .from("contact_tags")
          .select("id, tag_id, tags(*)")
          .eq("contact_id", targetId),
        fetch(`/api/marketing/leads?contactId=${encodeURIComponent(targetId)}`)
          .then((r) => (r.ok ? r.json() : { lead: null }))
          .catch(() => ({ lead: null })),
      ]);

      if (cancelled) return;
      setDeals(dealsRes.data ?? []);
      setNotes(notesRes.data ?? []);
      setLeadScore((leadRes?.lead as ContactLeadScore | null) ?? null);
      if (tagsRes.data) {
        const mapped = tagsRes.data
          .filter((ct: Record<string, unknown>) => ct.tags)
          .map((ct: Record<string, unknown>) => ({
            ...(ct.tags as Tag),
            contact_tag_id: ct.id as string,
          }));
        setTags(mapped);
      } else {
        setTags([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [contact]);

  const handleCopyPhone = useCallback(async () => {
    const handle = contact ? contactHandle(contact) : '';
    if (!handle) return;
    try {
      await navigator.clipboard.writeText(handle);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  }, [contact]);

  const handleAddNote = useCallback(async () => {
    if (!contact || !newNote.trim()) return;
    if (!accountId) return;
    setAddingNote(true);

    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;

      const { data, error } = await supabase
        .from("contact_notes")
        .insert({
          contact_id: contact.id,
          account_id: accountId,
          user_id: user?.id,
          note_text: newNote.trim(),
        })
        .select()
        .single();

      if (error || !data) {
        toast.error(error?.message || "Failed to add note");
      } else {
        setNotes((prev) => [data, ...prev]);
        setNewNote("");
      }
    } finally {
      setAddingNote(false);
    }
  }, [contact, newNote, accountId]);

  const handleAnalyzeLead = useCallback(async () => {
    if (!contact || analyzingLead) return;
    setAnalyzingLead(true);
    try {
      const res = await fetch("/api/marketing/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "analyze", contact_id: contact.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.lead) {
        setLeadScore(data.lead as ContactLeadScore);
      } else {
        toast.error(data.error || "Could not analyze lead");
      }
    } catch {
      toast.error("Network error analyzing lead");
    } finally {
      setAnalyzingLead(false);
    }
  }, [contact, analyzingLead]);

  if (!contact) {
    return (
      <div className="flex h-full w-full items-center justify-center border-l border-border/80 bg-card lg:w-[292px]">
        <p className="text-[13px] text-muted-foreground">{tThread("selectConversation")}</p>
      </div>
    );
  }

  const displayName = contact.name || contactHandle(contact);
  const initials = displayName.charAt(0).toUpperCase();

  return (
    <div className="flex h-full w-full flex-col bg-card lg:w-[292px] lg:border-l lg:border-border/80">
      <ScrollArea className="flex-1">
        <div className="p-4">
          {/* Contact Info */}
          <div className="flex flex-col items-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted text-lg font-semibold text-foreground">
              {contact.avatar_url ? (
                <img
                  src={contact.avatar_url}
                  alt={displayName}
                  className="h-16 w-16 rounded-full object-cover"
                />
              ) : (
                initials
              )}
            </div>
            <h3 className="mt-3 text-sm font-semibold text-foreground">
              {displayName}
            </h3>
            {contact.company && (
              <p className="text-xs text-muted-foreground">{contact.company}</p>
            )}
          </div>

          {/* Phone */}
          <div className="mt-4 space-y-2">
            <button
              onClick={handleCopyPhone}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted"
            >
              <Phone className="h-4 w-4 text-muted-foreground" />
              <span className="flex-1 text-left">
                {contactHandle(contact)}
              </span>
              {copied ? (
                <Check className="h-3 w-3 text-primary" />
              ) : (
                <Copy className="h-3 w-3 text-muted-foreground" />
              )}
            </button>

            {contact.email && (
              <div className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span className="truncate">{contact.email}</span>
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {/* Lead Intelligence Card */}
          <div>
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <Flame className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                Lead Score
              </div>
              <button
                type="button"
                onClick={handleAnalyzeLead}
                disabled={analyzingLead}
                className="inline-flex items-center gap-1 text-[10px] font-medium text-primary hover:underline disabled:opacity-50"
              >
                {analyzingLead ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <SparkPulseSvg className="h-3 w-3" />
                )}
                AI Analyze
              </button>
            </div>
            {leadScore ? (
              <div className="mt-2 space-y-2 rounded-lg bg-muted/60 p-2.5">
                <div className="flex items-center justify-between">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                      leadScore.tier === "hot"
                        ? "bg-rose-500/12 text-rose-700 dark:text-rose-400"
                        : leadScore.tier === "warm"
                          ? "bg-amber-500/12 text-amber-700 dark:text-amber-400"
                          : "bg-sky-500/12 text-sky-700 dark:text-sky-400"
                    )}
                  >
                    {leadScore.tier === "hot" ? (
                      <Flame className="h-3 w-3" />
                    ) : leadScore.tier === "warm" ? (
                      <Zap className="h-3 w-3" />
                    ) : (
                      <Snowflake className="h-3 w-3" />
                    )}
                    {leadScore.tier} · {leadScore.score}/100
                  </span>
                  {leadScore.intent_label && (
                    <span className="truncate text-[10px] text-muted-foreground">
                      {leadScore.intent_label}
                    </span>
                  )}
                </div>
                {leadScore.ai_summary && (
                  <p className="text-[11px] leading-relaxed text-foreground">
                    {leadScore.ai_summary}
                  </p>
                )}
                {leadScore.next_best_action && (
                  <p className="text-[10px] leading-relaxed text-muted-foreground">
                    <span className="font-medium text-primary">Next: </span>
                    {leadScore.next_best_action}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-2 px-1 text-xs text-muted-foreground">
                Click AI Analyze to score buying intent.
              </p>
            )}
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {/* Tags */}
          <div>
            <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <TagIcon className="h-3 w-3" />
              {tSidebar("tags")}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {tags.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">{tSidebar("noTags")}</p>
              ) : (
                tags.map((tag) => (
                  <span
                    key={tag.contact_tag_id}
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: `${tag.color}20`,
                      color: tag.color,
                    }}
                  >
                    {tag.name}
                  </span>
                ))
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {/* Active Deals */}
          <div>
            <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <DollarSign className="h-3 w-3" />
              {tSidebar("deals")}
            </div>
            <div className="mt-2 space-y-2">
              {deals.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">{tSidebar("noDeals")}</p>
              ) : (
                deals.map((deal) => (
                  <div
                    key={deal.id}
                    className="rounded-lg bg-muted px-3 py-2"
                  >
                    <p className="text-sm font-medium text-foreground">
                      {deal.title}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        {formatCurrency(deal.value, deal.currency ?? defaultCurrency)}
                      </span>
                      {deal.stage && (
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: `${deal.stage.color}20`,
                            color: deal.stage.color,
                          }}
                        >
                          {deal.stage.name}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {/* Notes */}
          <div>
            <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <StickyNote className="h-3 w-3" />
              {tSidebar("notes")}
            </div>
            <div className="mt-2">
              <div className="flex gap-2">
                <Textarea
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder={tSidebar("addNotePlaceholder")}
                  rows={2}
                  className="min-h-14 flex-1 resize-none text-xs"
                />
                <Button
                  size="icon-sm"
                  className="h-auto self-stretch px-2.5"
                  onClick={handleAddNote}
                  disabled={!newNote.trim() || addingNote}
                >
                  <Plus className="size-3.5" />
                </Button>
              </div>

              <div className="mt-2.5 space-y-2">
                {notes.map((note) => (
                  <div
                    key={note.id}
                    className="rounded-lg border border-border/80 bg-muted/35 px-3 py-2"
                  >
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/90">
                      {note.note_text}
                    </p>
                    <p className="mt-1 text-[10.5px] text-muted-foreground tabular-nums">
                      {format(new Date(note.created_at), "MMM d, yyyy HH:mm")}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
