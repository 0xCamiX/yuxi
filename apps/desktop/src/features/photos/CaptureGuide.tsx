// The capture guide: which shots the reconstruction expects, which are
// covered, and which the advisor declares not applicable.

import { CircleAlertIcon, CircleCheckIcon, CircleDashedIcon, CircleSlashIcon } from 'lucide-react'
import { CheckboxField, Notice, Section } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { ShotStatus } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'

function ShotMark({ shot }: { shot: ShotStatus }) {
  const t = useT('photos')
  if (shot.photos > 0) return <CircleCheckIcon className="size-4 shrink-0 text-success" aria-label={t('guideStateDone')} />
  if (shot.skipped) return <CircleSlashIcon className="size-4 shrink-0 text-muted-foreground" aria-label={t('guideStateSkipped')} />
  if (shot.missing) return <CircleAlertIcon className="size-4 shrink-0 text-warning" aria-label={t('guideStateMissing')} />
  return <CircleDashedIcon className="size-4 shrink-0 text-muted-foreground/60" aria-label={t('guideStateOptional')} />
}

export function CaptureGuide({ guide, hasPhotos, onSkip }: { guide: ShotStatus[]; hasPhotos: boolean; onSkip: (shot: string, skipped: boolean) => void }) {
  const t = useT('photos')
  const te = useT('enums')
  const f = useUnits()
  const missing = guide.filter((g) => g.missing).length

  return (
    <Section title={t('guideTitle')} description={t('guideDescription')}>
      <div className="flex flex-col gap-3" data-testid="capture-guide">
        <ul className="flex flex-col">
          {guide.map((g) => (
            <li key={g.shot} className="flex items-start gap-2 border-b border-border/60 py-1.5 last:border-0" data-shot={g.shot} data-missing={g.missing || undefined}>
              <span className="mt-0.5">
                <ShotMark shot={g} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm">{te.dyn(`shot.${g.shot}`)}</span>
                <span className="text-xs leading-snug text-muted-foreground">{te.dyn(`shotHint.${g.shot}`)}</span>
              </span>
              {g.photos > 0 && <span className="text-sm text-muted-foreground tabular-nums">{f.num(g.photos)}</span>}
              {g.required && g.photos === 0 && <CheckboxField checked={g.skipped} label={t('guideNotApplicable')} onChange={(skipped) => onSkip(g.shot, skipped)} className="shrink-0 [&_label]:text-xs [&_label]:text-muted-foreground" />}
            </li>
          ))}
        </ul>
        {missing > 0 && hasPhotos && <Notice tone="warning">{t.n('guideMissing', missing)}</Notice>}
      </div>
    </Section>
  )
}
