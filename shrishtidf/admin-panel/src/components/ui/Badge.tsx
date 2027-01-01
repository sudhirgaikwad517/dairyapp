import * as React from "react"
import { cn } from "../../lib/utils"

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'success' | 'warning' | 'destructive' | 'outline'
}

function Badge({ className, variant = "default", ...props }: BadgeProps) {
  return (
    <div
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap",
        {
          "border-transparent bg-blue-100 text-blue-700": variant === "default",
          "border-transparent bg-emerald-50 text-emerald-700": variant === "success",
          "border-transparent bg-gold-100 text-gold-600": variant === "warning",
          "border-transparent bg-red-50 text-red-700": variant === "destructive",
          "border-gray-300 text-gray-600": variant === "outline",
        },
        className
      )}
      {...props}
    />
  )
}

export { Badge }
