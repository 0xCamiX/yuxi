// The year at the site, month by month, split into day and night: the day
// drives the design scenarios, the night shows what cooling is available.

import { cn } from 'cn'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { Pill } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { compassPoint, monthName } from '@yuxi/ui/lib/format'
import type { ClimateMonth } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { capitalize } from './scenario-label'

const NUM = 'text-right tabular-nums'
const NIGHT = 'border-l'

export function MonthlyTable({ months, scenarioMonth }: {
  months: ClimateMonth[]
  /** The month the generated scenarios come from. */
  scenarioMonth: number | null
}) {
  const t = useT('climate')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const wind = (kmh: number) => f.num(f.toUser.wind(kmh), 1)
  const temp = (c: number) => f.num(f.toUser.temp(c), 1)
  const units = { wind: f.symbol.wind, temp: f.symbol.temp }

  return (
    <div className="overflow-hidden rounded-lg border" data-testid="climate-months">
      <Table aria-label={t('monthlyCaption')}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead rowSpan={2} className="align-bottom">
              {t('colMonth')}
            </TableHead>
            <TableHead colSpan={7} className="h-8 text-center text-xs text-muted-foreground">
              {tc('day')}
            </TableHead>
            <TableHead colSpan={4} className={cn('h-8 text-center text-xs text-muted-foreground', NIGHT)}>
              {tc('night')}
            </TableHead>
          </TableRow>
          <TableRow className="hover:bg-transparent [&>th]:h-auto [&>th]:py-1.5 [&>th]:align-bottom [&>th]:text-xs [&>th]:leading-tight [&>th]:font-medium [&>th]:whitespace-normal [&>th]:text-muted-foreground">
            <TableHead className={NUM}>{t('colMeanWind', { unit: units.wind })}</TableHead>
            <TableHead className={NUM}>{t('colHighWind', { unit: units.wind })}</TableHead>
            <TableHead>{t('colWindFrom')}</TableHead>
            <TableHead className={NUM}>{t('colMaxTemp', { unit: units.temp })}</TableHead>
            <TableHead className={NUM}>{t('colMeanTemp', { unit: units.temp })}</TableHead>
            <TableHead className={NUM}>{t('colSolar')}</TableHead>
            <TableHead className={NUM}>{t('colHumidity')}</TableHead>
            <TableHead className={cn(NUM, NIGHT)}>{t('colMeanWind', { unit: units.wind })}</TableHead>
            <TableHead className={NUM}>{t('colMinTemp', { unit: units.temp })}</TableHead>
            <TableHead className={NUM}>{t('colMeanTemp', { unit: units.temp })}</TableHead>
            <TableHead className={NUM}>{t('colHumidity')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {months.map(({ month, day, night }) => (
            <TableRow key={month} data-state={month === scenarioMonth ? 'selected' : undefined} data-month={month}>
              <TableCell className="font-medium">
                <span className="flex items-center gap-2">
                  {capitalize(monthName(month, t.locale))}
                  {month === scenarioMonth && <Pill tone="accent">{t('scenarioMonth')}</Pill>}
                </span>
              </TableCell>
              <TableCell className={NUM}>{wind(day.meanWindKmh)}</TableCell>
              <TableCell className={NUM}>{wind(day.p90WindKmh)}</TableCell>
              <TableCell title={`${f.num(day.windDirectionDeg)}${tc('degrees')}`}>{capitalize(te.dyn(`compass.${compassPoint(day.windDirectionDeg)}`))}</TableCell>
              <TableCell className={NUM}>{temp(day.extremeTempC)}</TableCell>
              <TableCell className={NUM}>{temp(day.meanTempC)}</TableCell>
              <TableCell className={NUM}>{f.num(day.solarRadiationWm2)}</TableCell>
              <TableCell className={NUM}>{f.num(day.humidityPct)}</TableCell>
              <TableCell className={cn(NUM, NIGHT)}>{wind(night.meanWindKmh)}</TableCell>
              <TableCell className={NUM}>{temp(night.extremeTempC)}</TableCell>
              <TableCell className={NUM}>{temp(night.meanTempC)}</TableCell>
              <TableCell className={NUM}>{f.num(night.humidityPct)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
