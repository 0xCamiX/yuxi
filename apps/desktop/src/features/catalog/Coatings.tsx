// Roof coatings (thermal paint): the table everyone can read and the dialog an
// admin edits them with. A coating is entered by what was measured in its
// field test; the core derives how much sun the painted roof absorbs.

import { useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { PaintRollerIcon, PencilIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, Field, FieldGrid, IconButton, NumberField, Pill, SelectField, Spinner, SwitchField, TextAreaField, TextField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { isMac } from '@yuxi/ui/lib/keys'
import type { ColorTone, RoofCoating } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { useCatalog } from '@/stores/catalog'
import { useCatalogCurrency } from './Bases'
import { ROOF_MATERIALS } from './model'
import { LaborFields, PriceWithLabor } from './pricing'

const TONES: ColorTone[] = ['light', 'medium', 'dark']
/** Ranges the core accepts for a field test. */
const REDUCTION_C: [number, number] = [1, 60]
const TEST_SOLAR_WM2: [number, number] = [300, 1200]

export function newCoating(): RoofCoating {
  return { id: '', name: '', surfaceReductionC: 30, testMaterial: 'fiber_cement', testTone: 'dark', testSolarWm2: 800, testSite: '', pricePerM2: null, includesLabor: false, laborPricePerM2: null, note: '', active: true }
}

export function CoatingsTable({ coatings, absorptance, currency, onEdit, children }: {
  coatings: RoofCoating[]
  /** Share of the sun each coating leaves the roof absorbing, by coating id. */
  absorptance: Record<string, number>
  currency: string
  onEdit?: (coating: RoofCoating) => void
  children?: ReactNode
}) {
  const t = useT('catalog')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  if (coatings.length === 0) {
    return (
      <EmptyState icon={PaintRollerIcon} title={t('coatingsEmptyTitle')} description={t('coatingsEmptyText')}>
        {children}
      </EmptyState>
    )
  }
  return (
    <div className="rounded-xl border bg-card" data-testid="catalog-coatings">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{tc('name')}</TableHead>
            <TableHead>{t('coatingTest')}</TableHead>
            <TableHead className="text-right">{t('coatingAbsorbs')}</TableHead>
            <TableHead className="text-right">{t('coatingPrice')}</TableHead>
            <TableHead>{tc('status')}</TableHead>
            {onEdit && <TableHead className="w-10 pr-4" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {coatings.map((coating) => (
            <TableRow key={coating.id} className={cn(!coating.active && 'text-muted-foreground')}>
              <TableCell className="pl-4 font-medium whitespace-normal">
                {coating.name}
                {coating.note && <span className="block text-xs font-normal text-muted-foreground">{coating.note}</span>}
              </TableCell>
              <TableCell className="max-w-80 whitespace-normal">
                {t('coatingTestLine', { reduction: f.tempDelta(coating.surfaceReductionC, 0), material: te.dyn(`roofMaterial.${coating.testMaterial}`).toLowerCase(), tone: te.dyn(`tone.${coating.testTone}`).toLowerCase() })}
                <span className="block text-xs text-muted-foreground">{[coating.testSite.trim(), `${f.num(coating.testSolarWm2, 0)} ${t('unitWm2')}`].filter(Boolean).join(' · ')}</span>
              </TableCell>
              <TableCell className="text-right tabular-nums">{absorptance[coating.id] === undefined ? tc('emptyValue') : `${f.num(absorptance[coating.id] * 100, 0)} %`}</TableCell>
              <TableCell className="text-right tabular-nums"><PriceWithLabor price={coating.pricePerM2} includesLabor={coating.includesLabor} laborPrice={coating.laborPricePerM2} currency={currency} /></TableCell>
              <TableCell>
                <Pill tone={coating.active ? 'success' : 'neutral'}>{coating.active ? tc('active') : t('withdrawn')}</Pill>
              </TableCell>
              {onEdit && (
                <TableCell className="pr-4">
                  <IconButton icon={PencilIcon} label={t('editCoating')} onClick={() => onEdit(coating)} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export function CoatingDialog({ initial, open, onClose }: { initial: RoofCoating; open: boolean; onClose: () => void }) {
  const t = useT('catalog')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const currency = useCatalogCurrency()
  const reload = useCatalog((s) => s.reload)
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<RoofCoating>) => setDraft((d) => ({ ...d, ...patch }))
  const ready = draft.name.trim() !== ''
  // A temperature difference: scaled for °F, never shifted.
  const scale = f.units.temperature === 'f' ? 9 / 5 : 1

  const save = async () => {
    if (!ready || busy) return
    setBusy(true)
    const saved = await attempt(() => call('coating_save', { coating: { ...draft, name: draft.name.trim(), testSite: draft.testSite.trim(), note: draft.note.trim() } }), { success: t('coatingSaved') })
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
        data-testid="coating-dialog"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (isMac ? e.metaKey : e.ctrlKey)) {
            e.preventDefault()
            save()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{draft.id ? t('editCoating') : t('newCoating')}</DialogTitle>
          <DialogDescription>{t('coatingsHint')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Field label={tc('name')}>
            <TextField value={draft.name} onChange={(name) => set({ name })} autoFocus={draft.id === ''} />
          </Field>
          <FieldGrid>
            <Field label={t('coatingReduction')} hint={t('coatingReductionHint')}>
              <NumberField
                value={draft.surfaceReductionC * scale}
                min={REDUCTION_C[0] * scale}
                max={REDUCTION_C[1] * scale}
                decimals={1}
                unit={f.symbol.temp}
                onChange={(v) => v !== null && set({ surfaceReductionC: v / scale })}
              />
            </Field>
            <Field label={t('coatingPrice')} hint={t('priceHint')}>
              <NumberField value={draft.pricePerM2} min={0} decimals={2} optional unit={currency} placeholder={tc('toBeDefined')} onChange={(pricePerM2) => set({ pricePerM2 })} />
            </Field>
          </FieldGrid>
          <LaborFields
            perArea
            included={draft.includesLabor}
            price={draft.laborPricePerM2}
            currency={currency}
            onChange={(labor) => set({ includesLabor: labor.includesLabor ?? draft.includesLabor, laborPricePerM2: labor.price === undefined ? draft.laborPricePerM2 : labor.price })}
          />
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t('coatingTest')}</span>
            <p className="text-xs leading-snug text-muted-foreground">{t('coatingTestText')}</p>
            <FieldGrid>
              <Field label={t('coatingTestSite')}>
                <TextField value={draft.testSite} onChange={(testSite) => set({ testSite })} />
              </Field>
              <Field label={t('coatingTestMaterial')}>
                <SelectField value={draft.testMaterial} options={ROOF_MATERIALS.map((m) => ({ value: m, label: te.dyn(`roofMaterial.${m}`) }))} onChange={(testMaterial) => set({ testMaterial })} />
              </Field>
              <Field label={t('coatingTestTone')} hint={t('coatingTestToneHint')}>
                <SelectField value={draft.testTone} options={TONES.map((tone) => ({ value: tone, label: te.dyn(`tone.${tone}`) }))} onChange={(testTone) => set({ testTone })} />
              </Field>
              <Field label={t('coatingTestSolar')} hint={t('coatingTestSolarHint')}>
                <NumberField value={draft.testSolarWm2} min={TEST_SOLAR_WM2[0]} max={TEST_SOLAR_WM2[1]} decimals={0} step={50} unit={t('unitWm2')} onChange={(v) => v !== null && set({ testSolarWm2: v })} />
              </Field>
            </FieldGrid>
          </div>
          <Field label={t('coatingNoteLabel')}>
            <TextAreaField value={draft.note} onChange={(note) => set({ note })} rows={2} />
          </Field>
          <SwitchField checked={draft.active} onChange={(active) => set({ active })} label={t('coatingActiveLabel')} description={t('activeHint')} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Tip label={tc('save')} keys="mod+enter">
            <Button onClick={save} disabled={busy || !ready} data-testid="coating-save">
              {busy && <Spinner />}
              {tc('save')}
            </Button>
          </Tip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
