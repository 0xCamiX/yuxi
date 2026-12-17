// Where the air enters and leaves: one row per opening, turbine group,
// existing ventilation element or ceiling connection.

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { usePathLabel } from '@yuxi/ui/features/simulation/labels'
import { useT } from '@yuxi/ui/i18n'
import type { PathResult } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'

/** Flows under this are numerical noise, not air. */
const MIN_FLOW_M3H = 0.5

export function FlowPathsTable({ paths }: { paths: PathResult[] }) {
  const t = useT('simulation')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const label = usePathLabel()
  const flow = (m3h: number) => (m3h > MIN_FLOW_M3H ? f.num(f.toUser.flow(m3h), 0) : tc('emptyValue'))

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('colElement')}</TableHead>
          <TableHead className="text-right">{t('colInflow', { unit: f.symbol.flow })}</TableHead>
          <TableHead className="text-right">{t('colOutflow', { unit: f.symbol.flow })}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {paths.map((p) => {
          const closed = p.effectiveAreaM2 === 0 && p.kind === 'opening'
          // A supply fan forces its flow: it has no effective area to show.
          const area = p.kind === 'supply_fan' ? null : closed ? t('pathClosed') : t('pathArea', { area: f.area(p.effectiveAreaM2, 2) })
          const detail = [p.kind === 'ceiling' ? null : te.dyn(`pathKind.${p.kind}`), area, t('pathHeight', { height: f.length(p.heightM, 1) })]
          return (
            <TableRow key={`${p.kind}-${p.id}`}>
              <TableCell className="whitespace-normal">
                <span className="font-medium">{label(p)}</span>
                <span className="block text-xs text-muted-foreground">{detail.filter(Boolean).join(' · ')}</span>
              </TableCell>
              <TableCell className="text-right tabular-nums">{flow(p.inflowM3h)}</TableCell>
              <TableCell className="text-right tabular-nums">{flow(p.outflowM3h)}</TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
