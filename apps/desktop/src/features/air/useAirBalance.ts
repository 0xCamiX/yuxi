// How much air the building has to renew in the design scenario, what comes in
// and goes out, and for a proposal what to do about what is missing. Worked out
// by the core on what is being edited, shortly after it changes.

import { useEffect, useState } from 'react'
import type { AirBalance, BuildingModel, Proposal } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'

const DELAY_MS = 450

/** The last answer, shared: the view and the editor of a step usually ask for the same one. */
let last: { key: string; answer: Promise<AirBalance> } | null = null

function balanceOf(key: string, args: { projectId: string; proposal?: Proposal; model?: BuildingModel }): Promise<AirBalance> {
  if (last?.key !== key) last = { key, answer: call('air_balance', args) }
  return last.answer
}

/**
 * `proposal` null asks for the building as it is; `model` replaces the saved
 * one. `revision` changes with anything else the balance depends on: the
 * scenarios, the target or the catalog.
 */
export function useAirBalance(projectId: string, subject: { proposal: Proposal | null; model?: BuildingModel }, enabled: boolean, revision: string) {
  const { proposal, model } = subject
  // Neither the title nor the note moves any air.
  const key = enabled ? JSON.stringify([projectId, revision, proposal && { ...proposal, title: '', note: '', status: 'draft' }, model ?? null]) : ''
  const [state, setState] = useState<{ key: string; balance: AirBalance | null } | null>(null)
  useEffect(() => {
    if (!key) return
    let current = true
    const [id, , p, m] = JSON.parse(key) as [string, string, Proposal | null, BuildingModel | null]
    const timer = setTimeout(() => {
      balanceOf(key, { projectId: id, ...(p ? { proposal: p } : {}), ...(m ? { model: m } : {}) })
        .then((balance) => current && setState({ key, balance }))
        // A model with errors or a project without scenarios has no balance yet.
        .catch(() => current && setState({ key, balance: null }))
    }, DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [key])
  // The last figures stay on screen until the new ones arrive.
  return { balance: key ? (state?.balance ?? null) : null, stale: !!key && state?.key !== key }
}
