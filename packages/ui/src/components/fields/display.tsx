// Read-only building blocks: notices, sections, figures, empty and loading
// states, tooltips that teach the keyboard shortcut of the control they wrap.

import { useState, type ComponentProps, type ReactNode } from 'react'
import { cn } from 'cn'
import { ChevronRightIcon, CircleAlertIcon, CircleCheckIcon, InfoIcon, Loader2Icon, TriangleAlertIcon, type LucideIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@yuxi/ui/components/ui/collapsible'
import { Kbd, KbdGroup } from '@yuxi/ui/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@yuxi/ui/components/ui/tooltip'
import { useMessage, useT } from '@yuxi/ui/i18n'
import { formatKeys } from '@yuxi/ui/lib/keys'

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent'

const TONE_TEXT: Record<Tone, string> = {
  neutral: 'text-muted-foreground',
  info: 'text-primary',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
  accent: 'text-primary',
}
const TONE_SURFACE: Record<Tone, string> = {
  neutral: 'border-border bg-muted/50',
  info: 'border-primary/25 bg-primary/5',
  success: 'border-success/30 bg-success/8',
  warning: 'border-warning/35 bg-warning/10',
  danger: 'border-destructive/30 bg-destructive/8',
  accent: 'border-primary/25 bg-primary/5',
}
const TONE_ICON: Record<Tone, LucideIcon> = { neutral: InfoIcon, info: InfoIcon, success: CircleCheckIcon, warning: TriangleAlertIcon, danger: CircleAlertIcon, accent: InfoIcon }

/** Inline message. Use `warning`/`danger` only for things the user must act on. */
export function Notice({ tone = 'info', title, action, className, children }: { tone?: Tone; title?: ReactNode; action?: ReactNode; className?: string; children?: ReactNode }) {
  const Icon = TONE_ICON[tone]
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm', TONE_SURFACE[tone], className)}>
      <Icon className={cn('mt-0.5 size-4 shrink-0', TONE_TEXT[tone])} />
      <div className="min-w-0 flex-1 leading-snug">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cn(title && 'mt-0.5 text-muted-foreground')}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

/** Small coloured label for a status or a count. */
export function Pill({ tone = 'neutral', className, children, title }: { tone?: Tone; className?: string; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex h-5 items-center gap-1 rounded-full border px-2 text-xs font-medium whitespace-nowrap', TONE_SURFACE[tone], tone === 'neutral' ? 'text-foreground/80' : TONE_TEXT[tone], className)}>
      {children}
    </span>
  )
}

/**
 * A titled group of content. `collapsible` sections implement staged
 * disclosure: advanced options stay one click away without crowding the screen.
 */
export function Section({ title, description, actions, collapsible, defaultOpen = true, className, children, flush }: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  collapsible?: boolean
  defaultOpen?: boolean
  /** No inner padding (tables that should touch the borders). */
  flush?: boolean
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const header = (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        {collapsible && <ChevronRightIcon className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-90')} />}
        {title}
      </h3>
      {description && <p className={cn('text-xs leading-snug text-muted-foreground', collapsible && 'pl-5.5')}>{description}</p>}
    </div>
  )
  const body = <div className={cn(!flush && 'px-4 pb-4')}>{children}</div>
  if (!collapsible) {
    return (
      <section className={cn('rounded-xl border bg-card text-card-foreground', className)}>
        <header className="flex items-start gap-3 px-4 pt-3.5 pb-3">
          {header}
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
        {body}
      </section>
    )
  }
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section className={cn('rounded-xl border bg-card text-card-foreground', className)}>
        <header className={cn('flex items-start gap-3 px-4 pt-3.5', open ? 'pb-3' : 'pb-3.5')}>
          <CollapsibleTrigger className="flex min-w-0 flex-1 rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">{header}</CollapsibleTrigger>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
        <CollapsibleContent>{body}</CollapsibleContent>
      </section>
    </Collapsible>
  )
}

/** A headline figure: label, big value, optional unit and context line. */
export function Stat({ label, value, unit, hint, tone = 'neutral', className }: { label: ReactNode; value: ReactNode; unit?: ReactNode; hint?: ReactNode; tone?: Tone; className?: string }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5 rounded-lg border bg-card px-3 py-2.5', className)}>
      <span className="truncate text-xs text-muted-foreground">{label}</span>
      <span className="flex items-baseline gap-1">
        <span className={cn('text-xl leading-tight font-semibold tabular-nums', tone !== 'neutral' && TONE_TEXT[tone])}>{value}</span>
        {unit && <span className="text-xs text-muted-foreground">{unit}</span>}
      </span>
      {hint && <span className="text-xs leading-snug text-muted-foreground">{hint}</span>}
    </div>
  )
}

