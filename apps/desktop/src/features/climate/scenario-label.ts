import type { Translator } from '@yuxi/ui/i18n'
import { monthName } from '@yuxi/ui/lib/format'
import type { Scenario } from '@yuxi/ui/lib/types'

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** What a generated scenario is called while the user has not named it: its kind and its month. */
export function generatedScenarioName(scenario: Pick<Scenario, 'kind' | 'month'>, te: Translator<'enums'>): string {
  const kind = te.dyn(`scenario.${scenario.kind}`)
  return scenario.month ? `${kind} · ${capitalize(monthName(scenario.month, te.locale))}` : kind
}

/** The scenario's own name, or the generated one when it has none. */
export function scenarioName(scenario: Pick<Scenario, 'name' | 'kind' | 'month'>, te: Translator<'enums'>): string {
  return scenario.name.trim() || generatedScenarioName(scenario, te)
}
