// Questions about the building: what the AI could not tell from the photos and
// what the core asks while checking the model. Critical ones block the simulation.

import { MessageCircleQuestionIcon } from 'lucide-react'
import { EmptyState, Pill, SwitchField, TextAreaField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Question } from '@yuxi/ui/lib/types'
import { useQuestionText } from '../questions'
import { ElementFindings, ITEM_CARD, type TabProps } from './shared'

export function QuestionsTab({ model, edit, findings }: TabProps) {
  const t = useT('model')
  const text = useQuestionText()
  const update = (id: string, mutate: (q: Question) => void, atomic = false) =>
    edit((m) => {
      const q = m.questions.find((x) => x.id === id)
      if (q) mutate(q)
    }, { atomic })

  if (model.questions.length === 0) return <EmptyState icon={MessageCircleQuestionIcon} title={t('questionsEmptyTitle')} description={t('questionsEmptyText')} />
  return (
    <>
      <ElementFindings findings={findings} elements={['questions']} />
      {model.questions.map((q) => (
        <div key={q.id} className={ITEM_CARD} data-testid={`question-${q.id}`}>
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm leading-snug font-medium">{text(q)}</p>
            {q.internal ? <Pill>{t('notInReport')}</Pill> : q.resolved ? <Pill tone="success">{t('resolved')}</Pill> : q.critical && <Pill tone="danger">{t('blocksSimulation')}</Pill>}
          </div>
          <TextAreaField value={q.answer} rows={2} placeholder={t('answerPlaceholder')} onChange={(v) => update(q.id, (x) => (x.answer = v))} />
          <SwitchField checked={q.resolved} label={t('resolvedLabel')} onChange={(v) => update(q.id, (x) => (x.resolved = v), true)} />
        </div>
      ))}
    </>
  )
}
