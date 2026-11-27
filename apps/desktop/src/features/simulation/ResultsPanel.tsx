// Inspector tab with the results of the selected scenario: headline figures
// against the target, every scenario side by side, the flow paths, what the
// engine and the model validation had to say, and the assumptions.

import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, KeyValue, LoadingState, Notice, Pill, Stat } from '@yuxi/ui/components/fields'
import { useScenarioName } from '@yuxi/ui/features/simulation/labels'
import { temperatureRange } from '@yuxi/ui/features/viewer3d/Viewer3D'
import { useMessage, useT } from '@yuxi/ui/i18n'
import type { BuildingModel, Catalog, FlowField, Scenario, Simulation } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { AssumptionsSection } from './AssumptionsSection'
import { FlowPathsTable } from './FlowPathsTable'
import { resultFor, type Variant } from './useSimulation'

export function ResultsPanel({ simulation, running, error, scenarios, scenario, variant, targetAch, maxIndoorTempC, field, catalog, model, onSelectScenario }: {
  simulation: Simulation | null
  running: boolean
  error: unknown
  scenarios: Scenario[]
  scenario: Scenario | null
  /** Variant on screen; `proposed` only when the simulation has one. */
  variant: Variant
  targetAch: number
  maxIndoorTempC: number | null
  field: FlowField | null
  catalog: Catalog | null
  /** For the names of the heat sources and what was measured on the roof. */
  model: BuildingModel | null
  onSelectScenario: (id: string) => void
}) {
  const t = useT('simulation')
  const tc = useT('common')
  const f = useUnits()
  const say = useMessage()
  const scenarioName = useScenarioName()
  const goTo = useWorkspaceNav((s) => s.goTo)

  if (error) return <Notice tone="danger" title={t('simulationFailed')}>{say(error)}</Notice>
  if (!simulation) return running ? <LoadingState label={t('running')} /> : <EmptyState title={t('noResultsTitle')} description={t('noResultsText')} />

  const hasProposal = !!simulation.proposed
  const current = resultFor(simulation.current, scenario?.id)
  const proposed = resultFor(simulation.proposed, scenario?.id)
  const shown = variant === 'proposed' ? proposed : current
  const other = variant === 'proposed' ? current : proposed
  const compare = (value: string) => t(variant === 'proposed' ? 'compareToday' : 'compareProposed', { value })
  const hint = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(' · ')
  const range = field ? temperatureRange(field) : null
  const roof = shown?.roof
  const otherRoof = other?.roof
  const calibration = simulation.roofCalibration
  const measured = (value: number | null | undefined) => value !== null && value !== undefined && t('roofMeasured', { value: f.temp(value) })
  const sourceName = (id: string) => model?.heatSources.find((h) => h.id === id)?.description || id

  return (
    <>
      {shown && (
        <div className="grid grid-cols-2 gap-2" data-testid="simulation-stats">
          <Stat
            label={t('statAch')}
            value={f.num(shown.ach, 1)}
            tone={shown.ach >= targetAch ? 'success' : 'warning'}
            hint={hint(t('achTarget', { target: f.num(targetAch, 1) }), other && compare(f.num(other.ach, 1)))}
          />
          <Stat
            label={t('statFreshAir')}
            value={f.num(f.toUser.flow(shown.freshAirM3h), 0)}
            unit={f.symbol.flow}
            hint={hint(shown.minutesPerAirChange ? t('minutesPerChange', { minutes: f.num(shown.minutesPerAirChange, 0) }) : t('noAirChange'), other && compare(f.flow(other.freshAirM3h)))}
          />
          <Stat
            className="col-span-2"
            label={t('statIndoorTemp')}
            value={f.num(f.toUser.temp(shown.indoorTempC), 1)}
            unit={f.symbol.temp}
            tone={maxIndoorTempC !== null && shown.indoorTempC > maxIndoorTempC ? 'warning' : 'neutral'}
            hint={hint(
              t('aboveOutdoor', { delta: f.tempDelta(shown.indoorTempC - shown.outdoorTempC), outdoor: f.temp(shown.outdoorTempC) }),
              maxIndoorTempC !== null && t('tempLimit', { limit: f.temp(maxIndoorTempC) }),
              other && compare(f.temp(other.indoorTempC)),
            )}
          />
        </div>
      )}

      {shown && roof && (
        <div className="flex flex-col gap-2" data-testid="simulation-roof">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            {t('roofTitle')}
            {otherRoof && Math.abs(roof.absorptance - otherRoof.absorptance) > 0.005 && variant === 'proposed' && <Pill tone="success">{t('roofCoated')}</Pill>}
          </h3>
          <div className="grid grid-cols-2 gap-2">
            <Stat
              label={t('roofAbove')}
              value={f.num(f.toUser.temp(roof.outerSurfaceTempC), 1)}
              unit={f.symbol.temp}
              hint={hint(t('roofAboveOutdoor', { delta: f.tempDelta(roof.outerSurfaceTempC - shown.outdoorTempC) }), variant === 'current' && measured(model?.roof.measuredSurfaceTempC), otherRoof && compare(f.temp(otherRoof.outerSurfaceTempC)))}
            />
            <Stat
              label={t('roofBelow')}
              value={f.num(f.toUser.temp(roof.innerSurfaceTempC), 1)}
              unit={f.symbol.temp}
              hint={hint(variant === 'current' && measured(model?.roof.measuredUndersideTempC), otherRoof && compare(f.temp(otherRoof.innerSurfaceTempC)))}
            />
          </div>
          <KeyValue
            items={[
              [t('roofHeat'), t('roofHeatValue', { flux: f.num(roof.heatFluxWm2, 0), power: f.num(roof.heatKw, 1) })],
              [t('roofAbsorbs'), t('roofAbsorbsValue', { percent: f.num(roof.absorptance * 100, 0) })],
              [t('roofAirBelow'), f.temp(roof.airBelowTempC)],
            ]}
          />
          {calibration &&
            (calibration.notice ? (
              <Notice tone="warning">{say(calibration.notice)}</Notice>
            ) : (
              <Notice tone="info">{t('roofCalibrated', { measured: f.temp(calibration.measuredTempC), percent: f.num(calibration.absorptance * 100, 0) })}</Notice>
            ))}
          <p className="text-xs leading-snug text-muted-foreground">{t('roofHint')}</p>
        </div>
      )}

      {shown && shown.heatSources.length > 0 && (
        <div className="flex flex-col gap-2" data-testid="simulation-heat">
          <h3 className="text-sm font-semibold">{t('heatTitle')}</h3>
          <KeyValue
            items={[
              ...shown.heatSources.map((h): [string, string] => {
                const source = model?.heatSources.find((x) => x.id === h.id)
                const power = f.num(h.powerKw, 1)
                return [sourceName(h.id), h.fromTemperature && source?.surfaceTempC != null ? t('heatFromTemperature', { power, temp: f.temp(source.surfaceTempC) }) : t('heatFromPower', { power })]
              }),
              [t('heatInternal'), t('heatFromPower', { power: f.num(shown.internalGainKw, 1) })],
            ]}
          />
        </div>
      )}

      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('colScenario')}</TableHead>
              <TableHead className="text-right">{t('variantCurrent')}</TableHead>
              {hasProposal && <TableHead className="text-right">{t('variantProposed')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {scenarios.map((s) => {
              const a = resultFor(simulation.current, s.id)
              const b = resultFor(simulation.proposed, s.id)
              return (
                <TableRow key={s.id} data-state={s.id === scenario?.id ? 'selected' : undefined} className="cursor-pointer" onClick={() => onSelectScenario(s.id)}>
                  <TableCell className="whitespace-normal">
                    <button type="button" className="rounded-sm text-left font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                      {scenarioName(s)}
                    </button>
                    {s.isDesign && <span className="block text-xs text-muted-foreground">{t('designScenario')}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {a ? (
                      <>
                        {f.num(a.ach, 1)} <span className="text-xs text-muted-foreground">{t('achShort')}</span>
                        <span className="block text-xs text-muted-foreground">{f.temp(a.indoorTempC)}</span>
                      </>
                    ) : (
                      tc('emptyValue')
                    )}
                  </TableCell>
                  {hasProposal && (
                    <TableCell className="text-right tabular-nums">
                      {b ? (
                        <>
                          <span className={b.ach >= targetAch ? 'font-semibold text-success' : 'font-semibold text-warning'}>{f.num(b.ach, 1)}</span> <span className="text-xs text-muted-foreground">{t('achShort')}</span>
                          <span className="block text-xs text-muted-foreground">
                            {f.temp(b.indoorTempC)} · {b.ach >= targetAch ? t('meetsTarget') : t('missesTarget')}
                          </span>
                        </>
                      ) : (
                        tc('emptyValue')
                      )}
                    </TableCell>
                  )}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {!hasProposal && (
        <Notice
          tone="info"
          action={
            <Button size="sm" variant="outline" onClick={() => goTo('proposal')}>
              {t('goToProposal')}
            </Button>
          }
        >
          {t('onlyCurrent')}
        </Notice>
      )}

      {shown && (
        <>
          <div className="flex flex-col gap-1">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              {t('pathsTitle')}
              <Pill>{variant === 'proposed' ? t('variantProposed') : t('variantCurrent')}</Pill>
            </h3>
            <FlowPathsTable paths={shown.paths} />
          </div>
          {shown.notices.map((notice, i) => (
            <Notice key={`${notice.key}-${i}`} tone="warning">
              {say(notice)}
            </Notice>
          ))}
        </>
      )}

      {simulation.findings.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t('findingsTitle')}</h3>
          {simulation.findings.map((finding, i) => (
            <Notice key={`${finding.element}-${i}`} tone={finding.severity === 'error' ? 'danger' : 'warning'}>
              {say(finding.message)}
            </Notice>
          ))}
          <Button size="sm" variant="link" className="self-start px-0" onClick={() => goTo('model')}>
            {t('reviewInModel')}
          </Button>
        </div>
      )}

      {field && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t('fieldTitle')}</h3>
          {field.notice && <Notice tone="info">{say(field.notice)}</Notice>}
          <KeyValue
            items={[
              [t('fieldMeanSpeed'), f.windMs(field.meanSpeedMs, 2)],
              [t('fieldMaxSpeed'), f.windMs(field.maxSpeedMs, 2)],
              ...(range ? [[t('fieldTempRange'), t('rangeValue', { from: f.temp(range[0]), to: f.temp(range[1]) })] as [string, string]] : []),
            ]}
          />
          <p className="text-xs leading-snug text-muted-foreground">{t('fieldHint')}</p>
        </div>
      )}

      {shown && <AssumptionsSection result={shown} scenario={scenario} catalog={catalog} />}
    </>
  )
}
