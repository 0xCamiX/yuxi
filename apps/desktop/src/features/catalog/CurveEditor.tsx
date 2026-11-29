// Editable table of curve points (wind at turbine height -> free-delivery
// flow). Rows keep the order they were typed in; the chart next to it shows
// them sorted, and so does the saved curve.

import { ArrowDownNarrowWideIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { IconButton, NumberField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { CurvePoint } from '@yuxi/ui/lib/types'
import { isSorted, sortCurve } from './model'

export function CurveEditor({ curve, onChange, disabled, onFocusPoint }: {
  curve: CurvePoint[]
  onChange: (curve: CurvePoint[]) => void
  disabled?: boolean
  /** Index of the row being edited, so the chart can mark its point. */
  onFocusPoint?: (index: number | null) => void
}) {
  const t = useT('catalog')
  const setPoint = (index: number, patch: Partial<CurvePoint>) => onChange(curve.map((p, i) => (i === index ? { ...p, ...patch } : p)))
  const add = () => {
    const last = sortCurve(curve).at(-1)
    onChange([...curve, { windKmh: (last?.windKmh ?? 0) + 5, flowM3h: last?.flowM3h ?? 0 }])
  }
  const tooFew = curve.length <= 2

  return (
    <div className="flex flex-col gap-2">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-8 text-xs text-muted-foreground">{t('curveWind')}</TableHead>
            <TableHead className="h-8 text-xs text-muted-foreground">{t('curveFlow')}</TableHead>
            {!disabled && <TableHead className="h-8 w-8" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {curve.map((p, i) => (
            <TableRow key={i} className="border-0 hover:bg-transparent" onFocus={() => onFocusPoint?.(i)} onBlur={() => onFocusPoint?.(null)}>
              <TableCell className="py-1 pl-0">
                <NumberField value={p.windKmh} min={0} decimals={1} disabled={disabled} aria-label={t('curveWindRow', { row: i + 1 })} onChange={(v) => v !== null && setPoint(i, { windKmh: v })} />
              </TableCell>
              <TableCell className="py-1">
                <NumberField value={p.flowM3h} min={0} decimals={0} step={10} disabled={disabled} aria-label={t('curveFlowRow', { row: i + 1 })} onChange={(v) => v !== null && setPoint(i, { flowM3h: v })} />
              </TableCell>
              {!disabled && (
                <TableCell className="py-1 pr-0">
                  <IconButton icon={Trash2Icon} label={tooFew ? t('curveNeedsTwo') : t('curveRemovePoint')} disabled={tooFew} onClick={() => onChange(curve.filter((_, j) => j !== i))} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={add} data-testid="curve-add-point">
            <PlusIcon />
            {t('curveAddPoint')}
          </Button>
          <Button variant="ghost" size="sm" disabled={isSorted(curve)} onClick={() => onChange(sortCurve(curve))}>
            <ArrowDownNarrowWideIcon />
            {t('curveSort')}
          </Button>
        </div>
      )}
      <p className="text-xs leading-snug text-muted-foreground">{t('curveHint')}</p>
    </div>
  )
}
