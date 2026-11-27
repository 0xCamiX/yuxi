// Building blocks shared by the steps of the missing-data assistant.

import { useRef, type ReactNode } from 'react'
import { CheckIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Tip } from '@yuxi/ui/components/fields'
import type { BuildingModel, Photo } from '@yuxi/ui/lib/types'
import { useShortcuts } from '@/lib/shortcuts'
import type { EditModel } from '../useModelDraft'

export interface StepProps {
  model: BuildingModel
  edit: EditModel
  photos: Photo[]
  /** The item is settled (confirmed or removed): move on. */
  onDone: () => void
}

export function StepHeading({ title, badge, children }: { title: ReactNode; badge?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm leading-snug font-semibold">{title}</h3>
        {badge}
      </div>
      {children && <p className="text-xs leading-snug text-muted-foreground">{children}</p>}
    </div>
  )
}

/** Secondary action on the left, the confirmation on the right. */
export function StepActions({ secondary, children }: { secondary?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>{secondary}</div>
      {children}
    </div>
  )
}

/**
 * Primary action of a step, also on Ctrl/Cmd+Enter. While something is
 * missing it is disabled and its tooltip says what.
 */
export function ConfirmButton({ label, blockedBy, onConfirm }: { label: string; blockedBy?: string | false | null; onConfirm: () => void }) {
  const latest = useRef(onConfirm)
  latest.current = onConfirm
  const enabled = !blockedBy
  useShortcuts(enabled ? [{ id: 'assistant.confirm', keys: 'mod+enter', group: 'editor', label, run: () => latest.current() }] : [], [enabled, label])
  const button = (
    <Button disabled={!enabled} onClick={onConfirm} data-testid="assistant-confirm">
      <CheckIcon data-icon="inline-start" />
      {label}
    </Button>
  )
  if (enabled) return <Tip label={label} keys="mod+enter">{button}</Tip>
  return (
    <Tip label={blockedBy}>
      {/* A disabled button gets no pointer events: the wrapper carries the tooltip and the focus. */}
      <span tabIndex={0} className="inline-flex rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {button}
      </span>
    </Tip>
  )
}

export function RemoveButton({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Button variant="destructive" size="sm" onClick={onRemove}>
      {label}
    </Button>
  )
}
