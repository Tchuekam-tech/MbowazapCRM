// Shared display helpers for Video Studio platform badges & metric formatting.

export const VIDEO_SERVICE_META: Record<
  string,
  { label: string; shortLabel: string; badge: string; dot: string }
> = {
  tiktok: {
    label: 'TikTok',
    shortLabel: 'TikTok',
    badge:
      'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    dot: 'bg-rose-500',
  },
  instagram: {
    label: 'Instagram',
    shortLabel: 'IG Reels',
    badge:
      'border-pink-500/25 bg-pink-500/10 text-pink-700 dark:text-pink-300',
    dot: 'bg-pink-500',
  },
  youtube: {
    label: 'YouTube',
    shortLabel: 'YouTube',
    badge:
      'border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300',
    dot: 'bg-red-500',
  },
  facebook: {
    label: 'Facebook',
    shortLabel: 'FB Reels',
    badge:
      'border-blue-500/25 bg-blue-500/10 text-blue-700 dark:text-blue-300',
    dot: 'bg-blue-500',
  },
  linkedin: {
    label: 'LinkedIn',
    shortLabel: 'LinkedIn',
    badge:
      'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
    dot: 'bg-sky-500',
  },
  twitter: {
    label: 'X / Twitter',
    shortLabel: 'X',
    badge:
      'border-zinc-500/25 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300',
    dot: 'bg-zinc-500',
  },
  pinterest: {
    label: 'Pinterest',
    shortLabel: 'Pinterest',
    badge:
      'border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300',
    dot: 'bg-red-500',
  },
  threads: {
    label: 'Threads',
    shortLabel: 'Threads',
    badge:
      'border-zinc-500/25 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300',
    dot: 'bg-zinc-500',
  },
  bluesky: {
    label: 'Bluesky',
    shortLabel: 'Bluesky',
    badge:
      'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
    dot: 'bg-sky-500',
  },
};

export function getVideoServiceMeta(service: string) {
  const key = (service || '').toLowerCase();
  return (
    VIDEO_SERVICE_META[key] ?? {
      label: key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Social',
      shortLabel: key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Social',
      badge: 'border-primary/25 bg-primary-soft text-primary',
      dot: 'bg-primary',
    }
  );
}

export function formatCompactNumber(value: number): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

export function formatDurationSeconds(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(Number(seconds ?? 0)));
  if (s <= 0) return '—';
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'External URL';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function formatPostFormatLabel(format: string | null | undefined): string | null {
  if (!format) return null;
  switch (format) {
    case 'reel':
      return 'Reel';
    case 'short':
      return 'Short';
    case 'regularVideo':
      return 'Video';
    case 'story':
      return 'Story';
    default:
      return null;
  }
}
