// The scenarios the simulation runs: the three generated from the climate, the
// average of the day and the night when the advisor includes it, plus any they
// add. Every value can be corrected with what was seen
// on the visit; one scenario is the design one.

import { PlusIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, IconButton, Notice, NumberField, Pill, QuantityField, Section, SwitchField, TextField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { compassPoint } from '@yuxi/ui/lib/format'
import type { Project, Scenario } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { generatedScenarioName, scenarioName } from './scenario-label'

/** Includes the average of the day and the night. The core adds and removes that scenario, from the climate it keeps. */
function DayNightSwitch({ scenarios, busy, onChange }: { scenarios: Scenario[]; busy: boolean; onChange: (include: boolean) => void }) {
  const t = useT('climate')
  const f = useUnits()
  const included = scenarios.find((s) => s.kind === 'day_night')
  const peak = scenarios.find((s) => s.kind === 'mean_wind')
  const temperatures = peak && { peak: f.temp(peak.outdoorTempC), average: f.temp(included?.outdoorTempC ?? peak.dailyMeanTempC) }
  return (
    <div className="border-b px-4 py-3" data-testid="scenarios-day-night">
      <SwitchField checked={!!included} disabled={busy || (!peak && !included)} onChange={onChange} label={t('dayNight')} description={temperatures ? t(included ? 'dayNightOn' : 'dayNightOff', temperatures) : t('dayNightNoClimate')} />
    </div>
  )
}

export function ScenariosSection({ scenarios, busy, change, onAdd, onDayNight }: {
  scenarios: Scenario[]
  busy: boolean
  change: (mutate: (draft: Project) => void) => void
  onAdd: () => void
  onDayNight: (include: boolean) => void
}) {
  const t = useT('climate')
  const te = useT('enums')
  const f = useUnits()
  const edit = (id: string, mutate: (scenario: Scenario) => void) =>
    change((p) => {
      const scenario = p.scenarios.find((s) => s.id === id)
      if (scenario) mutate(scenario)
    })
  const design = scenarios.find((s) => s.isDesign)?.id ?? ''

  return (
    <Section
      title={t('scenariosSection')}
      description={t('scenariosDescription')}
      flush={scenarios.length > 0}
      className="overflow-hidden"
      actions={
        <Tip label={t('scAddScenario')} keys="n">
          <Button variant="outline" size="sm" onClick={onAdd} data-testid="scenario-add">
            <PlusIcon />
            {t('addScenario')}
          </Button>
        </Tip>
      }
    >
      {scenarios.length > 0 && <DayNightSwitch scenarios={scenarios} busy={busy} onChange={onDayNight} />}
      {scenarios.length === 0 ? (
        <EmptyState title={t('scenariosEmptyTitle')} description={t('scenariosEmpty')} className="py-8" />
      ) : (
        <RadioGroup value={design} onValueChange={(id) => change((p) => p.scenarios.forEach((s) => (s.isDesign = s.id === id)))} className="block" data-testid="scenarios">
          <Table className="[&_td]:py-1.5">
            <TableHeader>
              <TableRow className="hover:bg-transparent [&>th]:text-xs [&>th]:font-medium [&>th]:text-muted-foreground">
                <TableHead className="w-14 pl-4 text-center">{t('colDesign')}</TableHead>
                <TableHead className="min-w-52">{t('colScenario')}</TableHead>
                <TableHead className="min-w-24">{t('colWind', { unit: f.symbol.wind })}</TableHead>
                <TableHead className="min-w-28">{t('colDirection')}</TableHead>
                <TableHead className="min-w-24">{t('colOutdoorTemp', { unit: f.symbol.temp })}</TableHead>
                <TableHead className="min-w-24">{t('colRadiation')}</TableHead>
                <TableHead className="min-w-24">
                  <Tip label={t('dailyMeanHint')}>
                    <span tabIndex={0} className="cursor-help rounded-sm underline decoration-dotted underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                      {t('colDailyMean', { unit: f.symbol.temp })}
                    </span>
                  </Tip>
                </TableHead>
                <TableHead className="min-w-20">{t('colOccupancy')}</TableHead>
                <TableHead className="w-28 pr-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {scenarios.map((s) => {
                const name = scenarioName(s, te)
                const label = (field: string) => t('fieldOf', { field, name })
                const compass = compassPoint(s.windDirectionDeg)
                return (
                  <TableRow key={s.id} data-scenario={s.id} data-state={s.isDesign ? 'selected' : undefined}>
                    <TableCell className="pl-4 text-center">
                      <RadioGroupItem value={s.id} aria-label={t('designOf', { name })} className="mx-auto" />
                    </TableCell>
                    <TableCell>
                      <TextField value={s.name} placeholder={generatedScenarioName(s, te)} aria-label={t('nameOf', { name })} maxLength={80} onChange={(v) => edit(s.id, (x) => void (x.name = v))} />
                    </TableCell>
                    <TableCell>
                      <QuantityField quantity="wind" bare value={s.windKmh} min={0} max={150} decimals={1} aria-label={label(t('colWind', { unit: f.symbol.wind }))} onChange={(v) => v !== null && edit(s.id, (x) => void (x.windKmh = v))} />
                    </TableCell>
                    <TableCell>
                      <span className="flex items-center gap-1.5">
                        <NumberField value={s.windDirectionDeg} min={0} max={360} decimals={0} step={5} className="w-16" aria-label={label(t('colDirection'))} onChange={(v) => v !== null && edit(s.id, (x) => void (x.windDirectionDeg = v))} />
                        <span className="w-7 text-xs text-muted-foreground" title={t('windFrom', { compass: te.dyn(`compass.${compass}`) })}>
                          {te.dyn(`compassShort.${compass}`)}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <QuantityField quantity="temp" bare value={s.outdoorTempC} min={-10} max={50} decimals={1} aria-label={label(t('colOutdoorTemp', { unit: f.symbol.temp }))} onChange={(v) => v !== null && edit(s.id, (x) => void (x.outdoorTempC = v))} />
                    </TableCell>
                    <TableCell>
                      <NumberField value={s.solarRadiationWm2} min={0} max={1300} decimals={0} step={10} aria-label={label(t('colRadiation'))} onChange={(v) => v !== null && edit(s.id, (x) => void (x.solarRadiationWm2 = v))} />
                    </TableCell>
                    <TableCell>
                      <QuantityField quantity="temp" bare optional value={s.dailyMeanTempC} min={-10} max={50} decimals={1} aria-label={label(t('colDailyMean', { unit: f.symbol.temp }))} onChange={(v) => edit(s.id, (x) => void (x.dailyMeanTempC = v))} />
                    </TableCell>
                    <TableCell>
                      <NumberField value={Math.round(s.occupancy * 100)} min={0} max={100} decimals={0} step={5} aria-label={label(t('colOccupancy'))} onChange={(v) => v !== null && edit(s.id, (x) => void (x.occupancy = v / 100))} />
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      {s.kind === 'custom' ? (
                        <IconButton icon={Trash2Icon} label={t('removeScenario', { name })} className="text-muted-foreground hover:text-destructive" onClick={() => change((p) => void (p.scenarios = p.scenarios.filter((x) => x.id !== s.id)))} />
                      ) : (
                        <Pill>{t('fromClimate')}</Pill>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </RadioGroup>
      )}
      {scenarios.length > 0 && !design && (
        <Notice tone="warning" className="mx-4 mt-3 mb-4">
          {t('noDesign')}
        </Notice>
      )}
    </Section>
  )
}
