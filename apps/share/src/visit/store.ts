// The visits on this phone. They live in the browser's storage and nowhere
// else: the page has no server behind it.

import { emptyVisit, type Visit } from './visit'

const KEY = 'yuxi.visits'

export interface Saved { current: string; visits: Visit[] }

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

export const startVisit = (visitor = '') => emptyVisit(crypto.randomUUID(), today(), visitor)

export function loadVisits(): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '') as Saved
    // A visit saved before a question existed gets it unanswered.
    const visits = saved.visits.map((v) => {
      const blank = emptyVisit(v.id, v.date)
      return { ...blank, ...v, roof: { ...blank.roof, ...v.roof }, ceiling: { ...blank.ceiling, ...v.ceiling }, none: { ...blank.none, ...v.none } }
    })
    if (visits.length > 0) return { current: visits.some((v) => v.id === saved.current) ? saved.current : visits[0]!.id, visits }
  } catch {}
  const first = startVisit()
  return { current: first.id, visits: [first] }
}

/** False when the browser refuses to store (private window, no room left). */
export function saveVisits(saved: Saved): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved))
    return true
  } catch {
    return false
  }
}
