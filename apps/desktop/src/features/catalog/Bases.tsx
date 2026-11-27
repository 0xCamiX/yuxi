// Bases by roofing type: the table everyone can read and the dialog an admin
// edits them with. The proposal picks the base from the roof material and the
// turbine's throat.

import { useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { LayersIcon, PencilIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { CheckboxField, EmptyState, Field, FieldGrid, IconButton, NumberField, Pill, Spinner, SwitchField, TextAreaField, TextField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { isMac } from '@yuxi/ui/lib/keys'
import type { TurbineBase } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { useCatalog } from '@/stores/catalog'
import { useSession } from '@/stores/session'
import { ROOF_MATERIALS, flexNum } from './model'

export function BasesTable({ bases, currency, onEdit, children }: { bases: TurbineBase[]; currency: string; onEdit?: (base: TurbineBase) => void; children?: ReactNode }) {
  const t = useT('catalog')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  if (bases.length === 0) {
    return (
      <EmptyState icon={LayersIcon} title={t('basesEmptyTitle')} description={t('basesEmptyText')}>
        {children}
      </EmptyState>
    )
  }
  return (
    <div className="rounded-xl border bg-card" data-testid="catalog-bases">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{tc('name')}</TableHead>
            <TableHead>{t('baseRoofing')}</TableHead>
            <TableHead className="text-right">{t('throatCm')}</TableHead>
            <TableHead className="text-right">{tc('price')}</TableHead>
            <TableHead>{t('baseNote')}</TableHead>
            <TableHead>{tc('status')}</TableHead>
            {onEdit && <TableHead className="w-10 pr-4" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {bases.map((base) => (
            <TableRow key={base.id} className={cn(!base.active && 'text-muted-foreground')}>
              <TableCell className="pl-4 font-medium">{base.name}</TableCell>
              <TableCell className="max-w-64 whitespace-normal">{base.roofMaterials.map((m) => te.dyn(`roofMaterial.${m}`)).join(', ')}</TableCell>
              <TableCell className="text-right tabular-nums">{base.throatCm === null ? t('baseAdjustable') : flexNum(f, base.throatCm, 1)}</TableCell>
              <TableCell className="text-right tabular-nums">{base.price === null ? <span className="text-muted-foreground">{tc('toBeDefined')}</span> : f.money(base.price, currency)}</TableCell>
              <TableCell className="max-w-80 min-w-48 whitespace-normal text-muted-foreground">{base.note}</TableCell>
              <TableCell>
                <Pill tone={base.active ? 'success' : 'neutral'}>{base.active ? tc('active') : t('withdrawn')}</Pill>
              </TableCell>
              {onEdit && (
                <TableCell className="pr-4">
                  <IconButton icon={PencilIcon} label={t('editBase')} onClick={() => onEdit(base)} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export function BaseDialog({ initial, open, onClose }: { initial: TurbineBase; open: boolean; onClose: () => void }) {
  const t = useT('catalog')
  const tc = useT('common')
  const te = useT('enums')
  const currency = useCatalogCurrency()
  const reload = useCatalog((s) => s.reload)
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<TurbineBase>) => setDraft((d) => ({ ...d, ...patch }))
  // Kept in the catalog's order whatever the order of the clicks.
  const toggle = (material: TurbineBase['roofMaterials'][number], on: boolean) => set({ roofMaterials: ROOF_MATERIALS.filter((m) => (m === material ? on : draft.roofMaterials.includes(m))) })
  const ready = draft.name.trim() !== '' && draft.roofMaterials.length > 0

  const save = async () => {
    if (!ready || busy) return
    setBusy(true)
    const saved = await attempt(() => call('base_save', { base: { ...draft, name: draft.name.trim(), note: draft.note.trim() } }), { success: t('baseSaved') })
    if (saved) {
      await reload()
      onClose()
    }
    setBusy(false)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        className="sm:max-w-lg"
        data-testid="base-dialog"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (isMac ? e.metaKey : e.ctrlKey)) {
            e.preventDefault()
            save()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{draft.id ? t('editBase') : t('newBase')}</DialogTitle>
          <DialogDescription>{t('basesHint')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Field label={tc('name')}>
            <TextField value={draft.name} onChange={(name) => set({ name })} autoFocus={draft.id === ''} />
          </Field>
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t('baseRoofingLabel')}</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ROOF_MATERIALS.map((m) => (
                <CheckboxField key={m} label={te.dyn(`roofMaterial.${m}`)} checked={draft.roofMaterials.includes(m)} onChange={(on) => toggle(m, on)} />
              ))}
            </div>
            {draft.roofMaterials.length === 0 && <span className="text-xs text-destructive">{t('baseRoofingRequired')}</span>}
          </div>
          <FieldGrid>
            <Field label={t('throat')} hint={t('baseThroatHint')}>
              <NumberField value={draft.throatCm} min={1} decimals={1} optional unit={t('unitCm')} placeholder={t('baseAdjustable')} onChange={(throatCm) => set({ throatCm })} />
            </Field>
            <Field label={tc('price')} hint={t('priceHint')}>
              <NumberField value={draft.price} min={0} decimals={2} optional unit={currency} placeholder={tc('toBeDefined')} onChange={(price) => set({ price })} />
            </Field>
          </FieldGrid>
          <Field label={t('baseNoteLabel')} hint={t('baseNoteHint')}>
            <TextAreaField value={draft.note} onChange={(note) => set({ note })} rows={2} />
          </Field>
          <SwitchField checked={draft.active} onChange={(active) => set({ active })} label={t('baseActiveLabel')} description={t('activeHint')} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Tip label={tc('save')} keys="mod+enter">
            <Button onClick={save} disabled={busy || !ready} data-testid="base-save">
              {busy && <Spinner />}
              {tc('save')}
            </Button>
          </Tip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Currency of catalog prices: the organization's, from the session. */
export function useCatalogCurrency(): string {
  return useSession((s) => s.info?.currency ?? 'USD')
}
