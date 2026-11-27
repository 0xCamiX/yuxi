// Form controls shared by every feature. Numeric fields accept a comma or a
// dot, report each valid keystroke (so the 3D view follows while typing) and
// step with the arrow keys. Quantity fields take and return metric values and
// show them in the user's units.

import { useEffect, useId, useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { Checkbox } from '@yuxi/ui/components/ui/checkbox'
import { Input } from '@yuxi/ui/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@yuxi/ui/components/ui/input-group'
import { Label } from '@yuxi/ui/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@yuxi/ui/components/ui/select'
import { Switch } from '@yuxi/ui/components/ui/switch'
import { Textarea } from '@yuxi/ui/components/ui/textarea'
import { useLocale } from '@yuxi/ui/i18n'
import type { Locale } from '@yuxi/ui/lib/types'
import { useUnits, type Quantity } from '@yuxi/ui/lib/units'

// --- Field wrapper ---------------------------------------------------------

export interface FieldProps {
  label: ReactNode
  /** Help text under the control. */
  hint?: ReactNode
  /** Validation message; replaces the hint and marks the field. */
  error?: ReactNode
  /** `row` puts the label on the left, for dense inspector panels. */
  layout?: 'stacked' | 'row'
  /** Grid columns to span inside a `FieldGrid`. */
  span?: 1 | 2 | 3 | 4
  className?: string
  children: ReactNode
}

const SPAN = { 1: '', 2: 'sm:col-span-2', 3: 'sm:col-span-3', 4: 'sm:col-span-4' }

/** Label + control + hint. The label is a real `<label>`, so clicking it focuses the control. */
export function Field({ label, hint, error, layout = 'stacked', span = 1, className, children }: FieldProps) {
  const message = error ?? hint
  return (
    <label className={cn('group/field flex min-w-0 gap-1.5', layout === 'row' ? 'flex-row items-center justify-between gap-3' : 'flex-col', SPAN[span], className)}>
      <span className={cn('text-xs font-medium text-muted-foreground', layout === 'row' && 'shrink-0')}>{label}</span>
      <span className={cn('flex min-w-0 flex-col gap-1', layout === 'row' && 'w-36 shrink-0')}>
        {children}
        {message && layout === 'stacked' && <span className={cn('text-xs leading-snug', error ? 'text-destructive' : 'text-muted-foreground')}>{message}</span>}
      </span>
    </label>
  )
}

/** Responsive grid for fields: 1 column on narrow panels, up to `columns` when there is room. */
export function FieldGrid({ columns = 2, className, children }: { columns?: 2 | 3 | 4; className?: string; children: ReactNode }) {
  const cols = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' }[columns]
  return <div className={cn('grid grid-cols-1 gap-x-4 gap-y-3', cols, className)}>{children}</div>
}

// --- Numbers ---------------------------------------------------------------

function toText(v: number | null, decimals: number, locale: Locale): string {
  if (v === null || !Number.isFinite(v)) return ''
  const plain = String(Number(v.toFixed(decimals)))
  return locale === 'es' ? plain.replace('.', ',') : plain
}

export interface NumberFieldProps {
  value: number | null
  onChange: (value: number | null) => void
  min?: number
  max?: number
  decimals?: number
  /** Allows an empty field, reported as `null`. */
  optional?: boolean
  disabled?: boolean
  placeholder?: string
  /** Unit or symbol shown inside the field, on the right. */
  unit?: ReactNode
  /** Step for the arrow keys (Shift = ×10). Defaults to one unit of the last decimal shown, at least 0.1. */
  step?: number
  id?: string
  className?: string
  'aria-label'?: string
}

export function NumberField(p: NumberFieldProps) {
  const locale = useLocale()
  const decimals = p.decimals ?? 2
  const [text, setText] = useState(toText(p.value, decimals, locale))
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setText(toText(p.value, decimals, locale))
  }, [p.value, decimals, focused, locale])

  const parse = (t: string): number | null | undefined => {
    const clean = t.trim().replace(',', '.')
    if (clean === '') return p.optional ? null : undefined
    const n = Number(clean)
    if (!Number.isFinite(n)) return undefined
    if (p.min !== undefined && n < p.min) return undefined
    if (p.max !== undefined && n > p.max) return undefined
    return n
  }
  const invalid = focused && parse(text) === undefined

  const nudge = (direction: 1 | -1, big: boolean) => {
    const step = (p.step ?? (decimals === 0 ? 1 : 0.1)) * (big ? 10 : 1)
    const current = parse(text) ?? p.value ?? p.min ?? 0
    let next = Number((current + direction * step).toFixed(Math.max(decimals, 1)))
    if (p.min !== undefined) next = Math.max(p.min, next)
    if (p.max !== undefined) next = Math.min(p.max, next)
    setText(toText(next, decimals, locale))
    if (next !== p.value) p.onChange(next)
  }

  const shared = {
    id: p.id,
    inputMode: 'decimal' as const,
    value: text,
    disabled: p.disabled,
    placeholder: p.placeholder,
    'aria-label': p['aria-label'],
    'aria-invalid': invalid || undefined,
    autoComplete: 'off',
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setText(e.target.value)
      const n = parse(e.target.value)
      if (n !== undefined && n !== p.value) p.onChange(n)
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') e.currentTarget.blur()
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        nudge(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey)
      }
    },
  }

  if (!p.unit) return <Input {...shared} className={cn('tabular-nums', p.className)} />
  return (
    <InputGroup className={p.className}>
      <InputGroupInput {...shared} className="tabular-nums" />
      <InputGroupAddon align="inline-end">
        <InputGroupText className="text-xs font-normal">{p.unit}</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  )
}

