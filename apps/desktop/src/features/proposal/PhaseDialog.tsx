// Splits a proposal in two phases. Phase 1 takes part of its equipment, in the
// same places, over the heat sources or spread over the building; the core
// picks the units. The proposal itself stays as phase 2, the complete one.

import { useState } from 'react'
import { cn } from 'cn'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, NumberField, Spinner } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { BuildingModel, PhaseFocus, Proposal } from '@yuxi/ui/lib/types'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { turbineCount, unitsFor } from '@/lib/proposals'

const PRESETS = [25, 50, 75]

/** Whether any heat source has a place on the plan: the heat focus needs one. */
export function hasPlacedHeat(model: BuildingModel): boolean {
  return model.heatSources.some((h) => h.xM !== null && h.yM !== null)
}

export function PhaseDialog({ proposal, title, model, onClose, onCreate }: {
  /** The complete proposal; `null` closes the dialog. */
  proposal: Proposal | null
  title: string
  model: BuildingModel
  onClose: () => void
  onCreate: (share: number, focus: PhaseFocus) => Promise<void>
}) {
  const t = useT('proposal')
  const tc = useT('common')
  const heatPlaced = hasPlacedHeat(model)
  const [percent, setPercent] = useState<number | null>(50)
  const [focus, setFocus] = useState<PhaseFocus>(heatPlaced ? 'heat_sources' : 'spread')
  const [busy, setBusy] = useState(false)
  const share = (percent ?? 0) / 100
  const valid = percent !== null && percent >= 10 && percent <= 90

  const turbines = proposal ? turbineCount(proposal) : 0
  const fans = proposal?.supplyFans.length ?? 0
  const louvers = proposal?.inletLouvers.length ?? 0
  const preview = [
    turbines > 0 && t.n('phaseTurbines', turbines, { n: unitsFor(turbines, share) }),
    fans > 0 && t.n('phaseFans', fans, { n: unitsFor(fans, share) }),
    louvers > 0 && t.n('phaseLouvers', louvers, { n: unitsFor(louvers, share) }),
    proposal?.roofCoating && t('phasePaint', { share: Math.round(share * 100 * Math.min(Math.max(proposal.roofCoating.coverage, 0), 1)) }),
  ].filter(Boolean)

  const create = async () => {
    if (!valid || busy) return
    setBusy(true)
    try {
      await onCreate(share, focus)
    } finally {
      setBusy(false)
    }
  }
  const option = (value: PhaseFocus, label: string, hint: string, disabled = false) => (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={focus === value}
      data-testid={`phase-focus-${value}`}
      onClick={() => setFocus(value)}
      className={cn(
        'flex flex-col gap-0.5 rounded-lg border p-3 text-left transition-colors hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent',
        focus === value && 'border-primary/60 bg-primary/8 ring-1 ring-primary/40',
      )}
    >
      <span className="text-sm font-medium">{label}</span>
      <span className="text-xs leading-snug text-muted-foreground">{hint}</span>
    </button>
  )

  return (
    <Dialog open={proposal !== null} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="phase-dialog">
        <DialogHeader>
          <DialogTitle>{t('phaseDialogTitle', { title })}</DialogTitle>
          <DialogDescription>{t('phaseDialogText')}</DialogDescription>
        </DialogHeader>
        <Field label={t('phaseShare')} hint={t('phaseShareHint')}>
          <div className="flex items-center gap-2">
            <NumberField className="w-28" value={percent} min={10} max={90} decimals={0} step={5} unit="%" onChange={setPercent} aria-label={t('phaseShare')} />
            {PRESETS.map((p) => (
              <Button key={p} size="sm" variant={percent === p ? 'secondary' : 'ghost'} onClick={() => setPercent(p)} data-testid={`phase-share-${p}`}>
                {p} %
              </Button>
            ))}
          </div>
        </Field>
        <Field label={t('phaseFocus')}>
          <div className="grid gap-2 sm:grid-cols-2">
            {option('heat_sources', t('focusHeat'), heatPlaced ? t('focusHeatHint') : t('focusHeatMissing'), !heatPlaced)}
            {option('half', t('focusHalf'), t('focusHalfHint'))}
            {option('spread', t('focusSpread'), t('focusSpreadHint'))}
          </div>
        </Field>
        {preview.length > 0 && valid && (
          <p className="text-sm" data-testid="phase-preview">
            <span className="text-muted-foreground">{t('phasePreview')}: </span>
            {preview.join(' · ')}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || busy} onClick={create} data-testid="phase-create">
            {busy && <Spinner />}
            {t('phaseCreate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
