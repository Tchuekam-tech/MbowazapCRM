"use client";

import type { ComponentType } from "react";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import type { Notification } from "@/types";
import {
  AlertCircle,
  CheckCheck,
  Loader2,
  RefreshCw,
  ShieldAlert,
  UserPlus,
} from "lucide-react";
import { BellSvg, IntelligenceSvg, SparkPulseSvg } from "@/components/icons/app-svg";
import { formatDistanceToNow } from "date-fns";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { PageSkeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

let notificationsPageChannelSeq = 0;

const TYPE_ICON: Record<Notification["type"], ComponentType<{ className?: string }>> = {
  conversation_assigned: UserPlus,
  jarvis_alert: SparkPulseSvg,
  jarvis_briefing: IntelligenceSvg,
  jarvis_approval_needed: ShieldAlert,
};

function formatNotificationTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return formatDistanceToNow(date, { addSuffix: true });
}

export default function NotificationsPage() {
  const t = useTranslations("Notifications");
  const router = useRouter();
  const { accountId } = useAuth();
  const [notifications, setNotifications] = useState<Notification[] | null>(null);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [error, setError] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    const { data, error: fetchErr } = await supabase
      .from("notifications")
      .select("*")
      .eq("account_id", accountId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (fetchErr) {
      setError(fetchErr.message);
      return;
    }
    setNotifications((data ?? []) as Notification[]);
    setError(null);
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`notifications-page:${++notificationsPageChannelSeq}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications" },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const row = payload.new as Notification;
            setNotifications((prev) => {
              if (!prev) return [row];
              if (prev.some((n) => n.id === row.id)) return prev;
              return [row, ...prev];
            });
          } else if (payload.eventType === "UPDATE") {
            const row = payload.new as Notification;
            setNotifications((prev) =>
              prev?.map((n) => (n.id === row.id ? { ...n, ...row } : n)) ??
              prev,
            );
          } else if (payload.eventType === "DELETE") {
            const oldRow = payload.old as Partial<Notification>;
            setNotifications(
              (prev) => prev?.filter((n) => n.id !== oldRow.id) ?? prev,
            );
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const markRead = useCallback(
    async (id: string) => {
      setNotifications(
        (prev) =>
          prev?.map((n) =>
            n.id === id && !n.read_at
              ? { ...n, read_at: new Date().toISOString() }
              : n,
          ) ?? prev,
      );
      const supabase = createClient();
      const { error: updateErr } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", id)
        .is("read_at", null);
      if (updateErr) {
        toast.error(t("markReadFailed"));
        load();
      }
    },
    [load, t],
  );

  const handleClick = useCallback(
    (n: Notification) => {
      if (!n.read_at) markRead(n.id);
      if (n.conversation_id) {
        router.push(`/inbox?c=${n.conversation_id}`);
      } else if (n.type === "jarvis_approval_needed") {
        router.push("/jarvis?tab=actions");
      } else if (n.type === "jarvis_alert" || n.type === "jarvis_briefing") {
        router.push("/jarvis");
      }
    },
    [markRead, router],
  );

  const unreadIds = notifications?.filter((n) => !n.read_at).map((n) => n.id) ?? [];

  const markAllRead = useCallback(async () => {
    if (unreadIds.length === 0) return;
    setMarkingAll(true);
    const now = new Date().toISOString();
    setNotifications(
      (prev) => prev?.map((n) => (n.read_at ? n : { ...n, read_at: now })) ?? prev,
    );
    const supabase = createClient();
    const { error: updateErr } = await supabase
      .from("notifications")
      .update({ read_at: now })
      .is("read_at", null);
    setMarkingAll(false);
    if (updateErr) {
      toast.error(t("markAllFailed"));
      load();
    }
  }, [unreadIds.length, load, t]);

  if (error) {
    return (
      <div className="space-y-5">
        <PageHeader title={t("title")} description={t("description")} />
        <Alert variant="destructive" className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" />
            <AlertDescription>{error}</AlertDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="size-3.5" />
            {t("retry")}
          </Button>
        </Alert>
      </div>
    );
  }

  if (notifications === null) {
    return <PageSkeleton cards={3} />;
  }

  const visible =
    filter === "unread"
      ? notifications.filter((n) => !n.read_at)
      : notifications;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg border border-border/80 bg-muted/65 p-0.5">
              {(["all", "unread"] as const).map((tabId) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setFilter(tabId)}
                  className={cn(
                    "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-all",
                    filter === tabId
                      ? "bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tabId}
                  {tabId === "unread" && unreadIds.length > 0 && (
                    <span className="ml-1.5 rounded bg-primary-soft px-1 text-[10px] font-semibold text-primary tabular-nums">
                      {unreadIds.length}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={unreadIds.length === 0 || markingAll}
              onClick={markAllRead}
            >
              {markingAll ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <CheckCheck className="size-3.5" />
              )}
              {t("markAllRead")}
            </Button>
          </div>
        }
      />

      {visible.length === 0 ? (
        <EmptyState
          icon={BellSvg}
          title={t("emptyTitle")}
          description={t("emptyDesc")}
        />
      ) : (
        <ul className="surface-card divide-y divide-border/70 overflow-hidden rounded-xl border border-border/90 bg-card">
          {visible.map((n) => {
            const Icon = TYPE_ICON[n.type] ?? BellSvg;
            const isUnread = !n.read_at;
            return (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => handleClick(n)}
                  className={cn(
                    "relative flex w-full cursor-pointer items-start gap-3.5 px-4 py-3.5 text-left transition-colors sm:px-5",
                    isUnread
                      ? "bg-primary-soft/35 hover:bg-primary-soft/55"
                      : "hover:bg-muted/45",
                  )}
                >
                  {isUnread && (
                    <span
                      aria-hidden
                      className="absolute inset-y-2 left-0 w-[2.5px] rounded-r-full bg-primary"
                    />
                  )}
                  <div
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg border",
                      isUnread
                        ? "border-primary/20 bg-primary-soft text-primary"
                        : "border-border/80 bg-muted/60 text-muted-foreground",
                    )}
                    aria-hidden
                  >
                    <Icon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "truncate text-[13.5px] font-semibold",
                          isUnread ? "text-foreground" : "text-foreground/80",
                        )}
                      >
                        {n.title}
                      </span>
                      {isUnread && (
                        <span
                          aria-label={t("unread")}
                          className="size-1.5 shrink-0 rounded-full bg-primary"
                        />
                      )}
                    </div>
                    {n.body && (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {n.body}
                      </p>
                    )}
                    <p className="mt-1 text-[11px] text-muted-foreground/75 tabular-nums">
                      {formatNotificationTime(n.created_at)}
                    </p>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
