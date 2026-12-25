// The master list: one row per turbine model, opening its detail panel.

import { cn } from 'cn'
import { ChevronRightIcon } from 'lucide-react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { Pill } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { TurbineModel } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { CurveSpark } from './CurveChart'
import { flexNum, maxFlow, sortCurve } from './model'
import { PriceWithLabor } from './pricing'

export function TurbineTable({ turbines, currency, selectedId, onOpen }: { turbines: TurbineModel[]; currency: string; selectedId: string | null; onOpen: (turbine: TurbineModel) => void }) {
  const t = useT('catalog')
  const tc = useT('common')
  const f = useUnits()
  return (
    <div className="rounded-xl border bg-card" data-testid="catalog-models">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t('model')}</TableHead>
            <TableHead className="text-right">{t('throatCm')}</TableHead>
            <TableHead>{t('curve')}</TableHead>
            <TableHead className="text-right">{t('maxFlow')}</TableHead>
            <TableHead className="text-right">{t('factorShort')}</TableHead>
            <TableHead className="text-right">{tc('price')}</TableHead>
            <TableHead>{tc('status')}</TableHead>
            <TableHead className="w-8 pr-4" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {turbines.map((m) => (
            <TableRow key={m.id} data-testid={`turbine-row-${m.id}`} data-state={m.id === selectedId ? 'selected' : undefined} className={cn('cursor-pointer', !m.active && 'text-muted-foreground')} onClick={() => onOpen(m)}>
              <TableCell className="pl-4">
                {/* The click bubbles to the row; the button makes the row reachable by keyboard. */}
                <button type="button" className="rounded-sm text-left font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                  {m.name}
                </button>
                <div className="text-xs text-muted-foreground">{[t('nominalInches', { value: flexNum(f, m.nominalDiameterIn, 1) }), m.material].filter(Boolean).join(' · ')}</div>
              </TableCell>
              <TableCell className="text-right tabular-nums">{flexNum(f, m.throatCm, 1)}</TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <CurveSpark curve={sortCurve(m.curve)} className={cn(!m.active && 'opacity-50')} />
                  {m.curveProvisional ? (
                    <Pill tone="warning" title={t('curveProvisionalHint')}>
                      {t('provisional')}
                    </Pill>
                  ) : (
                    <span className="text-xs text-muted-foreground">{t('curveVersionShort', { version: m.curveVersion || '—' })}</span>
                  )}
                </div>
              </TableCell>
              <TableCell className="text-right tabular-nums">{f.num(maxFlow(m.curve))}</TableCell>
              <TableCell className="text-right tabular-nums">{f.num(m.correctionFactor, 2)}</TableCell>
              <TableCell className="text-right tabular-nums"><PriceWithLabor price={m.price} includesLabor={m.includesLabor} laborPrice={m.laborPrice} currency={currency} /></TableCell>
              <TableCell>
                <Pill tone={m.active ? 'success' : 'neutral'} title={m.active ? undefined : t('withdrawnHint')}>
                  {m.active ? tc('active') : t('withdrawn')}
                </Pill>
              </TableCell>
              <TableCell className="pr-4">
                <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
