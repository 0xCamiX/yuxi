// The project's simulation, kept fresh. The core owns the numbers: this hook
// asks for them again whenever something the engine reads has been saved
// (model version, scenarios, parameters, proposal, site).

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Finding, ProjectBundle, SimResult, Simulation } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'
import { activeProposal } from '@/lib/proposals'
import { useBundle, useProject } from '@/stores/project'

/** The building as it is today, or with the proposal's turbines and louvers. */
export type Variant = 'current' | 'proposed'

/** Changes only when a saved input of the engine changes (not on every `updatedAt` bump). */
export function simulationSignature(bundle: ProjectBundle): string {
  const { scenarios, parameters, location } = bundle.project
  // Only the proposal that is open reaches the engine: editing another one does not simulate again.
  return `${bundle.model?.version.version ?? 0}|${JSON.stringify([scenarios, parameters, activeProposal(bundle.project), location.altitudeM, location.terrain, location.shelter])}`
}

/** Findings that make the core refuse to simulate. */
export function blockingFindings(bundle: ProjectBundle): Finding[] {
  return bundle.model?.findings.filter((f) => f.severity === 'error') ?? []
}

/** Whether the project has what the engine needs: a valid model and at least one scenario. */
export function canSimulate(bundle: ProjectBundle): boolean {
  return !!bundle.model && bundle.project.scenarios.length > 0 && blockingFindings(bundle).length === 0
}

export function resultFor(results: SimResult[] | null | undefined, scenarioId: string | undefined): SimResult | null {
  return results?.find((r) => r.scenarioId === scenarioId) ?? null
}

export interface SimulationState {
  simulation: Simulation | null
  running: boolean
  error: unknown
  /** Runs it again now, with what is saved. */
  run: () => void
}

/** Simulates on mount and after every saved change, while `enabled`. */
export function useSimulation(enabled: boolean): SimulationState {
  const bundle = useBundle()
  const refresh = useProject((s) => s.refresh)
  const projectId = bundle.project.id
  const signature = useMemo(() => simulationSignature(bundle), [bundle])
  const [simulation, setSimulation] = useState<Simulation | null>(bundle.simulation)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!enabled) return setRunning(false)
    let current = true
    setRunning(true)
    call('simulate', { projectId })
      .then((result) => {
        if (!current) return
        setSimulation(result)
        setError(null)
        // The first simulation moves the project to "simulated": fetch it so the workspace shows it.
        const latest = useProject.getState().bundle
        if (latest && (!latest.simulation || latest.project.status === 'capture' || latest.project.status === 'model')) refresh().catch(() => undefined)
      })
      .catch((e: unknown) => {
        if (!current) return
        setSimulation(null)
        setError(e)
      })
      .finally(() => {
        if (current) setRunning(false)
      })
    return () => {
      current = false
    }
  }, [enabled, projectId, signature, tick, refresh])

  const run = useCallback(() => setTick((n) => n + 1), [])
  return { simulation, running, error, run }
}
