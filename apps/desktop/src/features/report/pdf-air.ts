// Sections of the client report about the air: the volume to renew with what
// comes in, goes out and is missing, and the carbon footprint of moving it.
// A project installed in two phases shows phase 1 next to today and the
// complete proposal.

import type { StageAir } from '@yuxi/ui/lib/types'
import { isReversed, wholeDigits } from '@/features/air/figures'
import { MUTED, type Cell } from './pdf-kit'
import { lowerFirst, wording, type ReportContext } from './pdf-sections'

/** Power of a fan without a data sheet, per m³/h: `TYPICAL_FAN_W_PER_M3H` of the core. */
const FAN_W_PER_M3H = 550 / 9000

/** The stages the report compares, each with the name of its column. */
function stagesOf({ d, text }: ReportContext): [name: string, air: StageAir][] {
  const { t } = text
  const air = d.air
  if (!air) return []
  return [
    [t('pdfToday'), air.current],
    ...(air.first ? [[t('pdfPhaseFirst'), air.first] as [string, StageAir]] : []),
    ...(air.proposed ? [[t(air.first ? 'pdfPhaseComplete' : 'pdfWithTurbines'), air.proposed] as [string, StageAir]] : []),
  ]
}

const rightFrom = (first: number, count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [first + i, { halign: 'right' as const }]))
const bold = (content: string): Cell => ({ content, styles: { fontStyle: 'bold' } })

export function airSection(ctx: ReportContext) {
  const { d, sheet, design } = ctx
  const { t, f } = ctx.text
  const stages = stagesOf(ctx)
  if (!d.air || !design) return
  const { volumeM3, requiredFlowM3h, targetAch } = d.air.current
  const flow = (m3h: number) => f.num(f.toUser.flow(m3h), 0)
  const target = f.num(targetAch, wholeDigits(targetAch))

  sheet.heading(t('pdfAirTitle'), 78)
  sheet.paragraph(t('pdfAirIntro', { volume: f.volume(volumeM3), target, flow: f.flow(requiredFlowM3h), scenario: lowerFirst(wording(ctx).scenarioName(design)) }))
  const row = (label: string, value: (air: StageAir) => string, strong = false): Cell[] => [strong ? bold(label) : label, ...stages.map(([, air]) => (strong ? bold(value(air)) : value(air)))]
  /** A row that only says something when some stage moves air that way. */
  const flowRow = (label: string, value: (air: StageAir) => number): Cell[][] => (stages.some(([, air]) => value(air) >= 1) ? [row(label, (air) => flow(value(air)))] : [])
  sheet.table(
    [t('pdfColFlow', { unit: f.symbol.flow }), ...stages.map(([name]) => name)],
    [
      row(`${t('pdfAirVolume')} (${f.symbol.volume})`, (a) => f.num(f.toUser.volume(a.volumeM3), 0), true),
      row(t('pdfAirNeeded', { target }), (a) => flow(a.requiredFlowM3h), true),
      ...flowRow(t('pdfAirInOpenings'), (a) => a.openingsInM3h),
      ...flowRow(t('pdfAirInFans'), (a) => a.supplyInM3h),
      ...flowRow(t('pdfAirOutOpenings'), (a) => a.openingsOutM3h),
      ...flowRow(t('pdfAirOutFans'), (a) => a.exhaustOutM3h),
      ...flowRow(t('pdfAirOutExtractors'), (a) => a.extractorsOutM3h),
      ...(stages.some(([, a]) => isReversed(a)) ? [row(t('pdfAirReversed'), (a) => flow(a.extractorsInM3h))] : []),
      row(t('pdfAirFresh'), (a) => flow(a.freshAirM3h), true),
      row(t('pdfAirAch'), (a) => f.num(a.ach, 1), true),
      row(t('pdfAirMissing'), (a) => (a.missingFlowM3h > 0 ? flow(a.missingFlowM3h) : t('pdfAirNothingMissing')), true),
    ],
    rightFrom(1, stages.length),
  )
  if (stages.some(([, a]) => isReversed(a))) sheet.paragraph(t('pdfAirReversedNote'), { size: 8.5, color: MUTED })
}

export function footprintSection(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const stages = stagesOf(ctx)
  if (!d.air) return
  const today = d.air.current.energy
  const proposed = d.air.proposed?.energy ?? null
  const shown = proposed ?? today
  const kg = (v: number) => f.num(v, 0)
  const more = proposed ? proposed.co2eKgYear - today.co2eKgYear : 0

  sheet.heading(t('pdfFootprintTitle'), 66)
  const results = [
    shown.co2eKgYear > 0
      ? t(proposed ? 'pdfFootprintRuns' : 'pdfFootprintRunsToday', { kg: kg(shown.co2eKgYear), kwh: kg(shown.kwhYear) })
      : t(proposed ? 'pdfFootprintZero' : 'pdfFootprintZeroToday'),
    // Next to a footprint of zero today, the difference is the figure just given.
    today.co2eKgYear > 0 && Math.abs(more) >= 1 && t(more > 0 ? 'pdfFootprintMore' : 'pdfFootprintLess', { kg: kg(Math.abs(more)) }),
    shown.avoidedCo2eKgYear >= 1 && t('pdfFootprintAvoided', { flow: f.flow(shown.naturalFlowM3h), kg: kg(shown.avoidedCo2eKgYear) }),
    d.air.fansNeeded && t('pdfFootprintFansNeeded'),
    t('pdfFootprintPrinciple'),
  ]
  sheet.paragraph(results.filter(Boolean).join(' '))
  sheet.table(
    ['', ...stages.map(([name]) => name)],
    [
      [t('pdfFootprintPower'), ...stages.map(([, a]) => f.num(a.energy.powerW / 1000, 1))],
      [t('pdfFootprintKwh'), ...stages.map(([, a]) => kg(a.energy.kwhYear))],
      [bold(t('pdfFootprintKg')), ...stages.map(([, a]) => bold(kg(a.energy.co2eKgYear)))],
      [t('pdfFootprintNatural', { unit: f.symbol.flow }), ...stages.map(([, a]) => f.num(f.toUser.flow(a.energy.naturalFlowM3h), 0))],
      [t('pdfFootprintAvoidedKg'), ...stages.map(([, a]) => kg(a.energy.avoidedCo2eKgYear))],
    ],
    rightFrom(1, stages.length),
  )
  const power = { power: f.num(FAN_W_PER_M3H, 3) }
  const basis = [
    t('pdfFootprintBasis', { hours: f.num(d.air.hoursPerDay, wholeDigits(d.air.hoursPerDay)), days: f.num(d.air.daysPerWeek, wholeDigits(d.air.daysPerWeek)), factor: f.num(d.air.gridKgCo2ePerKwh, 3) }),
    stages.some(([, a]) => a.energy.estimated) && t('pdfFootprintEstimated', power),
    stages.some(([, a]) => a.energy.avoidedCo2eKgYear >= 1) && t('pdfFootprintAvoidedBasis', power),
  ]
  sheet.paragraph(basis.filter(Boolean).join(' '), { size: 8.5, color: MUTED })
}