/** `label: value` rows for inspectors and summaries. */
export function KeyValue({ items, className }: { items: [label: ReactNode, value: ReactNode][]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm', className)}>
      {items.map(([label, value], i) => (
        <div key={i} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 text-right tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function EmptyState({ icon: Icon, title, description, children, className }: { icon?: LucideIcon; title: ReactNode; description?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center', className)}>
      {Icon && (
        <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Icon className="size-5" />
        </span>
      )}
      <div className="flex max-w-md flex-col gap-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {description && <p className="text-sm leading-snug text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center justify-center gap-2">{children}</div>}
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2Icon className={cn('size-4 animate-spin', className)} aria-hidden />
}

export function LoadingState({ label, className }: { label?: ReactNode; className?: string }) {
  const t = useT('common')
  return (
    <div role="status" className={cn('flex h-full min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground', className)}>
      <Spinner />
      {label ?? t('loading')}
    </div>
  )
}

/** A failed load, in the user's language, with a way to try again. */
export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const t = useT('common')
  const say = useMessage()
  return (
    <div className={cn('flex h-full min-h-32 flex-col items-center justify-center gap-3 p-6 text-center', className)}>
      <CircleAlertIcon className="size-6 text-destructive" />
      <div className="flex max-w-md flex-col gap-1">
        <h3 className="text-sm font-semibold">{t('errorTitle')}</h3>
        <p className="text-sm text-muted-foreground">{say(error)}</p>
      </div>
      {onRetry && (
        <Button variant="outline" onClick={onRetry}>
          {t('retry')}
        </Button>
      )}
    </div>
  )
}

/** Renders `mod+shift+z` as key caps in the platform's notation. */
export function Keys({ keys, className }: { keys: string; className?: string }) {
  const chords = formatKeys(keys)
  return (
    <KbdGroup className={className}>
      {chords.map((chord, i) => (
        <span key={i} className="inline-flex items-center gap-0.5">
          {chord.map((k) => (
            <Kbd key={k}>{k}</Kbd>
          ))}
        </span>
      ))}
    </KbdGroup>
  )
}

/** Tooltip that names the action and teaches its shortcut where the user already is. */
export function Tip({ label, keys, side, children }: { label: ReactNode; keys?: string; side?: ComponentProps<typeof TooltipContent>['side']; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} className="flex items-center gap-2">
        {label}
        {keys && <Keys keys={keys} />}
      </TooltipContent>
    </Tooltip>
  )
}

/** Icon-only button with an accessible name, a tooltip and an optional shortcut hint. */
export function IconButton({ label, keys, icon: Icon, side, className, variant = 'ghost', size = 'icon-sm', ...rest }: { label: string; keys?: string; icon: LucideIcon; side?: ComponentProps<typeof TooltipContent>['side'] } & Omit<ComponentProps<typeof Button>, 'children'>) {
  return (
    <Tip label={label} keys={keys} side={side}>
      <Button variant={variant} size={size} aria-label={label} className={className} {...rest}>
        <Icon />
      </Button>
    </Tip>
  )
}
