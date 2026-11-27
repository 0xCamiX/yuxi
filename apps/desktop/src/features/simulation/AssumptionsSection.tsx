// Coefficients and intermediate values the engine used for one result. Kept
// collapsed: the advisor rarely needs them, the engineer always can find them.

import { KeyValue, Section } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Catalog, Scenario, SimResult } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'

export function AssumptionsSection({ result, scenario, catalog }: { result: SimResult; scenario: Scenario | null; catalog: Catalog | null }) {
  const t = useT('simulation')
  const f = useUnits()
  const a = result.assumptions
  const pascals = (v: number) => t('valuePa', { value: f.num(v, 2) })
  const kilowatts = (v: number) => t('valueKw', { value: f.num(v, 1) })
  const turbineName = (id: string) => catalog?.turbines.find((x) => x.id === id)?.name ?? id

  const rows: [string, string][] = [
    [t('asRoofWind'), scenario ? t('asRoofWindValue', { roof: f.windMs(a.roofWindMs, 2), reference: f.wind(scenario.windKmh) }) : f.windMs(a.roofWindMs, 2)],
    [t('asTurbineWind'), f.windMs(a.turbineWindMs, 2)],
    [t('asDynamicPressure'), pascals(a.dynamicPressurePa)],
    [t('asWallCp'), Object.entries(a.wallCp).map(([wall, cp]) => `${wall}: ${f.num(cp, 2)}`).join(' · ')],
    [t('asDensity'), t('valueDensity', { outdoor: f.num(a.outdoorDensity, 3), indoor: f.num(a.indoorDensity, 3) })],
    [t('asOpeningCd'), f.num(a.openingCd, 2)],
    [t('asRoofU'), t('valueUValue', { value: f.num(a.roofUValue, 2) })],
    [t('asExteriorFilm'), t('valueUValue', { value: f.num(a.exteriorFilmCoefficient, 1) })],
    [t('asSolAir'), f.temp(a.solAirTempC)],
    [t('asFloorMass'), f.temp(a.floorMassTempC)],
    ...(result.atticTempC !== null ? [[t('asAtticTemp'), f.temp(result.atticTempC)] as [string, string]] : []),
    [t('asSolarGain'), kilowatts(result.solarGainKw)],
    [t('asInternalGain'), kilowatts(result.internalGainKw)],
    [t('asIndoorPressure'), pascals(result.indoorPressurePa)],
    ...Object.entries(a.turbineSuctionPa).map(
      ([id, suction]) => [t('asTurbineSuction', { name: turbineName(id) }), t('asTurbineSuctionValue', { suction: pascals(suction), spin: f.num((a.spinFraction[id] ?? 0) * 100, 0) })] as [string, string],
    ),
    [t('asInletArea'), f.area(result.inletAreaM2, 2)],
    ...(result.turbineAreaM2 > 0 ? [[t('asTurbineArea'), f.area(result.turbineAreaM2, 2)] as [string, string]] : []),
    [t('asVolume'), f.volume(result.volumeM3)],
    [t('asEngine'), t(result.converged ? 'asEngineValue' : 'asEngineNotConverged', { version: result.engineVersion, iterations: result.iterations })],
  ]

  return (
    <Section title={t('assumptionsTitle')} description={t('assumptionsHint')} collapsible defaultOpen={false}>
      <KeyValue items={rows} className="text-xs" />
      <p className="mt-3 text-xs leading-snug text-muted-foreground">{t('assumptionsMethod')}</p>
    </Section>
  )
}