export interface QuantityFieldProps extends Omit<NumberFieldProps, 'unit'> {
  quantity: Quantity
  /** Hides the unit symbol (when a table header already shows it). */
  bare?: boolean
}

/**
 * Number field for a physical quantity. `value`, `min`, `max` and `step` are in
 * the core's unit (m, m², m³, m³/h, °C, km/h); the user sees and types their own.
 */
export function QuantityField({ quantity, bare, value, onChange, min, max, step, ...rest }: QuantityFieldProps) {
  const f = useUnits()
  const [toUser, toBase] = [f.toUser[quantity], f.toBase[quantity]]
  const limit = (v: number | undefined) => (v === undefined ? undefined : Number(toUser(v).toFixed(4)))
  return (
    <NumberField
      {...rest}
      value={value === null ? null : toUser(value)}
      onChange={(v) => onChange(v === null ? null : Number(toBase(v).toFixed(5)))}
      min={limit(min)}
      max={limit(max)}
      step={step}
      unit={bare ? undefined : f.symbol[quantity]}
    />
  )
}

// --- Text ------------------------------------------------------------------

export interface TextFieldProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  type?: 'text' | 'email' | 'tel' | 'password' | 'date' | 'url' | 'color'
  id?: string
  className?: string
  autoFocus?: boolean
  maxLength?: number
  /** Keyboard a phone or tablet offers. */
  inputMode?: 'text' | 'numeric' | 'decimal'
  'aria-label'?: string
  onEnter?: () => void
}

export function TextField({ value, onChange, onEnter, type = 'text', ...rest }: TextFieldProps) {
  return (
    <Input
      {...rest}
      type={type}
      value={value}
      autoComplete="off"
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && onEnter) onEnter()
      }}
    />
  )
}

export function TextAreaField({ value, onChange, rows = 3, ...rest }: { value: string; onChange: (value: string) => void; rows?: number; placeholder?: string; disabled?: boolean; id?: string; className?: string }) {
  return <Textarea {...rest} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
}

// --- Choices ---------------------------------------------------------------

export interface Option<T extends string | number> {
  value: T
  label: string
  /** Secondary text shown in the list. */
  detail?: string
  disabled?: boolean
}

export interface SelectFieldProps<T extends string | number> {
  value: T | null
  options: readonly Option<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  placeholder?: string
  size?: 'sm' | 'default'
  id?: string
  className?: string
  'aria-label'?: string
  'data-testid'?: string
}

export function SelectField<T extends string | number>({ value, options, onChange, disabled, placeholder, size, id, className, ...rest }: SelectFieldProps<T>) {
  return (
    <Select
      value={value === null ? '' : String(value)}
      disabled={disabled}
      onValueChange={(v) => {
        const picked = options.find((o) => String(o.value) === v)
        if (picked) onChange(picked.value)
      }}
    >
      <SelectTrigger id={id} size={size} className={cn('w-full min-w-0', className)} aria-label={rest['aria-label']} data-testid={rest['data-testid']}>
        <SelectValue placeholder={placeholder}>{options.find((o) => o.value === value)?.label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={String(o.value)} value={String(o.value)} disabled={o.disabled}>
            <span className="flex flex-col">
              <span>{o.label}</span>
              {o.detail && <span className="text-xs text-muted-foreground">{o.detail}</span>}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A switch with its label (and optional description) to the left. */
export function SwitchField({ checked, onChange, label, description, disabled, className }: { checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean; className?: string }) {
  const id = useId()
  return (
    <div className={cn('flex items-start justify-between gap-3', className)}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <Label htmlFor={id} className="text-sm font-normal">
          {label}
        </Label>
        {description && <span className="text-xs leading-snug text-muted-foreground">{description}</span>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  )
}

export function CheckboxField({ checked, onChange, label, disabled, className }: { checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; disabled?: boolean; className?: string }) {
  const id = useId()
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} disabled={disabled} />
      <Label htmlFor={id} className="text-sm font-normal">
        {label}
      </Label>
    </div>
  )
}
