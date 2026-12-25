// The proposals of a project. A project keeps several: drafts and, at most,
// one final. One of them is "active": open in the editor and used by the
// simulation and the report. The core enforces the same rules on save.

import type { BuildingModel, Project, Proposal } from '@yuxi/ui/lib/types'
import { spanAndRidge } from '@yuxi/ui/lib/geometry'

type WithProposals = Pick<Project, 'proposals' | 'activeProposalId'>

/** The proposal open in the editor, if the project has any. */
export function activeProposal(project: WithProposals): Proposal | null {
  return project.proposals.find((p) => p.id === project.activeProposalId) ?? null
}

/** Whether the proposal changes anything in the building: turbines, supply fans, thermal paint or the fans on site. */
export function hasMeasures(proposal: Proposal | null | undefined): boolean {
  return !!proposal && (proposal.groups.some((g) => g.quantity > 0) || proposal.roofCoating !== null || proposal.supplyFans.length > 0 || (proposal.installedFans?.length ?? 0) > 0)
}

export function turbineCount(proposal: Proposal | null | undefined): number {
  return proposal?.groups.reduce((n, g) => n + g.quantity, 0) ?? 0
}

/** First free id: P1, P2… */
export function nextProposalId(proposals: Proposal[]): string {
  let n = 1
  while (proposals.some((p) => p.id === `P${n}`)) n++
  return `P${n}`
}

export function emptyProposal(id: string): Proposal {
  return { id, title: '', status: 'draft', groups: [], inletLouvers: [], supplyFans: [], installedFans: [], roofCoating: null, includesLabor: false, note: '' }
}

/** Adds a proposal as a draft and opens it. Returns its id. */
export function addProposal(project: WithProposals, content: Partial<Proposal> = {}): string {
  const id = nextProposalId(project.proposals)
  project.proposals.push({ ...emptyProposal(id), ...structuredClone(content), id, status: 'draft' })
  project.activeProposalId = id
  return id
}

/** Removes a proposal; if it was the open one, the first that remains opens. */
export function removeProposal(project: WithProposals, id: string) {
  project.proposals = project.proposals.filter((p) => p.id !== id)
  if (project.activeProposalId === id) project.activeProposalId = project.proposals[0]?.id ?? null
}

/** Marks one proposal as the final one (or back as a draft); the others become drafts. */
export function setFinalProposal(project: WithProposals, id: string, final: boolean) {
  for (const p of project.proposals) p.status = final && p.id === id ? 'final' : 'draft'
}

/** Roof surface, mirroring the core's `roof_area` so a draft shows its coated area before it is saved. */
export function roofArea(m: BuildingModel): number {
  const [span, ridge] = spanAndRidge(m)
  const rise = m.roof.shape === 'flat' ? 0 : Math.max(m.envelope.ridgeHeightM - m.envelope.eaveHeightM, 0)
  switch (m.roof.shape) {
    case 'flat':
      return span * ridge
    case 'mono_pitch':
      return ridge * Math.hypot(span, rise)
    case 'gable':
      return 2 * ridge * Math.hypot(span / 2, rise)
    case 'half_hip':
    case 'hip': {
      // Flat faces: the plan of the sides and of the ends, each stretched by its pitch.
      const end = Math.max(Math.min(span / 2, ridge / 2), 1e-9)
      const ends = ((m.roof.shape === 'hip' ? 2 : 1) * span * end) / 2
      return (span * ridge - ends) * Math.hypot(1, rise / Math.max(span / 2, 1e-9)) + ends * Math.hypot(1, rise / end)
    }
    case 'arched': {
      const n = 64
      let length = 0
      let previous = 0
      for (let i = 1; i <= n; i++) {
        const t = i / n
        const z = rise * (1 - (2 * t - 1) ** 2)
        length += Math.hypot(span / n, z - previous)
        previous = z
      }
      return ridge * length
    }
  }
}

/** How many of `total` units a phase with `share` installs, mirroring the core's `units_for`: at least one, never more than all. */
export function unitsFor(total: number, share: number): number {
  const s = Math.min(Math.max(share, 0), 1)
  if (total <= 0 || s <= 0) return 0
  return Math.min(Math.max(Math.round(total * s), 1), total)
}

/** The first phase that takes its equipment from `proposal`, if one was split from it. */
export function firstPhaseOf(proposals: Proposal[], proposal: Proposal): Proposal | null {
  return proposals.find((p) => p.phase?.of === proposal.id) ?? null
}
