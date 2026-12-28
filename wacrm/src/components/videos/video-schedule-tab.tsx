'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import {
  CalendarClock,
  Clock,
  Film,
  Link2,
  Loader2,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { BufferPostRow } from '@/types/marketing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/ui/empty-state';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { formatPostFormatLabel, getVideoServiceMeta } from './video-platform-meta';

interface VideoScheduleTabProps {
  scheduledQueue: BufferPostRow[];
  canEdit: boolean;
  onUpdated: () => void;
  onJumpToCompose: () => void;
}

function isoToLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function VideoScheduleTab({
  scheduledQueue,
  canEdit,
  onUpdated,
  onJumpToCompose,
}: VideoScheduleTabProps) {
  const [editing, setEditing] = useState<BufferPostRow | null>(null);
  const [editText, setEditText] = useState('');
  const [editDueLocal, setEditDueLocal] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [deleting, setDeleting] = useState<BufferPostRow | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  function openEdit(post: BufferPostRow) {
    setEditing(post);
    setEditText(post.text_content);
    setEditDueLocal(isoToLocalInput(post.due_at));
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;

    let dueAtIso: string | undefined;
    if (editDueLocal.trim()) {
      const parsed = new Date(editDueLocal);
      if (Number.isNaN(parsed.getTime())) {
        toast.error('Enter a valid reschedule date & time.');
        return;
      }
      dueAtIso = parsed.toISOString();
    }

    setSavingEdit(true);
    try {
      const res = await fetch(
        `/api/videos/posts/${encodeURIComponent(editing.buffer_post_id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: editText.trim(),
            due_at: dueAtIso,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update scheduled video');
      toast.success('Scheduled video updated in Buffer.');
      setEditing(null);
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleting) return;
    setDeletingBusy(true);
    try {
      const res = await fetch(
        `/api/videos/posts/${encodeURIComponent(deleting.buffer_post_id)}`,
        { method: 'DELETE' },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not cancel scheduled video');
      toast.success('Scheduled video removed from Buffer.');
      setDeleting(null);
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingBusy(false);
    }
  }

  if (scheduledQueue.length === 0) {
    return (
      <div className="surface-card rounded-xl border border-border/90 bg-card p-6">
        <EmptyState
          icon={CalendarClock}
          title="No videos scheduled in Buffer"
          description="Schedule videos ahead of time across TikTok, Instagram Reels, YouTube Shorts, Facebook Reels, and LinkedIn."
          action={
            canEdit ? (
              <Button size="sm" onClick={onJumpToCompose}>
                Schedule a Video
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  // Group scheduled videos chronologically by local day label
  const grouped = new Map<string, BufferPostRow[]>();
  for (const post of scheduledQueue) {
    const label = post.due_at
      ? new Date(post.due_at).toLocaleDateString(undefined, {
          weekday: 'long',
          month: 'short',
          day: 'numeric',
        })
      : 'Queued (Next Buffer Slot)';
    const list = grouped.get(label) ?? [];
    list.push(post);
    grouped.set(label, list);
  }

  return (
    <div className="space-y-4">
      {[...grouped.entries()].map(([dayLabel, posts]) => (
        <section
          key={dayLabel}
          className="surface-card overflow-hidden rounded-xl border border-border/90 bg-card"
        >
          <header className="flex items-center justify-between border-b border-border/80 bg-muted/35 px-5 py-2.5">
            <h3 className="text-xs font-semibold tracking-wide text-foreground">
              {dayLabel}
            </h3>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {posts.length} video{posts.length === 1 ? '' : 's'}
            </span>
          </header>

          <div className="divide-y divide-border/70">
            {posts.map((post) => {
              const meta = getVideoServiceMeta(post.service);
              const fmt = formatPostFormatLabel(post.post_format);
              return (
                <div
                  key={post.buffer_post_id}
                  className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-muted/45 text-muted-foreground">
                      <Film className="size-4.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-md border px-1.5 py-px text-[10.5px] font-medium',
                            meta.badge,
                          )}
                        >
                          {meta.label}
                        </span>
                        {fmt && (
                          <span className="rounded-md border border-border/80 bg-muted/70 px-1.5 py-px text-[10.5px] font-medium text-muted-foreground">
                            {fmt}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground tabular-nums">
                          <Clock className="size-3 text-primary" />
                          {post.due_at
                            ? new Date(post.due_at).toLocaleTimeString(undefined, {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Auto queue'}
                        </span>
                        {post.linked_growth_slug && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary-soft px-1.5 py-px text-[10.5px] font-medium text-primary">
                            <Link2 className="size-2.5" />
                            /go/{post.linked_growth_slug}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[13px] text-foreground">
                        {post.video_title ? (
                          <>
                            <span className="font-semibold">{post.video_title}</span>
                            {post.text_content ? ` — ${post.text_content}` : ''}
                          </>
                        ) : (
                          post.text_content || 'Scheduled video post'
                        )}
                      </p>
                    </div>
                  </div>

                  {canEdit && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openEdit(post)}
                      >
                        <Pencil className="size-3.5" />
                        Reschedule
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        onClick={() => setDeleting(post)}
                        className="text-muted-foreground hover:text-destructive"
                        aria-label="Cancel scheduled video"
                        title="Cancel scheduled video"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {/* Reschedule / Edit Caption Dialog */}
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit & Reschedule Video</DialogTitle>
            <DialogDescription>
              Updates are synced directly to Buffer via the Buffer GraphQL API.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="reschedule-due" className="text-xs">
                Publish Date & Time
              </Label>
              <Input
                id="reschedule-due"
                type="datetime-local"
                value={editDueLocal}
                onChange={(e) => setEditDueLocal(e.target.value)}
                className="tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reschedule-caption" className="text-xs">
                Caption
              </Label>
              <Textarea
                id="reschedule-caption"
                rows={4}
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditing(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit && <Loader2 className="size-4 animate-spin" />}
                Save Changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete / Cancel Confirmation */}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Cancel scheduled video?"
        description="This permanently deletes the scheduled video post from your Buffer queue."
        confirmLabel="Delete from Buffer"
        variant="destructive"
        loading={deletingBusy}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
