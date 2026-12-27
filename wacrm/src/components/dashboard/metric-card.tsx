import { ArrowDown, ArrowUp, Minus } from 'lucide-react'
import { cn } from '@/lib/utils'

interface MetricCardProps {
  title: string
  value: string
  delta?: {
    sign: number
    label: string
  }
  subtitle?: string
}

export function MetricCard({ title, value, delta, subtitle }: MetricCardProps) {
  return (
    <div className="surface-card rounded-xl border border-border/90 bg-card p-4 transition-colors hover:border-border sm:p-5">
      <p className="text-[12.5px] font-medium text-muted-foreground">
        {title}
      </p>
      <p className="mt-2 font-heading text-2xl leading-none font-semibold tracking-[-0.03em] tabular-nums text-foreground sm:text-[26px]">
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
      ? 'text-success'
      : sign < 0
        ? 'text-destructive'
        : 'text-muted-foreground'
  const Arrow = sign > 0 ? ArrowUp : sign < 0 ? ArrowDown : Minus
  return (
    <div className={cn('mt-2.5 flex items-center gap-1 text-xs font-medium', tone)}>
      <Arrow className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate tabular-nums">{label}</span>
    </div>
  )
}
