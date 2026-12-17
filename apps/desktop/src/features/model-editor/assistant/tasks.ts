// What is still unconfirmed in a model, in the order it is best asked: the
// facade bearing, the roof, the ceiling, each opening, heat source and existing
// ventilation item with missing data, and finally the open questions that none
// of those steps settles.

import type { BuildingModel, ExistingVentilation, Opening } from '@yuxi/ui/lib/types'
import { questionTopic, type QuestionTopic } from '../questions'

export type Task =
  | { key: string; kind: 'bearing' }
  | { key: string; kind: 'roof' }
  | { key: string; kind: 'ceiling' }
  | { key: string; kind: 'opening'; id: string }
  | { key: string; kind: 'heat'; id: string }
  | { key: string; kind: 'vent'; id: string }
  | { key: string; kind: 'question'; id: string }

/** The figure the simulation needs from an existing ventilation item, by kind. */
export function ventSizeMissing(item: ExistingVentilation): boolean {
  // A supply fan also needs its wall, but its flow counts without one: the assistant only asks for the flow.
  return item.kind === 'wind_turbine' ? !item.throatCm : item.kind === 'roof_opening' ? !item.areaM2 : !item.flowM3h
}

export function openingNeedsData(opening: Opening, threshold: number): boolean {
  return opening.pendingFields.length > 0 || (opening.origin === 'ai' && opening.confidence < threshold)
}

function taskKeyFor(topic: QuestionTopic): string {
  switch (topic.kind) {
    case 'bearing': return 'bearing'
    case 'ridge': return 'roof'
    case 'ceiling': return 'ceiling'
    case 'opening': return `opening:${topic.id}`
    case 'heat': return `heat:${topic.id}`
  }
}

export function pendingTasks(model: BuildingModel, threshold: number): Task[] {
  const tasks: Task[] = []
  const open = model.questions.filter((q) => !q.resolved)
  const topics = open.map((q) => questionTopic(q, model))
  const asked = (kind: QuestionTopic['kind']) => topics.some((topic) => topic?.kind === kind)

  if (asked('bearing')) tasks.push({ key: 'bearing', kind: 'bearing' })
  if (model.roof.confidence < threshold || asked('ridge')) tasks.push({ key: 'roof', kind: 'roof' })
  const ceiling = model.roof.ceiling
  if (ceiling.exists && ((ceiling.connection === 'grilles' && ceiling.grilleAreaM2 <= 0) || asked('ceiling'))) tasks.push({ key: 'ceiling', kind: 'ceiling' })
  for (const opening of model.openings) if (openingNeedsData(opening, threshold)) tasks.push({ key: `opening:${opening.id}`, kind: 'opening', id: opening.id })
  for (const source of model.heatSources) if (source.powerKw === null) tasks.push({ key: `heat:${source.id}`, kind: 'heat', id: source.id })
  for (const item of model.existingVentilation) if (ventSizeMissing(item)) tasks.push({ key: `vent:${item.id}`, kind: 'vent', id: item.id })
  // Questions that no step above resolves when it is confirmed.
  open.forEach((question, i) => {
    const topic = topics[i]
    const covered = topic !== null && tasks.some((task) => task.key === taskKeyFor(topic))
    if (!covered) tasks.push({ key: `question:${question.id}`, kind: 'question', id: question.id })
  })
  return tasks
}

/** Element the 3D view highlights while the task is on screen. */
export function taskFocus(task: Task | undefined): string | null {
  return task && (task.kind === 'opening' || task.kind === 'heat' || task.kind === 'vent') ? task.id : null
}
