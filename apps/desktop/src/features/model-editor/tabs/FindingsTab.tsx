// Everything the validation found, errors first. Each finding leads to the
// element it is about.

import { CircleAlertIcon, CircleCheckIcon, TriangleAlertIcon } from 'lucide-react'
import { EmptyState } from '@yuxi/ui/components/fields'
import { useMessage, useT } from '@yuxi/ui/i18n'
import type { Finding } from '@yuxi/ui/lib/types'

const GENERAL = { envelope: 'elementEnvelope', roof: 'elementRoof', openings: 'elementOpenings', questions: 'elementQuestions' } as const

function FindingList({ title, findings, onLocate }: { title: string; findings: Finding[]; onLocate: (element: string) => void }) {
  const t = useT('model')
  const say = useMessage()
  if (findings.length === 0) return null
  const error = findings[0].severity === 'error'
  const Icon = error ? CircleAlertIcon : TriangleAlertIcon
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className="flex flex-col overflow-hidden rounded-lg border bg-card">
        {findings.map((finding, i) => (
          <li key={i} className="border-b last:border-b-0">
            <button
              type="button"
              className="flex w-full items-start gap-2.5 px-3 py-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:bg-muted"
              onClick={() => onLocate(finding.element)}
              aria-label={t('goToElement', { element: finding.element in GENERAL ? t(GENERAL[finding.element as keyof typeof GENERAL]) : finding.element })}
            >
              <Icon className={error ? 'mt-0.5 size-4 shrink-0 text-destructive' : 'mt-0.5 size-4 shrink-0 text-warning'} />
              <span className="min-w-0 flex-1 leading-snug">
                <span className="font-medium">{finding.element in GENERAL ? t(GENERAL[finding.element as keyof typeof GENERAL]) : finding.element}</span>
                <span className="text-muted-foreground"> · </span>
                {say(finding.message)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function FindingsTab({ findings, onLocate }: { findings: Finding[]; onLocate: (element: string) => void }) {
  const t = useT('model')
  const errors = findings.filter((finding) => finding.severity === 'error')
  const warnings = findings.filter((finding) => finding.severity === 'warning')
  if (findings.length === 0) return <EmptyState icon={CircleCheckIcon} title={t('findingsEmptyTitle')} description={t('findingsEmptyText')} />
  return (
    <div className="flex flex-col gap-4" data-testid="model-findings">
      <FindingList title={t.n('errorsTitle', errors.length)} findings={errors} onLocate={onLocate} />
      <FindingList title={t.n('warningsTitle', warnings.length)} findings={warnings} onLocate={onLocate} />
    </div>
  )
}
