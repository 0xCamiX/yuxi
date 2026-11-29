// Project step "3D model": the editor of the building model, or the way to
// get a first model when the project has none yet.

import { useState } from 'react'
import { BoxIcon, CameraIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { EmptyState, Spinner, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { StepScroll } from '@/features/workspace/layout'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { attempt } from '@/lib/notify'
import { useBundle, useProject } from '@/stores/project'
import { ModelEditor } from './ModelEditor'

function NoModel() {
  const t = useT('model')
  const { project } = useBundle()
  const run = useProject((s) => s.run)
  const goTo = useWorkspaceNav((s) => s.goTo)
  const [creating, setCreating] = useState(false)
  // The base model is the shell of the site measurements: it needs all three.
  const { lengthM, widthM, eaveHeightM } = project.measurements
  const measured = [lengthM, widthM, eaveHeightM].every((value) => value !== null && value > 0)

  const createBase = async () => {
    setCreating(true)
    await attempt(() => run('model_create_base', { projectId: project.id }), { success: t('baseCreated') })
    setCreating(false)
  }

  return (
    <StepScroll width="narrow">
      <EmptyState icon={BoxIcon} title={t('emptyTitle')} description={t('emptyText')} className="mt-10" >
        <Button onClick={() => goTo('photos')} data-testid="model-go-photos">
          <CameraIcon data-icon="inline-start" />
          {t('goToPhotos')}
        </Button>
        {measured ? (
          <Tip label={t('createBaseHint')}>
            <Button variant="outline" disabled={creating} onClick={createBase} data-testid="model-create-base">
              {creating && <Spinner />}
              {t('createBase')}
            </Button>
          </Tip>
        ) : (
          <Button variant="outline" onClick={() => goTo('site')} data-testid="model-go-site">
            {t('goToSite')}
          </Button>
        )}
        {!measured && <p className="basis-full text-xs text-muted-foreground">{t('createBaseNeedsMeasurements')}</p>}
      </EmptyState>
    </StepScroll>
  )
}

export default function ModelStep() {
  const bundle = useBundle()
  if (!bundle.model) {
    return (
      <div className="h-full" data-testid="model-step">
        <NoModel />
      </div>
    )
  }
  // Keyed by project: another project starts with a clean draft and history.
  return <ModelEditor key={bundle.project.id} bundle={bundle} saved={bundle.model} />
}
