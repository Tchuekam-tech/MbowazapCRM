import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * Consistent styled native <select> matching Input & Button height (h-9),
 * radius (rounded-lg), surface (bg-card), and focus ring.
 */
function NativeSelect({
  className,
  ...props
}: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        "h-9 w-full min-w-0 cursor-pointer rounded-lg border border-input bg-card px-3 py-1.5 text-[13.5px] text-foreground shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition-[border-color,box-shadow,background-color] duration-150 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted/60 disabled:opacity-55 dark:bg-card-2/60",
        className
      )}
      {...props}
    />
  )
}

export { NativeSelect }
