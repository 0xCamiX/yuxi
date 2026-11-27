// How open each opening is in each scenario: a gate that only opens to load
// a truck must not count as ventilation during the shift.

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { Section, SelectField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Opening, Project, Scenario } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { scenarioName } from './scenario-label'

const FRACTIONS = [0, 0.1, 0.25, 0.5, 0.75, 1]

/** The listed fraction closest to a stored one; openings without a state are open. */
function nearest(value: number | undefined): number {
  const target = value ?? 1
  return FRACTIONS.reduce((best, v) => (Math.abs(v - target) < Math.abs(best - target) ? v : best), 1)
}

export function OpeningStatesSection({ openings, scenarios, change }: { openings: Opening[]; scenarios: Scenario[]; change: (mutate: (draft: Project) => void) => void }) {
  const t = useT('climate')
  const te = useT('enums')
  const f = useUnits()
  const options = FRACTIONS.map((v) => ({ value: v, label: v === 0 ? t('closed') : v === 1 ? t('open') : t('percent', { value: f.num(v * 100) }) }))

  return (
    <Section collapsible defaultOpen={false} title={t('openingsSection')} description={t('openingsDescription')} flush={openings.length > 0} className="overflow-hidden">
      {openings.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('openingsEmpty')}</p>
      ) : (
        <Table className="[&_td]:py-1.5" data-testid="opening-states">
          <TableHeader>
            <TableRow className="hover:bg-transparent [&>th]:text-xs [&>th]:font-medium [&>th]:text-muted-foreground">
              <TableHead className="pl-4">{t('colOpening')}</TableHead>
              {scenarios.map((s) => (
                <TableHead key={s.id} className="min-w-32">
                  {scenarioName(s, te)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {openings.map((o) => {
              const name = `${o.id} · ${te.dyn(`openingKind.${o.kind}`)}`
              return (
                <TableRow key={o.id}>
                  <TableCell className="pl-4">
                    <span className="font-medium">{o.id}</span> {te.dyn(`openingKind.${o.kind}`)} · {te.dyn(`wall.${o.wall}`)}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {' '}
                      · {f.length(o.widthM, 1)} × {f.length(o.heightM, 1)}
                    </span>
                  </TableCell>
                  {scenarios.map((s) => (
                    <TableCell key={s.id}>
                      <SelectField
                        size="sm"
                        aria-label={t('openingState', { opening: name, scenario: scenarioName(s, te) })}
                        value={nearest(s.openingStates[o.id])}
                        options={options}
                        onChange={(v) =>
                          change((p) => {
                            const scenario = p.scenarios.find((x) => x.id === s.id)
                            if (scenario) scenario.openingStates[o.id] = v
                          })
                        }
                      />
                    </TableCell>
                  ))}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}
    </Section>
  )
}
