// Pieces of the visit form: sized for a thumb, one question per line on a phone.

import { useRef, type ReactNode } from 'react'
import { cn } from 'cn'
import { CheckIcon, CopyIcon, Trash2Icon, type LucideIcon } from 'lucide-react'
import { Field, NumberField, QuantityField, SelectField, type NumberFieldProps, type Option } from '@yuxi/ui/components/fields'
import { Button } from '@yuxi/ui/components/ui/button'
import { useT } from '@yuxi/ui/i18n'
import type { Quantity } from '@yuxi/ui/lib/units'

export function FormSection({ id, number, title, hint, done, children }: { id: string; number: number; title: string; hint?: string; done: boolean; children: ReactNode }) {
  return (
    <section id={`sec-${id}`} className="flex scroll-mt-28 flex-col gap-4 rounded-xl border bg-card p-4" data-testid={`visit-${id}`}>
      <header className="flex items-start gap-3">
        <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold', done ? 'bg-success text-white' : 'bg-muted text-muted-foreground')}>{done ? <CheckIcon className="size-4" aria-hidden /> : number}</span>
        <div className="flex flex-col gap-1">
          <h2 className="text-lg leading-7 font-semibold">{title}</h2>
          {hint && <p className="text-sm leading-snug text-muted-foreground">{hint}</p>}
        </div>
      </header>
      {children}
    </section>
  )
}

export const Grid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">{children}</div>

/** Two short questions side by side, also on a phone. */
export const Pair = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 items-end gap-x-3 gap-y-3.5">{children}</div>

/** A measured number: empty until somebody measures it. */
export function Measure({ label, hint, ...rest }: { label: string; hint?: string; quantity: Quantity } & Omit<NumberFieldProps, 'unit' | 'optional'>) {
  return (
    <Field label={label} hint={hint}>
      <QuantityField optional {...rest} />
    </Field>
  )
}

export function Figure({ label, hint, ...rest }: { label: string; hint?: string } & Omit<NumberFieldProps, 'optional'>) {
  return (
    <Field label={label} hint={hint}>
      <NumberField optional {...rest} />
    </Field>
  )
}

export function Choice<T extends string>({ label, hint, value, options, onChange, testId }: { label: string; hint?: string; value: T | null; options: Option<T>[]; onChange: (value: T) => void; testId?: string }) {
  return (
    <Field label={label} hint={hint}>
      <SelectField value={value} options={options} onChange={onChange} placeholder="—" data-testid={testId} />
    </Field>
  )
}

/** Two or three answers side by side, quicker to tap than a list. */
export function Tap<T extends string>({ value, options, onChange, label }: { value: T | null; options: { value: T; label: string }[]; onChange: (value: T | null) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-lg border bg-background p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(value === o.value ? null : o.value)} className={cn('min-h-10 flex-1 rounded-md px-3 text-sm font-medium', value === o.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Opens the phone's gallery, or its camera, and hands over the pictures. */
export function PhotoButton({ icon: Icon, label, camera, multiple, disabled, onPick, testId }: { icon: LucideIcon; label: string; camera?: boolean; multiple?: boolean; disabled?: boolean; onPick: (files: File[]) => void; testId: string }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button type="button" variant="outline" className="h-11 w-full" disabled={disabled} onClick={() => input.current?.click()}>
        <Icon /> {label}
      </Button>
      <input ref={input} type="file" accept="image/*" capture={camera ? 'environment' : undefined} multiple={multiple} className="hidden" tabIndex={-1} aria-hidden data-testid={testId}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          // The same picture can be chosen again after being removed.
          e.target.value = ''
          if (files.length > 0) onPick(files)
        }} />
    </>
  )
}

/** One element of a list: an opening, a machine, a fan. */
export function ItemCard({ title, done, onDuplicate, onRemove, children, testId }: { title: string; done: boolean; onDuplicate?: () => void; onRemove: () => void; children: ReactNode; testId: string }) {
  const t = useT('visit')
  return (
    <div className={cn('flex flex-col gap-3.5 rounded-lg border p-3', !done && 'border-warning/60')} data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-medium">{title}</span>
        <span className="flex shrink-0 gap-1">
          {onDuplicate && (
            <Button type="button" variant="ghost" size="icon-lg" aria-label={`${t('duplicate')}: ${title}`} onClick={onDuplicate}>
              <CopyIcon />
            </Button>
          )}
          <Button type="button" variant="ghost" size="icon-lg" aria-label={`${t('remove')}: ${title}`} onClick={onRemove} className="text-destructive">
            <Trash2Icon />
          </Button>
        </span>
      </div>
      {children}
    </div>
  )
}
