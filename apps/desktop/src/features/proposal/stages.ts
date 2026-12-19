// Stages of a proposal installed in two phases: phase 1, what phase 2 adds,
// and both together. Shared by the proposal and simulation steps, which show
// the same stage, and the air each stage moves.

import { useEffect, useState } from 'react'
import { create } from 'zustand'
import type { FlowField, Proposal, SimResult } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'
import { firstPhaseOf } from '@/lib/proposals'

/** Which stage of a proposal in two phases is drawn. */
export type PhaseStage = 'first' | 'second' | 'complete'

export interface StageOption {
  value: PhaseStage
  proposal: Proposal | null
  /** The open proposal as it is: the only stage edited on the view. */
  editable: boolean
}

export interface PhaseStages {
  options: StageOption[]
  /** The stage the open proposal is. */
  own: PhaseStage
  stage: PhaseStage
  /** Proposal of the stage shown; null while phase 2 is computed. */
  shown: Proposal | null
  setStage: (stage: PhaseStage) => void
  /** Units of phase 1 the complete proposal lacks in the same place; the complete stage adds them. */
  strayUnits: number
}

/** The stage picked, per open proposal: opening another one shows its own stage again. */
const useStageChoice = create<{ id: string; stage: PhaseStage } | null>(() => null)

/** The stages of `proposal`, or null when it is not split in two phases. */
export function usePhaseStages(proposals: Proposal[], proposal: Proposal | null): PhaseStages | null {
  const first = proposal?.phase ? proposal : proposal ? firstPhaseOf(proposals, proposal) : null
  const complete = proposal?.phase ? (proposals.find((p) => p.id === proposal.phase?.of) ?? null) : first ? proposal : null
  const key = first && complete ? JSON.stringify([first, complete]) : ''
  const [derived, setDerived] = useState<{ key: string; proposal: Proposal; complete: Proposal; strayUnits: number } | null>(null)
  useEffect(() => {
    if (!key) return
    const [f, c] = JSON.parse(key) as [Proposal, Proposal]
    let current = true
    call('proposal_second_phase', { first: f, complete: c })
      .then((r) => current && setDerived({ key, ...r }))
      .catch(() => current && setDerived(null))
    return () => {
      current = false
    }
  }, [key])
  const choice = useStageChoice()
  if (!first || !complete || !proposal) return null
  const fresh = derived?.key === key ? derived : null
  const own: PhaseStage = proposal.phase ? 'first' : 'complete'
  const strayUnits = fresh?.strayUnits ?? 0
  const options: StageOption[] = [
    { value: 'first', proposal: first, editable: own === 'first' },
    { value: 'second', proposal: fresh?.proposal ?? null, editable: false },
    // With units of phase 1 out of place, the complete stage has more than the open proposal: it is only drawn.
    { value: 'complete', proposal: fresh?.complete ?? complete, editable: own === 'complete' && strayUnits === 0 },
  ]
  const stage = choice && choice.id === proposal.id ? choice.stage : own
  return {
    options,
    own,
    stage,
    shown: options.find((o) => o.value === stage)?.proposal ?? null,
    setStage: (next) => useStageChoice.setState({ id: proposal.id, stage: next }, true),
    strayUnits,
  }
}

/**
 * The air a proposal moves in one scenario, as the 3D view animates it, and
 * the results of that run. Recomputed shortly after the proposal changes.
 */
export function useStageField(projectId: string, scenarioId: string | undefined, proposal: Proposal | null, enabled: boolean, revision: unknown = null) {
  const key = enabled && proposal && scenarioId ? JSON.stringify(proposal) : ''
  const [state, setState] = useState<{ key: string; field: FlowField; result: SimResult } | null>(null)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!key || !scenarioId) return
    let current = true
    const timer = setTimeout(() => {
      setLoading(true)
      call('flow_field', { projectId, scenarioId, variant: 'proposed', proposal: JSON.parse(key) as Proposal })
        .then((r) => current && setState({ key: `${scenarioId}|${key}`, ...r }))
        .catch(() => current && setState(null))
        .finally(() => current && setLoading(false))
    }, 350)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [key, projectId, scenarioId, revision])
  // A field of another proposal or scenario stays on screen until the new one arrives.
  return { field: key ? (state?.field ?? null) : null, result: key && state?.key === `${scenarioId}|${key}` ? state.result : null, loading }
}
