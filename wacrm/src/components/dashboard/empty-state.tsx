import type { ComponentType } from 'react'
import { useTranslations } from 'next-intl'
import { EmptyState as BaseEmptyState } from '@/components/ui/empty-state'

export function EmptyState({
  title,
  hint,
  icon,
  className,
}: {
  title?: string
  hint?: string
  icon?: ComponentType<{ className?: string }>
  className?: string
}) {
  const t = useTranslations('Dashboard.emptyState')

  return (
    <BaseEmptyState
      icon={icon}
      title={title || t('title')}
      description={hint}
      compact
      className={className}
    />
  )
}
