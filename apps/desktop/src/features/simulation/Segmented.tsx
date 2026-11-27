// Small segmented control for viewport overlays: each option explains itself
// in a tooltip (also when disabled) and shows its shortcut.

import { cn } from 'cn'
import { Button } from '@yuxi/ui/components/ui/button'
import { Tip } from '@yuxi/ui/components/fields'

export interface Segment<T extends string> {
  value: T
  label: string
  /** Tooltip; for a disabled option, the reason. */
  hint: string
  keys?: string
  disabled?: boolean
  testId?: string
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Segment<T>[]; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-0.5">
      {options.map((o) => (
        <Tip key={o.value} label={o.hint} keys={o.disabled ? undefined : o.keys} side="bottom">
          {/* The wrapper keeps the tooltip working over a disabled button. */}
          <span className="inline-flex">
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={o.value === value}
              disabled={o.disabled}
              data-testid={o.testId}
              className={cn(o.value === value && 'bg-primary/12 text-primary hover:bg-primary/15 hover:text-primary')}
              onClick={() => onChange(o.value)}
            >
              {o.label}
            </Button>
          </span>
        </Tip>
      ))}
    </div>
  )
}
