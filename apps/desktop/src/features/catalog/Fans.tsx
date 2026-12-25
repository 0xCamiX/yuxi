// Wall fans that blow air in: the table everyone can read and the dialog to
// keep them. A fan is entered by the curve of its data sheet (flow against
// static pressure); the engine finds where it meets the building. Engineers
// keep the curves; prices and withdrawals belong to the admin, as with turbines.

import { useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { FanIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, Field, FieldGrid, IconButton, Notice, NumberField, Pill, QuantityField, Spinner, SwitchField, TextAreaField, TextField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { isMac } from '@yuxi/ui/lib/keys'
import type { FanCurvePoint, FanModel } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { useCatalog } from '@/stores/catalog'
import { useCatalogCurrency } from './Bases'
import { LaborFields, PriceWithLabor } from './pricing'

export function newFan(): FanModel {
  return {
    id: '',
    name: '',
    diameterCm: 60,
    curve: [
      { pressurePa: 0, flowM3h: 9000 },
      { pressurePa: 60, flowM3h: 6000 },
    ],
    curveProvisional: false,
    powerW: null,
    price: null,
    includesLabor: false,
    laborPrice: null,
    note: '',
    active: true,
  }
}

/** The rule the core applies: first point at 0 Pa with some flow, pressures rising, flow never rising. */
export function validCurve(curve: FanCurvePoint[]): boolean {
  const sorted = [...curve].sort((a, b) => a.pressurePa - b.pressurePa)
  return (
    sorted.length >= 2 &&
    sorted[0].pressurePa === 0 &&
    sorted[0].flowM3h > 0 &&
    sorted.every((p, i) => p.flowM3h >= 0 && (i === 0 || (p.pressurePa > sorted[i - 1].pressurePa && p.flowM3h <= sorted[i - 1].flowM3h)))
  )
}

export function FansTable({ fans, currency, onEdit, children }: { fans: FanModel[]; currency: string; onEdit?: (fan: FanModel) => void; children?: ReactNode }) {
  const t = useT('catalog')
  const tc = useT('common')
  const f = useUnits()
  if (fans.length === 0) {
    return (
      <EmptyState icon={FanIcon} title={t('fansEmptyTitle')} description={t('fansEmptyText')}>
        {children}
      </EmptyState>
    )
  }
  return (
    <div className="rounded-xl border bg-card" data-testid="catalog-fans">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{tc('name')}</TableHead>
            <TableHead className="text-right">{t('fanDiameter')}</TableHead>
            <TableHead className="text-right">{t('fanRated')}</TableHead>
            <TableHead>{t('fanCurve')}</TableHead>
            <TableHead className="text-right">{tc('price')}</TableHead>
            <TableHead>{tc('status')}</TableHead>
            {onEdit && <TableHead className="w-10 pr-4" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {fans.map((fan) => {
            const last = fan.curve.at(-1)
            return (
              <TableRow key={fan.id} className={cn(!fan.active && 'text-muted-foreground')} data-testid={`catalog-fan-${fan.id}`}>
                <TableCell className="pl-4 font-medium whitespace-normal">
                  {fan.name}
                  {fan.note && <span className="block text-xs font-normal text-muted-foreground">{fan.note}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{f.num(fan.diameterCm, 0)} cm</TableCell>
                <TableCell className="text-right tabular-nums">{f.flow(fan.curve[0]?.flowM3h)}</TableCell>
                <TableCell className="whitespace-normal">
                  {last && t('fanShutoff', { flow: f.flow(last.flowM3h), pressure: f.num(last.pressurePa, 0) })}
                  {fan.curveProvisional && <span className="block text-xs text-warning">{t('fanCurveProvisionalLabel')}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums"><PriceWithLabor price={fan.price} includesLabor={fan.includesLabor} laborPrice={fan.laborPrice} currency={currency} /></TableCell>
                <TableCell>
                  <Pill tone={fan.active ? 'success' : 'neutral'}>{fan.active ? tc('active') : t('withdrawn')}</Pill>
                </TableCell>
                {onEdit && (
                  <TableCell className="pr-4">
                    <IconButton icon={PencilIcon} label={t('editFan')} onClick={() => onEdit(fan)} />
                  </TableCell>
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

export function FanDialog({ initial, open, isAdmin, onClose }: { initial: FanModel; open: boolean; isAdmin: boolean; onClose: () => void }) {
  const t = useT('catalog')
  const tc = useT('common')
  const f = useUnits()
  const currency = useCatalogCurrency()
  const reload = useCatalog((s) => s.reload)
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<FanModel>) => setDraft((d) => ({ ...d, ...patch }))
  const setPoint = (index: number, patch: Partial<FanCurvePoint>) => set({ curve: draft.curve.map((p, i) => (i === index ? { ...p, ...patch } : p)) })
  const curveOk = validCurve(draft.curve)
  const ready = draft.name.trim() !== '' && draft.diameterCm > 0 && curveOk

  const save = async () => {
    if (!ready || busy) return
    setBusy(true)
    const fan = { ...draft, name: draft.name.trim(), note: draft.note.trim(), curve: [...draft.curve].sort((a, b) => a.pressurePa - b.pressurePa) }
    const saved = await attempt(() => call('fan_save', { fan }), { success: t('fanSaved') })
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
        data-testid="fan-dialog"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (isMac ? e.metaKey : e.ctrlKey)) {
            e.preventDefault()
            save()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{draft.id ? t('editFan') : t('newFan')}</DialogTitle>
          <DialogDescription>{t('fansHint')}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto pr-1">
          <Field label={tc('name')}>
            <TextField value={draft.name} onChange={(name) => set({ name })} autoFocus={draft.id === ''} />
          </Field>
          <FieldGrid>
            <Field label={t('fanDiameter')}>
              <NumberField value={draft.diameterCm} min={20} max={200} decimals={0} unit="cm" onChange={(v) => v !== null && set({ diameterCm: v })} />
            </Field>
            <Field label={t('fanPower')}>
              <NumberField value={draft.powerW} min={0} decimals={0} optional unit="W" placeholder={tc('toBeDefined')} onChange={(powerW) => set({ powerW })} />
            </Field>
            <Field label={tc('price')} hint={isAdmin ? t('priceHint') : t('fansReadOnly')}>
              <NumberField value={draft.price} min={0} decimals={2} optional unit={currency} placeholder={tc('toBeDefined')} disabled={!isAdmin} onChange={(price) => set({ price })} />
            </Field>
          </FieldGrid>
          <LaborFields
            included={draft.includesLabor}
            price={draft.laborPrice}
            currency={currency}
            disabled={!isAdmin}
            onChange={(labor) => set({ includesLabor: labor.includesLabor ?? draft.includesLabor, laborPrice: labor.price === undefined ? draft.laborPrice : labor.price })}
          />
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t('fanCurve')}</span>
            <p className="text-xs leading-snug text-muted-foreground">{t('fanCurveText')}</p>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-8 text-xs text-muted-foreground">{t('fanCurvePressure')}</TableHead>
                  <TableHead className="h-8 text-xs text-muted-foreground">{t('fanCurveFlow', { unit: f.symbol.flow })}</TableHead>
                  <TableHead className="h-8 w-8" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {draft.curve.map((p, i) => (
                  <TableRow key={i} className="border-0 hover:bg-transparent">
                    <TableCell className="py-1 pl-0">
                      <NumberField value={p.pressurePa} min={0} max={1000} decimals={0} unit="Pa" aria-label={t('fanCurvePressureRow', { row: i + 1 })} onChange={(v) => v !== null && setPoint(i, { pressurePa: v })} />
                    </TableCell>
                    <TableCell className="py-1">
                      <QuantityField quantity="flow" bare value={p.flowM3h} min={0} max={500000} aria-label={t('fanCurveFlowRow', { row: i + 1 })} onChange={(v) => v !== null && setPoint(i, { flowM3h: v })} />
                    </TableCell>
                    <TableCell className="py-1 pr-0">
                      <IconButton icon={Trash2Icon} label={draft.curve.length <= 2 ? t('curveNeedsTwo') : t('curveRemovePoint')} disabled={draft.curve.length <= 2} onClick={() => set({ curve: draft.curve.filter((_, j) => j !== i) })} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              data-testid="fan-curve-add"
              onClick={() => {
                const last = [...draft.curve].sort((a, b) => a.pressurePa - b.pressurePa).at(-1)
                set({ curve: [...draft.curve, { pressurePa: (last?.pressurePa ?? 0) + 30, flowM3h: Math.round((last?.flowM3h ?? 0) * 0.7) }] })
              }}
            >
              <PlusIcon />
              {t('fanCurveAdd')}
            </Button>
            {!curveOk && <Notice tone="warning">{t('fanCurveInvalid')}</Notice>}
          </div>
          <SwitchField checked={draft.curveProvisional} onChange={(curveProvisional) => set({ curveProvisional })} label={t('fanCurveProvisionalLabel')} description={t('fanCurveProvisionalHint')} />
          <Field label={t('fanNoteLabel')}>
            <TextAreaField value={draft.note} onChange={(note) => set({ note })} rows={2} />
          </Field>
          <SwitchField checked={draft.active} disabled={!isAdmin} onChange={(active) => set({ active })} label={t('fanActiveLabel')} description={isAdmin ? t('activeHint') : t('fansReadOnly')} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Tip label={tc('save')} keys="mod+enter">
            <Button onClick={save} disabled={busy || !ready} data-testid="fan-save">
              {busy && <Spinner />}
              {tc('save')}
            </Button>
          </Tip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
