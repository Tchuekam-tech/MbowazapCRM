"use client"

import Link from 'next/link'
import { useState } from 'react'
import { Inbox } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { ActivityItem, ActivityKind } from '@/lib/dashboard/types'
import { cn } from '@/lib/utils'
import { EmptyState } from './empty-state'
import { Skeleton } from './skeleton'

interface ActivityFeedProps {
  items: ActivityItem[] | null
  loading: boolean
}

const PAGE_SIZES = [5, 10, 20, 50] as const
type PageSize = (typeof PAGE_SIZES)[number]

const KIND_DOT: Record<ActivityKind, string> = {
  message: 'bg-primary',
  contact: 'bg-emerald-600 dark:bg-emerald-400',
  deal: 'bg-sky-600 dark:bg-sky-400',
  broadcast: 'bg-amber-600 dark:bg-amber-400',
  automation: 'bg-muted-foreground',
}

export function ActivityFeed({ items, loading }: ActivityFeedProps) {
  const t = useTranslations('Dashboard.activityFeed')
  const [pageSize, setPageSize] = useState<PageSize>(5)
  const [kindFilter, setKindFilter] = useState<'all' | 'message' | 'contact' | 'deal'>('all')

  const filtered = (items ?? []).filter((it) =>
    kindFilter === 'all' ? true : it.kind === kindFilter,
  )
  const totalLoaded = filtered.length
  const visible = filtered.slice(0, pageSize)
  const isSizeUseful = (size: PageSize, i: number) =>
    i === 0 || totalLoaded > PAGE_SIZES[i - 1]

  const filterPills: Array<{ id: 'all' | 'message' | 'contact' | 'deal'; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'message', label: 'Messages' },
    { id: 'contact', label: 'Leads' },
    { id: 'deal', label: 'Deals' },
  ]

  return (
    <section className="surface-card flex h-full flex-col rounded-xl border border-border/90 bg-card">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-3.5 sm:px-5 sm:py-4">
        <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
          {t('title')}
        </h2>
        <div className="flex items-center gap-2.5">
          <div className="flex items-center rounded-lg border border-border/80 bg-muted/65 p-0.5">
            {filterPills.map((fp) => (
              <button
                key={fp.id}
                type="button"
                onClick={() => setKindFilter(fp.id)}
                className={cn(
                  'cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition-all',
                  kindFilter === fp.id
                    ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {fp.label}
              </button>
            ))}
          </div>
          <Link
            href="/inbox"
            className="hidden text-xs font-medium text-primary hover:underline sm:inline"
          >
            {t('viewAll')}
          </Link>
        </div>
      </header>

      {loading || !items ? (
        <div className="space-y-2 p-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-full rounded-lg" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-5">
          <EmptyState
            icon={Inbox}
            title={t('noActivity')}
            hint={t('noActivityHint')}
          />
        </div>
      ) : (
        <>
          <ul className="flex-1 divide-y divide-border/70">
            {visible.map((it) => {
              const dotClass = KIND_DOT[it.kind]
              const row = (
                <div className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <span
                    aria-hidden
                    className={cn('size-2 shrink-0 rounded-full', dotClass)}
                  />
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                    {it.text}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {relativeTime(it.at, t)}
                  </span>
                </div>
              )
              return (
                <li key={it.id} className="transition-colors hover:bg-muted/40">
                  {it.href ? (
                    <Link href={it.href} className="block">
                      {row}
                    </Link>
                  ) : (
                    row
                  )}
                </li>
              )
            })}
          </ul>
          <footer className="flex items-center justify-between border-t border-border/80 px-5 py-3 text-xs">
            <span className="text-muted-foreground tabular-nums">
              {t('showingOf', { visible: visible.length, totalLoaded, plus: totalLoaded === 50 ? '+' : '' })}
            </span>
            <div className="flex items-center gap-1">
              <span className="mr-1 text-muted-foreground">{t('show')}</span>
              {PAGE_SIZES.map((size, i) => {
                const disabled = !isSizeUseful(size, i)
                return (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setPageSize(size)}
                    disabled={disabled}
                    className={cn(
                      'cursor-pointer rounded-md px-2 py-1 font-medium tabular-nums transition-colors',
                      pageSize === size
                        ? 'bg-secondary text-secondary-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      disabled && 'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-muted-foreground',
                    )}
                  >
                    {size}
                  </button>
                )
              })}
            </div>
          </footer>
        </>
      )}
    </section>
  )
}

function relativeTime(iso: string, t: ReturnType<typeof useTranslations>): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ''
  const diffSec = Math.round((Date.now() - then) / 1000)
  if (diffSec < 60) return t('timeS', { sec: Math.max(1, diffSec) })
  if (diffSec < 3600) return t('timeM', { min: Math.floor(diffSec / 60) })
  if (diffSec < 86400) return t('timeH', { hr: Math.floor(diffSec / 3600) })
  if (diffSec < 2_592_000) return t('timeD', { day: Math.floor(diffSec / 86400) })
  return new Date(iso).toLocaleDateString()
}
