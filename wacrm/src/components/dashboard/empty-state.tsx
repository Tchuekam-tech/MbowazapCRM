import type { ComponentType } from 'react'
import { cn } from '@/lib/utils'
import { useTranslations } from 'next-intl'
import { EmptyChartSvg } from '@/components/icons/app-svg'

export function EmptyState({
  title,
  hint,
  className,
}: {
  title?: string
  hint?: string
  icon?: ComponentType<{ className?: string }>
  className?: string
}) {
  const t = useTranslations('Dashboard.emptyState')
  const defaultTitle = t('title')

  return (
    <div
      className={cn(
        'flex h-full min-h-40 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-muted/20 px-4 py-6 text-center',
        className,
      )}
    >
      <EmptyChartSvg className="h-12 w-16 text-muted-foreground" />
      <p className="text-sm font-medium text-foreground/80">{title || defaultTitle}</p>
      {hint && <p className="max-w-xs text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
