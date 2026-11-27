// Calibration against real installations. Each anemometer reading is compared
// with what the model predicts under the same conditions; the median of
// measured / simulated is the factor suggested for the turbine model.

import { useCallback, useEffect, useRef, useState } from 'react'
import { LibraryIcon, PlusIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { EmptyState, ErrorState, LoadingState, Tip } from '@yuxi/ui/components/fields'
import { useLocale, useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import type { EvaluatedMeasurement, ModelCalibration } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { AppShell, Page, RequireRole, confirm } from '@/components/shell'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { navigate, routes } from '@/lib/routes'
import { useShortcuts } from '@/lib/shortcuts'
import { MeasurementDialog } from './MeasurementDialog'
import { draftOf, emptyDraft, nextReading, type MeasurementDraft } from './measurement'
import { ModelCard } from './ModelCard'

function Content() {
  const t = useT('calibration')
  const tc = useT('common')
  const f = useUnits()
  const locale = useLocale()
  const [models, setModels] = useState<ModelCalibration[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<{ draft: MeasurementDraft; key: number; open: boolean } | null>(null)
  const lastTyped = useRef<MeasurementDraft | null>(null)
  const nextKey = useRef(0)

  const load = useCallback(async () => {
    try {
      setModels(await call('measurements_list'))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])

  /** Runs a change and reads the measurements again, whether it worked or not. */
  const change = async (task: () => Promise<unknown>, success: string) => {
    setBusy(true)
    await attempt(task, { success })
    await load()
    setBusy(false)
  }

  const openDialog = (draft: MeasurementDraft) => setDialog({ draft, key: ++nextKey.current, open: true })
  const addReading = (modelId?: string) => {
    if (!models || models.length === 0 || dialog?.open) return
    const exists = (id: string) => models.some((m) => m.modelId === id)
    const last = lastTyped.current
    // The site data of the previous reading is kept: several are usually taken in a row.
    const start = last ? nextReading(last) : emptyDraft('')
    openDialog({ ...start, modelId: modelId ?? (exists(start.modelId) ? start.modelId : models[0].modelId) })
  }

  const remove = async (reading: EvaluatedMeasurement) => {
    const m = reading.measurement
    if (!(await confirm({ title: t('deleteTitle', { date: formatDate(m.date, locale), site: m.site }), description: tc('cannotUndo'), destructive: true }))) return
    await change(() => call('measurement_delete', { id: m.id }), t('readingDeleted'))
  }

  const apply = async (model: ModelCalibration, factor: number) => {
    const ok = await confirm({
      title: t('applyTitle', { factor: f.num(factor, 2), name: model.name }),
      description: t('applyText', { current: f.num(model.currentFactor, 2) }),
      confirmLabel: t('applyConfirm'),
    })
    if (ok) await change(() => call('calibration_apply', { modelId: model.modelId }), t('factorApplied', { name: model.name }))
  }

  const actions = useRef({ addReading })
  actions.current = { addReading }
  useShortcuts([{ id: 'calibration-new', keys: 'n', group: 'general', label: t('newReading'), run: () => actions.current.addReading() }], [t])

  return (
    <Page
      title={t('title')}
      description={t('description')}
      width="wide"
      actions={
        <Tip label={t('newReading')} keys="n">
          <Button onClick={() => addReading()} disabled={!models || models.length === 0} data-testid="measurement-new">
            <PlusIcon />
            {t('newReading')}
          </Button>
        </Tip>
      }
    >
      <div className="flex flex-col gap-4" data-testid="calibration-screen">
        {!models && error ? (
          <ErrorState error={error} onRetry={load} />
        ) : !models ? (
          <LoadingState label={t('loading')} />
        ) : models.length === 0 ? (
          <EmptyState icon={LibraryIcon} title={t('noModelsTitle')} description={t('noModelsText')}>
            <Button variant="outline" onClick={() => navigate(routes.catalog())}>
              {t('goToCatalog')}
            </Button>
          </EmptyState>
        ) : (
          models.map((model) => <ModelCard key={model.modelId} model={model} busy={busy} onAdd={addReading} onEdit={(reading) => !dialog?.open && openDialog(draftOf(reading.measurement))} onDelete={remove} onApply={apply} />)
        )}
      </div>
      {dialog && models && (
        <MeasurementDialog
          key={dialog.key}
          initial={dialog.draft}
          models={models}
          open={dialog.open}
          onClose={() => setDialog((d) => d && { ...d, open: false })}
          onSaved={async (draft) => {
            lastTyped.current = draft
            await load()
          }}
        />
      )}
    </Page>
  )
}

export default function CalibrationScreen() {
  return (
    <AppShell section="calibration">
      <RequireRole minimum="engineer">
        <Content />
      </RequireRole>
    </AppShell>
  )
}
