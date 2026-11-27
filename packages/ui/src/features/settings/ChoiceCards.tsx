// A single choice among a few options that each need a sentence of
// explanation: every option stays visible with its description, unlike a
// select that hides them behind a click.

import { useId } from 'react'
import { cn } from 'cn'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

export interface Choice<T extends string> {
  value: T
  label: string
  description: string
}

export function ChoiceCards<T extends string>({ value, options, onChange, label, columns = 2 }: { value: T; options: Choice<T>[]; onChange: (value: T) => void; label: string; columns?: 1 | 2 }) {
  const id = useId()
  return (
    <RadioGroup value={value} onValueChange={(next) => onChange(next as T)} aria-label={label} className={cn('grid gap-3', columns === 2 && 'sm:grid-cols-2')}>
      {options.map((option) => (
        <label
          key={option.value}
          htmlFor={`${id}-${option.value}`}
          className={cn('flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:bg-muted/50', option.value === value && 'border-primary/50 bg-primary/5 hover:bg-primary/5')}
        >
          <RadioGroupItem id={`${id}-${option.value}`} value={option.value} className="mt-0.5" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-medium">{option.label}</span>
            <span className="text-xs leading-snug text-muted-foreground">{option.description}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  )
}
