// Openings: the list, the way to add one, and the form of the selected one.
// The selection is shared with the 3D view.

import { useEffect, useRef } from 'react'
import { cn } from 'cn'
import { ChevronDownIcon, CircleAlertIcon, DoorOpenIcon, PlusIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, Keys, Notice, Pill, Section } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Opening, OpeningKind, Photo } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { freeWalls, isUncertain, OPENING_KINDS } from '../openings'
import { OpeningForm } from './OpeningForm'
import { ElementFindings, type TabProps } from './shared'

function OriginPill({ opening, threshold }: { opening: Opening; threshold: number }) {
  const t = useT('model')
  if (opening.origin === 'advisor') return <Pill tone="success">{t('originAdvisor')}</Pill>
  return isUncertain(opening, threshold) ? <Pill tone="warning">{t('originAiReview')}</Pill> : <Pill>{t('originAi')}</Pill>
}

export function OpeningsTab({ model, edit, findings, threshold, photos, selection, onSelect, onAdd, onDuplicate, onRemove }: TabProps & {
  threshold: number
  photos: Photo[]
  selection: string | null
  onSelect: (id: string | null) => void
  onAdd: (kind: OpeningKind) => void
  onDuplicate: (id: string) => void
  onRemove: (id: string) => void
}) {
  const t = useT('model')
  const te = useT('enums')
  const f = useUnits()
  const selected = model.openings.find((o) => o.id === selection) ?? null
  const canAdd = freeWalls(model).length > 0
  const hasError = (id: string) => findings.some((finding) => finding.element === id && finding.severity === 'error')

  // A selection made in the 3D view brings its row into sight.
  const selectedRow = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [selection])

  const addMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={!canAdd} data-testid="opening-add">
          <PlusIcon data-icon="inline-start" />
          {t('addOpening')}
          <ChevronDownIcon data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {OPENING_KINDS.map((kind) => (
          <DropdownMenuItem key={kind} onSelect={() => onAdd(kind)} data-testid={`opening-add-${kind}`}>
            {te.dyn(`openingKind.${kind}`)}
            {kind === 'window' && <Keys keys="a" className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <>
      <ElementFindings findings={findings} elements={['openings']} />
      {!canAdd && <Notice tone="neutral">{t('noFreeWalls')}</Notice>}
      {model.openings.length === 0 ? (
        <EmptyState icon={DoorOpenIcon} title={t('openingsEmptyTitle')} description={t('openingsEmptyText')}>
          {addMenu}
        </EmptyState>
      ) : (
        <Section title={t.n('openingsCount', model.openings.length)} actions={addMenu} flush>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t('opening')}</TableHead>
                <TableHead>{t('wall')}</TableHead>
                <TableHead className="text-right">{t('widthByHeight')}</TableHead>
                <TableHead className="pr-4">{t('origin')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {model.openings.map((o) => {
                const active = o.id === selection
                return (
                  <TableRow
                    key={o.id}
                    ref={active ? selectedRow : undefined}
                    tabIndex={0}
                    aria-selected={active}
                    data-state={active ? 'selected' : undefined}
                    data-testid={`opening-row-${o.id}`}
                    className={cn('cursor-pointer outline-none focus-visible:bg-muted/70', active && 'bg-primary/8 hover:bg-primary/10')}
                    onClick={() => onSelect(o.id)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return
                      e.preventDefault()
                      onSelect(o.id)
                    }}
                  >
                    <TableCell className="pl-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-medium">{o.id}</span>
                        {te.dyn(`openingKind.${o.kind}`)}
                        {hasError(o.id) && <CircleAlertIcon className="size-3.5 text-destructive" aria-label={t('hasErrors')} />}
                      </span>
                    </TableCell>
                    <TableCell>{o.wall}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {f.num(f.toUser.length(o.widthM), 2)} × {f.length(o.heightM, 2)}
                    </TableCell>
                    <TableCell className="pr-4">
                      <OriginPill opening={o} threshold={threshold} />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Section>
      )}
      {selected ? (
        <OpeningForm key={selected.id} opening={selected} model={model} edit={edit} findings={findings} threshold={threshold} photos={photos} onDuplicate={() => onDuplicate(selected.id)} onRemove={() => onRemove(selected.id)} />
      ) : (
        model.openings.length > 0 && <p className="text-center text-xs text-muted-foreground">{t('selectOpeningHint')}</p>
      )}
    </>
  )
}
