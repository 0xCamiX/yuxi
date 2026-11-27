// Inspector tab that edits the selected scenario: wind (with the wind rose),
// outdoor conditions, occupancy and how open each opening is. Edits are saved
// by the step's draft and the simulation follows.

import { useMemo } from 'react'
import { Field, FieldGrid, NumberField, Pill, QuantityField, Section, SelectField, type Option } from '@yuxi/ui/components/fields'
import { useLocale, useT } from '@yuxi/ui/i18n'
import { compassPoint, monthName, wallAzimuth } from '@yuxi/ui/lib/format'
import { WALLS } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, Scenario } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { WindRose } from './WindRose'

const OPEN_FRACTIONS = [0, 0.1, 0.25, 0.5, 0.75, 1]
/** Below this the engine treats the scenario as calm. */
export const CALM_KMH = 0.05

export function ScenarioPanel({ scenario, model, onChange }: {
  scenario: Scenario
  model: BuildingModel
  onChange: (mutate: (scenario: Scenario) => void) => void
}) {
  const t = useT('simulation')
  const te = useT('enums')
  const f = useUnits()
  const locale = useLocale()
  const hasWind = scenario.windKmh > CALM_KMH
  const direction = te.dyn(`compass.${compassPoint(scenario.windDirectionDeg)}`)

  // Facade that takes the wind most head-on.
  const exposed = WALLS.filter((id) => !model.walls[id].partyWall)
    .map((id) => ({ id, angle: Math.abs(((scenario.windDirectionDeg - wallAzimuth(id, model.envelope.wallAAzimuthDeg) + 540) % 360) - 180) }))
    .sort((a, b) => a.angle - b.angle)[0]
  const windText = !hasWind ? t('windNone') : !exposed ? t('windFrom', { direction }) : exposed.angle < 50 ? t('windHits', { direction, wall: exposed.id }) : t('windNoFacade', { direction })

  const fractionOptions = useMemo<Option<number>[]>(
    () => OPEN_FRACTIONS.map((v) => ({ value: v, label: v === 0 ? t('openingClosed') : v === 1 ? t('openingOpen') : t('openingPartly', { percent: f.num(v * 100, 0) }) })),
    [t, f],
  )
  const nearestFraction = (value: number) => OPEN_FRACTIONS.reduce((near, v) => (Math.abs(v - value) < Math.abs(near - value) ? v : near), 1)

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {scenario.isDesign && (
          <Pill tone="accent" title={t('designScenarioHint')}>
            {t('designScenario')}
          </Pill>
        )}
        <Pill>{te.dyn(`scenario.${scenario.kind}`)}</Pill>
        {scenario.month !== null && <span>{monthName(scenario.month, locale)}</span>}
      </div>

      <Section title={t('windTitle')} description={windText}>
        <div className="flex flex-wrap items-start gap-4">
          <WindRose
            direction={scenario.windDirectionDeg}
            wallAAzimuthDeg={model.envelope.wallAAzimuthDeg}
            lengthM={model.envelope.lengthM}
            widthM={model.envelope.widthM}
            hasWind={hasWind}
            onChange={(deg) => onChange((s) => (s.windDirectionDeg = deg))}
          />
          <div className="flex min-w-32 flex-1 flex-col gap-3">
            <Field label={t('windDirection')}>
              <NumberField value={scenario.windDirectionDeg} min={0} max={360} decimals={1} step={1} unit={t('unitDegrees')} onChange={(v) => onChange((s) => (s.windDirectionDeg = (v ?? 0) % 360))} />
            </Field>
            <Field label={t('windSpeed')}>
              <QuantityField quantity="wind" value={scenario.windKmh} min={0} max={150} decimals={1} onChange={(v) => onChange((s) => (s.windKmh = v ?? 0))} />
            </Field>
            <p className="text-xs leading-snug text-muted-foreground">{t('windRoseHint')}</p>
          </div>
        </div>
      </Section>

      <Section title={t('conditionsTitle')}>
        <FieldGrid columns={2}>
          <Field label={t('outdoorTemp')}>
            <QuantityField quantity="temp" value={scenario.outdoorTempC} min={-10} max={50} decimals={1} onChange={(v) => onChange((s) => (s.outdoorTempC = v ?? s.outdoorTempC))} />
          </Field>
          <Field label={t('solarRadiation')}>
            <NumberField value={scenario.solarRadiationWm2} min={0} max={1300} decimals={0} step={10} unit={t('unitWm2')} onChange={(v) => onChange((s) => (s.solarRadiationWm2 = v ?? 0))} />
          </Field>
          <Field label={t('occupancy')} hint={t('occupancyHint')} span={2}>
            <NumberField value={scenario.occupancy * 100} min={0} max={100} decimals={0} step={5} unit={t('unitPercent')} onChange={(v) => onChange((s) => (s.occupancy = (v ?? 0) / 100))} />
          </Field>
        </FieldGrid>
      </Section>

      <Section title={t('openingsTitle')} description={t('openingsHint')} collapsible defaultOpen={model.openings.length <= 8}>
        {model.openings.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('openingsEmpty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {model.openings.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3">
                <span className="min-w-0 text-sm leading-tight">
                  <span className="font-medium">{o.id}</span> {te.dyn(`openingKind.${o.kind}`)}
                  <span className="block truncate text-xs text-muted-foreground">
                    {te.dyn(`wall.${o.wall}`)} · {t('openingSize', { width: f.num(f.toUser.length(o.widthM), 1), height: f.length(o.heightM, 1) })}
                  </span>
                </span>
                <SelectField
                  size="sm"
                  className="w-28 shrink-0"
                  aria-label={t('openingStateLabel', { id: o.id })}
                  value={nearestFraction(scenario.openingStates[o.id] ?? 1)}
                  options={fractionOptions}
                  onChange={(v) => onChange((s) => (s.openingStates[o.id] = v))}
                />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}
