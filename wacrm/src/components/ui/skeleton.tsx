import { cn } from "@/lib/utils"

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-muted/85", className)}
    />
  )
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "surface-card rounded-xl border border-border/90 bg-card p-5",
        className
      )}
    >
      <Skeleton className="h-3.5 w-28" />
      <Skeleton className="mt-3.5 h-7 w-24" />
      <Skeleton className="mt-3 h-3 w-36" />
    </div>
  )
}

export function TableSkeleton({
  rows = 6,
  columns = 5,
}: {
  rows?: number
  columns?: number
}) {
  return (
    <div
      aria-hidden="true"
      className="surface-card overflow-hidden rounded-xl border border-border/90 bg-card"
    >
      <div className="flex items-center gap-4 border-b border-border/80 bg-muted/35 px-4 py-3">
        {Array.from({ length: columns }).map((_, idx) => (
          <Skeleton key={idx} className="h-3 flex-1 max-w-28" />
        ))}
      </div>
      <div className="divide-y divide-border/70">
        {Array.from({ length: rows }).map((_, rowIdx) => (
          <div key={rowIdx} className="flex items-center gap-4 px-4 py-3.5">
            {Array.from({ length: columns }).map((_, colIdx) => (
              <Skeleton
                key={colIdx}
                className={cn(
                  "h-3.5 flex-1",
                  colIdx === 0 ? "max-w-44" : "max-w-28"
                )}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export function PageSkeleton({ cards = 3 }: { cards?: number }) {
  return (
    <div aria-hidden="true" className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-4 w-72" />
        </div>
        <Skeleton className="h-9 w-32 rounded-lg" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: cards }).map((_, i) => (
          <SkeletonCard key={i} className="h-36" />
        ))}
      </div>
    </div>
  )
}
