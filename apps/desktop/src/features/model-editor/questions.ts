// Questions about the building. Those the AI writes arrive as free text in the
// user's language; those the core raises itself carry a message key, which also
// tells what the question is about without reading its wording.

import { useCallback } from 'react'
import { useMessage } from '@yuxi/ui/i18n'
import type { BuildingModel, Question } from '@yuxi/ui/lib/types'

export type QuestionTopic =
  | { kind: 'bearing' }
  | { kind: 'ridge' }
  | { kind: 'ceiling' }
  | { kind: 'opening'; id: string }
  | { kind: 'heat'; id: string }

const TOPIC_BY_KEY: Record<string, 'bearing' | 'ridge' | 'ceiling' | 'opening'> = {
  'recon.question.facade_bearing': 'bearing',
  'recon.question.ridge_height_unknown': 'ridge',
  'recon.question.ceiling_height_unknown': 'ceiling',
  'recon.question.ceiling_grille_area': 'ceiling',
  'recon.question.confirm_opening': 'opening',
  'recon.question.opening_on_party_wall': 'opening',
}

// Fallback for free-text questions: the words the AI uses in either language.
const WORDS = { bearing: ['bearing', 'rumbo'], ridge: ['ridge', 'cumbrera'], ceiling: ['ceiling', 'cielo raso'] } as const

/** What a question is about, when a step of the assistant answers it; null for a question only the advisor can answer. */
export function questionTopic(question: Question, model: BuildingModel): QuestionTopic | null {
  const byKey = question.message ? TOPIC_BY_KEY[question.message.key] : undefined
  if (byKey === 'opening') {
    const id = question.message?.params?.opening
    return typeof id === 'string' ? { kind: 'opening', id } : null
  }
  if (byKey) return { kind: byKey }
  if (question.message) return null
  const text = question.text.toLowerCase()
  for (const kind of ['bearing', 'ridge', 'ceiling'] as const) if (WORDS[kind].some((word) => text.includes(word))) return { kind }
  // "…the width of V1 …" / "…el ancho de V1 …": a question about the measurements of one opening.
  const opening = model.openings.find((o) => question.text.includes(` of ${o.id} `) || question.text.includes(` de ${o.id} `))
  if (opening) return { kind: 'opening', id: opening.id }
  const source = model.heatSources.find((h) => h.description && question.text.includes(h.description))
  return source ? { kind: 'heat', id: source.id } : null
}

export function sameTopic(a: QuestionTopic | null, b: QuestionTopic): boolean {
  return !!a && a.kind === b.kind && ('id' in a ? a.id : '') === ('id' in b ? b.id : '')
}

/** Marks as resolved the open questions about `topic`, with `answer` where the advisor wrote none. */
export function resolveQuestions(model: BuildingModel, topic: QuestionTopic, answer: string) {
  for (const question of model.questions) {
    if (question.resolved || !sameTopic(questionTopic(question, model), topic)) continue
    question.resolved = true
    if (!question.answer) question.answer = answer
  }
}

/** `text(question)`: the question in the user's language. */
export function useQuestionText(): (question: Question) => string {
  const say = useMessage()
  return useCallback((question) => (question.message ? say(question.message) : question.text), [say])
}
