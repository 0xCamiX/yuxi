// The powered fans that are already on site, and how the proposal leaves each
// group: as it works today, turned around to blow air in, or stopped.

import { useT } from '@yuxi/ui/i18n'
import { canBlowIn, fanPlace, installedFanUse } from '@yuxi/ui/lib/installed-fans'
import type { ExistingVentilation, InstalledFanChange, InstalledFanUse } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Segmented } from '@/features/simulation/Segmented'

/** How a fan is left; null keeps it as it works today. */
export type FanChoice = { id: string; useAs: InstalledFanUse | null }

export function InstalledFansEditor({ fans, changes, onChange }: {
  /** The powered fans of the model. */
  fans: ExistingVentilation[]
  changes: InstalledFanChange[] | undefined
  onChange: (choices: FanChoice[]) => void
}) {
  const t = useT('proposal')
  const f = useUnits()
  const uses = fans.map((v) => installedFanUse(v, changes))
  const place = (v: ExistingVentilation) => {
    const at = fanPlace(v)
    return at === null ? t('installedNoPlace') : at === 'roof' ? t('installedOnRoof') : t('installedInWall', at)
  }
  return (
    <div className="flex flex-col gap-3">
      {fans.map((v, i) => {
        const use = uses[i] ?? null
        const flow = v.flowM3h ? f.flow(v.flowM3h * v.quantity) : null
        const out = v.kind === 'exhaust_fan'
        return (
          <div key={v.id} className="flex flex-col gap-2 rounded-lg border bg-background p-3" data-testid={`installed-fan-${v.id}`} data-use={use ?? 'as_is'}>
            <div className="leading-snug">
              <p className="text-sm font-medium">{t.n(out ? 'installedExhaust' : 'installedSupply', v.quantity, { id: v.id, place: place(v) })}</p>
              <p className="text-xs text-muted-foreground">
                {[v.description, use === 'suspended' ? t('installedOff') : !flow ? t('installedNoFlow') : t(out && use !== 'blows_in' ? 'installedTakesOut' : 'installedBlowsIn', { flow })].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="self-start rounded-lg border p-0.5">
              <Segmented<InstalledFanUse | 'as_is'>
                label={t('installedUse', { id: v.id })}
                value={use ?? 'as_is'}
                onChange={(next) => onChange([{ id: v.id, useAs: next === 'as_is' ? null : next }])}
                options={[
                  { value: 'as_is', label: t('installedKeep'), hint: t('installedKeepHint'), testId: `installed-keep-${v.id}` },
                  ...(out ? [{ value: 'blows_in' as const, label: t('installedReverse'), hint: t(canBlowIn(v) ? 'installedReverseHint' : 'installedReverseRoof'), disabled: !canBlowIn(v), testId: `installed-reverse-${v.id}` }] : []),
                  { value: 'suspended', label: t('installedSuspend'), hint: t('installedSuspendHint'), testId: `installed-suspend-${v.id}` },
                ]}
              />
            </div>
          </div>
        )
      })}
      {uses.some(Boolean) && <p className="text-xs leading-snug text-muted-foreground">{[uses.includes('blows_in') && t('installedReverseNote'), t('installedNotQuoted')].filter(Boolean).join(' ')}</p>}
    </div>
  )
}
