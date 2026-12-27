/**
 * Shared display config for message_templates.status.
 *
 * Calibrated for WCAG AA+ legibility in both light and dark modes.
 */

import type { MessageTemplateStatus } from '@/types';

export interface TemplateStatusDisplay {
  label: string;
  classes: string;
}

export const templateStatusConfig: Record<
  MessageTemplateStatus,
  TemplateStatusDisplay
> = {
  DRAFT: {
    label: 'Draft',
    classes: 'bg-muted text-muted-foreground border-border',
  },
  PENDING: {
    label: 'Pending',
    classes:
      'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/25',
  },
  APPROVED: {
    label: 'Approved',
    classes:
      'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 border-emerald-500/25',
  },
  REJECTED: {
    label: 'Rejected',
    classes:
      'bg-rose-500/12 text-rose-800 dark:text-rose-300 border-rose-500/25',
  },
  PAUSED: {
    label: 'Paused',
    classes:
      'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/25',
  },
  DISABLED: {
    label: 'Disabled',
    classes:
      'bg-rose-500/12 text-rose-800 dark:text-rose-300 border-rose-500/25',
  },
  IN_APPEAL: {
    label: 'In Appeal',
    classes: 'bg-sky-500/12 text-sky-800 dark:text-sky-300 border-sky-500/25',
  },
  PENDING_DELETION: {
    label: 'Pending Deletion',
    classes: 'bg-muted text-muted-foreground border-border',
  },
};
