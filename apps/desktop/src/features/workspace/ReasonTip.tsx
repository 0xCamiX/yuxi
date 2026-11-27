import type { ReactNode } from 'react'
import { cn } from 'cn'
import { Tip } from '@yuxi/ui/components/fields'

/**
 * Tooltip for a button that may be disabled. A disabled button receives no
 * pointer events, so the wrapper carries the tooltip (and the keyboard focus)
 * to say why the action is not available yet.
 */
export function ReasonTip({ reason, label, keys, className, children }: {
  /** Why the action is unavailable; when set it replaces `label`. */
  reason?: string | null | false
  /** What the action does, shown while it is available. */
  label?: string
  keys?: string
  className?: string
  children: ReactNode
}) {
  if (!reason && !label) return <>{children}</>
  return (
    <Tip label={reason || label} keys={reason ? undefined : keys}>
      <span tabIndex={reason ? 0 : undefined} className={cn('inline-flex rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50', className)}>
        {children}
      </span>
    </Tip>
  )
}
