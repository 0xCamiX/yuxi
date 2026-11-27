// Step 1: what was learned on the visit. One auto-saved draft of the project,
// edited by independent sections.

import { useT } from '@yuxi/ui/i18n'
import { notify } from '@/lib/notify'
import { useDraft } from '@/lib/save-queue'
import { useBundle, useProject } from '@/stores/project'
import { StepScroll } from '@/features/workspace/layout'
import { ConsentSection } from './ConsentSection'
import { BudgetSection, DesignSection, LoadsSection } from './DesignSection'
import { LocationSection } from './LocationSection'
import { MeasurementsSection } from './MeasurementsSection'
import { ProjectSection } from './ProjectSection'

export default function SiteStep() {
  const t = useT('site')
  const bundle = useBundle()
  const saveProject = useProject((s) => s.saveProject)
  const { value: project, change } = useDraft(bundle.project, saveProject, (e) => notify.error(e))

  return (
    <StepScroll width="wide">
      <div className="flex flex-col gap-4" data-testid="site-step">
        <header className="flex flex-col gap-0.5">
          <h2 className="text-base font-semibold">{t('title')}</h2>
          <p className="text-sm text-muted-foreground">{t('description')}</p>
        </header>
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            <ProjectSection project={project} change={change} />
            <MeasurementsSection project={project} change={change} />
            <DesignSection project={project} change={change} />
            <LoadsSection project={project} change={change} />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <LocationSection project={project} change={change} photos={bundle.photos} />
            <ConsentSection project={project} change={change} />
            <BudgetSection project={project} change={change} spentUsd={bundle.spentUsd} />
          </div>
        </div>
      </div>
    </StepScroll>
  )
}
