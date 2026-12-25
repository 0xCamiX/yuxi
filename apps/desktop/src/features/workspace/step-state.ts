// What the stepper says about each step, derived from the bundle alone: the
// core holds the facts, this only reads them.

import type { Translator } from '@yuxi/ui/i18n'
import type { ProjectBundle } from '@yuxi/ui/lib/types'
import { activeProposal, hasMeasures, turbineCount } from '@/lib/proposals'
import { PROJECT_STEPS, type ProjectStep } from '@/lib/routes'

export type StepState = 'complete' | 'attention' | 'empty'

export interface StepStatus {
  state: StepState
  /** One line, already translated, that explains the state. */
  hint: string
}

export function isStep(value: string | null): value is ProjectStep {
  return value !== null && (PROJECT_STEPS as string[]).includes(value)
}

/** The three measurements every model starts from. */
export function hasSiteMeasurements(bundle: ProjectBundle): boolean {
  const m = bundle.project.measurements
  return [m.lengthM, m.widthM, m.eaveHeightM].every((v) => v !== null && v > 0)
}

export function stepStatuses(bundle: ProjectBundle, t: Translator<'workspace'>): Record<ProjectStep, StepStatus> {
  const { project, photos, guide, model, simulation, reports } = bundle
  const status = (state: StepState, hint: string): StepStatus => ({ state, hint })

  const m = project.measurements
  const measured = [m.lengthM, m.widthM, m.eaveHeightM].filter((v) => v !== null && v > 0).length
  const site =
    measured === 3 && project.consent.granted
      ? status('complete', t('hintSiteComplete'))
      : measured === 3
        ? status('attention', t('hintSiteConsent'))
        : measured > 0 || project.consent.granted
          ? status('attention', t('hintSiteMeasurements'))
          : status('empty', t('hintSiteEmpty'))

  const missingShots = guide.filter((g) => g.missing).length
  const photosStatus =
    photos.length === 0 ? status('empty', t('hintPhotosEmpty')) : missingShots > 0 ? status('attention', t.n('hintPhotosMissing', missingShots)) : status('complete', t.n('hintPhotosComplete', photos.length))

  const errors = model ? model.findings.filter((f) => f.severity === 'error').length : 0
  const modelStatus = !model
    ? status('empty', t('hintModelEmpty'))
    : errors > 0
      ? status('attention', t.n('hintModelErrors', errors))
      : status('complete', t('hintModelComplete', { version: model.version.version }))

  const scenarios = project.scenarios.length
  const climate =
    scenarios === 0
      ? project.climate
        ? status('attention', t('hintClimateNoScenarios'))
        : status('empty', t('hintClimateEmpty'))
      : !project.climate
        ? status('attention', t('hintClimateManual'))
        : !project.scenarios.some((s) => s.isDesign)
          ? status('attention', t('hintClimateNoDesign'))
          : status('complete', t.n('hintClimateComplete', scenarios))

  const simulationStatus = !simulation
    ? status('empty', t('hintSimulationEmpty'))
    : model && simulation.modelVersion !== model.version.version
      ? status('attention', t('hintSimulationStale'))
      : status('complete', t('hintSimulationComplete'))

  const open = activeProposal(project)
  const turbines = turbineCount(open)
  const fans = open?.supplyFans.length ?? 0
  const proposal =
    turbines > 0
      ? status('complete', t.n('hintProposalComplete', turbines))
      : fans > 0
        ? status('complete', t.n('hintProposalSupply', fans))
        : hasMeasures(open)
          ? status('complete', t(open?.roofCoating ? 'hintProposalCoating' : 'hintProposalInstalled'))
          : status('empty', t('hintProposalEmpty'))

  const report = reports.length > 0 ? status('complete', t.n('hintReportComplete', reports.length)) : status('empty', t('hintReportEmpty'))

  return { site, photos: photosStatus, model: modelStatus, climate, simulation: simulationStatus, proposal, report }
}

/**
 * Where to land when the address names no step: the first one that is not
 * complete. Until there is a model the work is in the capture steps (the
 * analysis starts from the photos); once there is one, they are behind.
 */
export function initialStep(bundle: ProjectBundle, statuses: Record<ProjectStep, StepStatus>): ProjectStep {
  const incomplete = (steps: ProjectStep[]) => steps.find((s) => statuses[s].state !== 'complete')
  if (!bundle.model) return incomplete(['site', 'photos']) ?? 'photos'
  return incomplete(PROJECT_STEPS.filter((s) => s !== 'site' && s !== 'photos')) ?? 'report'
}
