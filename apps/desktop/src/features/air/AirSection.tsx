// Section of the proposal: the air it renews in the design scenario and what
// to do about what is missing. The fans the site already has come before
// anything that has to be bought; then opening the walls, which spends no
// electricity. Blowing air in is for what they cannot give.

import { FanIcon, PlusIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { KeyValue, LoadingState, Notice, Section, Spinner } from '@yuxi/ui/components/fields'
import { useScenarioName } from '@yuxi/ui/features/simulation/labels'
import { useT } from '@yuxi/ui/i18n'
import type { AirBalance, InstalledFanChange, InstalledFansPlan, Opening, OpeningPlan, Scenario, SupplyFan } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { isReversed, wholeDigits } from './figures'

export interface AirSectionProps {
  balance: AirBalance | null
  stale: boolean
  scenario: Scenario | null
  /** The proposal is in two phases and its phase 2 is open: the figures count both. */
  bothPhases: boolean
  onAddLouvers: (louvers: Opening[]) => void
  onAddFans: (fans: SupplyFan[]) => void
  /** Stops or turns around the fans already on site. */
  onChangeInstalled: (changes: InstalledFanChange[]) => void
}

export function AirSection({ balance, stale, scenario, bothPhases, onAddLouvers, onAddFans, onChangeInstalled }: AirSectionProps) {
  const t = useT('air')
  const f = useUnits()
  const scenarioName = useScenarioName()
  const caption = [bothPhases && t('bothPhases'), scenario && t('scenario', { scenario: scenarioName(scenario) })].filter(Boolean).join(' · ')
  return (
    <Section
      title={
        <>
          {t('sectionTitle')}
          {stale && balance && <Spinner className="size-3.5 text-muted-foreground" />}
        </>
      }
      description={t('sectionHint')}
    >
      {!balance ? (
        stale && <LoadingState label={t('loading')} />
      ) : (
        <div className="flex flex-col gap-3" data-testid="air-section">
          <KeyValue
            items={[
              [t('volume'), <span className="font-semibold">{f.volume(balance.volumeM3)}</span>],
              [t('needed', { target: f.num(balance.targetAch, wholeDigits(balance.targetAch)) }), f.flow(balance.requiredFlowM3h)],
              ...([
                [t('inOpenings'), balance.openingsInM3h],
                [t('inFans'), balance.supplyInM3h],
                [t('outOpenings'), balance.openingsOutM3h],
                [t('outFans'), balance.exhaustOutM3h],
                [t('outExtractors'), balance.extractorsOutM3h],
              ] as [string, number][])
                .filter(([, flow]) => flow >= 1)
                .map(([label, flow]): [string, string] => [label, f.flow(flow)]),
              [t('comesIn', { ach: f.num(balance.ach, 1) }), <span className="font-semibold">{f.flow(balance.freshAirM3h)}</span>],
              [t('missing'), <span className={balance.missingFlowM3h > 0 ? 'font-semibold text-warning' : 'font-semibold text-success'}>{balance.missingFlowM3h > 0 ? f.flow(balance.missingFlowM3h) : t('missingNone')}</span>],
              ...(balance.energy.powerW > 0 ? [[t('footprint'), t('footprintValue', { kg: f.num(balance.energy.co2eKgYear, 0) })] as [string, string]] : []),
            ]}
          />
          {isReversed(balance) && (
            <Notice tone="warning" title={`${t('reversed')}: ${f.flow(balance.extractorsInM3h)}`}>
              {t('reversedNote')}
            </Notice>
          )}
          <InstalledAdvice balance={balance} stale={stale} onChangeInstalled={onChangeInstalled} />
          <Advice balance={balance} stale={stale} onAddLouvers={onAddLouvers} onAddFans={onAddFans} />
          {caption && <p className="text-xs text-muted-foreground">{caption}</p>}
        </div>
      )}
    </Section>
  )
}

/** What to do with the powered fans the site already has: it comes first, as there is nothing to buy. */
function InstalledAdvice({ balance, stale, onChangeInstalled }: Pick<AirSectionProps, 'stale' | 'onChangeInstalled'> & { balance: AirBalance }) {
  const t = useT('air')
  const f = useUnits()
  const plan = balance.advice?.installed
  if (!plan) return null
  const saving = balance.advice?.action === 'none'
  const reverseFirst = plan.recommended === 'blows_in'
  const outcome = (option: InstalledFansPlan) =>
    option.meets ? t('installedMeets', { ach: f.num(option.ach, 1) }) : option.missingFlowM3h > 0 ? t('installedShort', { ach: f.num(option.ach, 1), flow: f.flow(option.missingFlowM3h) }) : t('installedStillReversed', { ach: f.num(option.ach, 1) })
  const options = [
    plan.reverse && { key: 'reverse', plan: plan.reverse, text: t('installedIfReversed', { outcome: outcome(plan.reverse) }), action: t('installedReverse'), first: reverseFirst },
    { key: 'suspend', plan: plan.suspend, text: t('installedIfSuspended', { outcome: outcome(plan.suspend) }), action: t('installedSuspend'), first: !reverseFirst },
  ].filter((o) => o !== null).sort((a, b) => Number(b.first) - Number(a.first))
  return (
    <div data-testid="air-installed" data-recommended={plan.recommended}>
      <Notice tone={saving ? 'info' : 'warning'} title={t(saving ? 'installedSaveTitle' : reverseFirst ? 'installedReverseTitle' : 'installedSuspendTitle')}>
        {saving
          ? t.n('installedSave', plan.units, { ach: f.num(plan.suspend.ach, 1), kg: f.num(balance.suspendedCo2eKgYear, 0) })
          : [t.n('installedNow', plan.units, { flow: f.flow(plan.flowM3h) }), isReversed(balance) && t('installedPulls'), ...options.map((o) => o.text), reverseFirst && plan.reverse?.needsOutlets && t('needsOutlets')].filter(Boolean).join(' ')}
        <span className="mt-2 flex flex-wrap gap-2">
          {options.map((o) => (
            <Button key={o.key} size="sm" variant={o.first ? 'default' : 'outline'} disabled={stale} data-testid={`air-${o.key}-installed`} onClick={() => onChangeInstalled(o.plan.changes)}>
              {o.action}
            </Button>
          ))}
        </span>
      </Notice>
    </div>
  )
}

function Advice({ balance, stale, onAddLouvers, onAddFans }: Pick<AirSectionProps, 'onAddLouvers' | 'onAddFans'> & { balance: AirBalance; stale: boolean }) {
  const t = useT('air')
  const f = useUnits()
  const goTo = useWorkspaceNav((s) => s.goTo)
  const { advice } = balance
  if (!advice) return null
  const planText = (plan: OpeningPlan) => {
    const open = plan.openFully.length > 0 ? t('planOpen', { list: plan.openFully.join(', ') }) : ''
    const louvers = plan.louvers.length > 0 ? t.n('planLouvers', plan.louvers.length, { area: f.area(plan.louverAreaM2) }) : ''
    return open && louvers ? t('planBoth', { open, louvers }) : open || louvers
  }
  if (advice.action === 'none') {
    const instead = advice.withoutFans?.meets ? planText(advice.withoutFans) : ''
    return (
      <div data-testid="air-advice" data-action="none">
        <Notice tone="success" title={t('okTitle')}>
          {advice.fansNeeded ? t('okFansNeeded') : instead ? t('okWithoutFans', { plan: instead }) : null}
        </Notice>
      </div>
    )
  }
  const { open, supply } = advice
  const openFirst = advice.action === 'open'
  const unitFlow = supply ? f.flow(supply.unitFlowM3h) : ''
  return (
    <div className="flex flex-col gap-3" data-testid="air-advice" data-action={advice.action}>
      {openFirst && open && (
        <Notice tone="info" title={t(advice.installed ? 'openTitleNext' : 'openTitle')}>
          {t('openText', { plan: planText(open), ach: f.num(open.ach, 1) })}
          <span className="mt-2 flex flex-wrap gap-2">
            {open.louvers.length > 0 && (
              <Button size="sm" disabled={stale} data-testid="air-add-louvers" onClick={() => onAddLouvers(open.louvers)}>
                <PlusIcon data-icon="inline-start" />
                {t.n('addLouvers', open.louvers.length)}
              </Button>
            )}
            {open.openFully.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => goTo('climate')}>
                {t('openClimate')}
              </Button>
            )}
          </span>
        </Notice>
      )}
      {supply && (
        <Notice tone={openFirst ? 'neutral' : 'warning'} title={openFirst ? t('supplySecond') : t('supplyFirst')}>
          {[
            !openFirst && open && (open.ach < balance.targetAch ? t('supplyFirstText', { ach: f.num(open.ach, 1) }) : t('supplyFirstReversed')),
            supply.proposedFlowM3h > 0 ? t('supplyMissingMore', { proposed: f.flow(supply.proposedFlowM3h), flow: f.flow(supply.missingFlowM3h) }) : t('supplyMissing', { flow: f.flow(supply.missingFlowM3h) }),
            supply.missingFlowM3h > 1.05 * balance.missingFlowM3h && t(isReversed(balance) ? 'supplyWhyMoreReversed' : 'supplyWhyMore'),
            supply.fans.length > 0 && t.n('supplyUnits', supply.fans.length, { flow: unitFlow, name: supply.unitName ? ` (${supply.unitName})` : '', kg: f.num(balance.supplyCo2eKgYear, 0) }),
            !supply.meets && t('supplyShort'),
            supply.needsOutlets && t('needsOutlets'),
          ]
            .filter(Boolean)
            .join(' ')}
          {supply.fans.length > 0 && (
            <span className="mt-2 flex">
              <Button size="sm" variant={openFirst ? 'outline' : 'default'} disabled={stale} data-testid="air-add-fans" onClick={() => onAddFans(supply.fans)}>
                <FanIcon data-icon="inline-start" />
                {t.n('addFans', supply.fans.length)}
              </Button>
            </span>
          )}
        </Notice>
      )}
    </div>
  )
}
