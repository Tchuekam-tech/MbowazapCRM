import { ArrowDown, ArrowUp, Minus } from 'lucide-react'
import type { ComponentType } from 'react'
import { cn } from '@/lib/utils'

interface MetricCardProps {
  title: string
  value: string
  icon?: ComponentType<{ className?: string }>
  delta?: {
    sign: number
    label: string
  }
  subtitle?: string
}

export function MetricCard({ title, value, delta, subtitle }: MetricCardProps) {
  return (
    <div className="apple-card rounded-2xl border border-border/80 bg-card p-4 sm:p-5">
      <p className="text-xs font-medium text-muted-foreground sm:text-[13px]">
        {title}
      </p>
      <p className="mt-2 text-2xl leading-none font-semibold tracking-tight tabular-nums text-foreground sm:mt-2.5 sm:text-[28px]">
        {value}
      </p>
      {delta ? (
        <DeltaRow sign={delta.sign} label={delta.label} />
      ) : subtitle ? (
        <p className="mt-2.5 text-xs text-muted-foreground">{subtitle}</p>
      ) : null}
    </div>
  )
}

function DeltaRow({ sign, label }: { sign: number; label: string }) {
  const tone =
    sign > 0
      ? 'text-emerald-700 dark:text-emerald-400'
      : sign < 0
        ? 'text-rose-700 dark:text-rose-400'
        : 'text-muted-foreground'
  const Arrow = sign > 0 ? ArrowUp : sign < 0 ? ArrowDown : Minus
  return (
    <div className={cn('mt-2.5 flex items-center gap-1 text-xs font-medium', tone)}>
      <Arrow className="h-3.5 w-3.5" aria-hidden />
      <span className="tabular-nums">{label}</span>
    </div>
  )
}
