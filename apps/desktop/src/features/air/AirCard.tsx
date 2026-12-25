// Card over a 3D view: the volume of air to renew, what has to come in every
// hour to do it, what comes in and goes out, and what is missing.

import { useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { cn } from 'cn'
import { IconButton, Spinner } from '@yuxi/ui/components/fields'
import { Glass, ViewportOverlay } from '@yuxi/ui/components/viewport'
import { useScenarioName } from '@yuxi/ui/features/simulation/labels'
import { useT } from '@yuxi/ui/i18n'
import type { AirBalance, Scenario } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { flowOut, isReversed, wholeDigits } from './figures'

const OPEN_KEY = 'yuxi.air.card'

export function AirCard({ balance, stale, volumeM3, targetAch, scenario, bothPhases }: {
  balance: AirBalance | null
  stale: boolean
  /** Shown while there is no balance: a building without scenarios still has a volume. */
  volumeM3: number | null
  targetAch: number
  scenario: Scenario | null
  /** The view shows phase 2, and the figures count both. */
  bothPhases?: boolean
}) {
  const t = useT('air')
  const f = useUnits()
  const scenarioName = useScenarioName()
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) !== 'closed')
  const toggle = () => {
    localStorage.setItem(OPEN_KEY, open ? 'closed' : 'open')
    setOpen(!open)
  }
  const volume = balance?.volumeM3 ?? volumeM3
  if (volume === null) return null
  const target = balance?.targetAch ?? targetAch
  const missing = balance?.missingFlowM3h ?? 0
  const rows: [label: string, value: string, tone?: string][] = [
    [t('neededShort'), f.flow(volume * target)],
    ...(balance
      ? ([
          [t('comesInShort'), f.flow(balance.freshAirM3h)],
          [t('goesOut'), f.flow(flowOut(balance))],
          [t('missing'), missing > 0 ? f.flow(missing) : t('missingNone'), missing > 0 ? 'text-warning' : 'text-success'],
        ] as [string, string, string?][])
      : []),
  ]
  const action = balance?.advice?.action
  const onSite = action !== 'none' ? balance?.advice?.installed?.recommended : null
  const advice = onSite ? t(onSite === 'blows_in' ? 'shortReverse' : 'shortSuspend') : action === 'open' ? t('shortOpen') : action === 'supply' && balance?.advice?.supply ? t('shortSupply', { flow: f.flow(balance.advice.supply.missingFlowM3h) }) : null
  return (
    // Last in its bar, in the corner: anywhere else it would stand in front of the building.
    <ViewportOverlay corner="bottom-right" className="*:order-2">
      <Glass className="w-62 flex-col items-stretch gap-1 px-2.5 py-2">
        <div className="flex items-center gap-1.5" data-testid="air-card">
          <span className="min-w-0 flex-1 leading-tight">
            <span className="text-muted-foreground">{t('title')}</span>
            <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
              <span className="text-sm font-semibold" data-testid="air-volume">
                {f.volume(volume)}
              </span>
              {balance && <span className={missing > 0 ? 'text-warning' : 'text-success'}>{t('rate', { ach: f.num(balance.ach, 1), target: f.num(target, wholeDigits(target)) })}</span>}
            </span>
          </span>
          {stale && balance && <Spinner className="size-3.5" />}
          <IconButton icon={open ? ChevronDownIcon : ChevronUpIcon} label={open ? t('collapse') : t('expand')} side="top" aria-expanded={open} onClick={toggle} data-testid="air-card-toggle" />
        </div>
        {open && (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 border-t pt-1.5">
              {rows.map(([label, value, tone]) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className={cn('text-right font-medium tabular-nums', tone)}>{value}</dd>
                </div>
              ))}
            </dl>
            {balance && isReversed(balance) && (
              <p className="leading-snug text-warning" data-testid="air-reversed">
                <span className="flex justify-between gap-3 font-medium">
                  <span>{t('reversed')}</span>
                  <span className="tabular-nums">{f.flow(balance.extractorsInM3h)}</span>
                </span>
                {t('reversedNote')}
              </p>
            )}
            {advice && <p className="border-t pt-1.5 leading-snug font-medium" data-testid="air-advice-short">{advice}</p>}
            {balance && (scenario || bothPhases) && (
              <p className="leading-snug text-muted-foreground">{[bothPhases && t('bothPhases'), scenario && t('scenario', { scenario: scenarioName(scenario) })].filter(Boolean).join(' · ')}</p>
            )}
          </>
        )}
      </Glass>
    </ViewportOverlay>
  )
}
