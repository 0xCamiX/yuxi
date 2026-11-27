// One anemometer reading at the throat of an installed turbine, with the
// conditions of that moment. Required fields are marked next to the field
// after the first attempt to save.

import { useState } from 'react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, NumberField, SelectField, Spinner, TextField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { isMac } from '@yuxi/ui/lib/keys'
import type { ModelCalibration } from '@yuxi/ui/lib/types'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { missingFields, nextReading, toMeasurement, type MeasurementDraft, type RequiredField } from './measurement'

export function MeasurementDialog({ initial, models, open, onClose, onSaved }: {
  initial: MeasurementDraft
  models: ModelCalibration[]
  open: boolean
  onClose: () => void
  /** Called after each successful save with what was typed, so the next reading can start from the same site. */
  onSaved: (draft: MeasurementDraft) => Promise<void>
}) {
  const t = useT('calibration')
  const tc = useT('common')
  const [draft, setDraft] = useState(initial)
  const [attempted, setAttempted] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<MeasurementDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const editing = draft.id !== ''
  const missing = missingFields(draft)
  const error = (field: RequiredField) => (attempted && missing.has(field) ? (field === 'throatSpeedMs' ? t('errorSpeed') : tc('required')) : undefined)

  const save = async (another: boolean) => {
    if (busy) return
    const measurement = toMeasurement(draft)
    if (!measurement) {
      setAttempted(true)
      return
    }
    setBusy(true)
    const saved = await attempt(() => call('measurement_save', { measurement }), { success: t('readingSaved') })
    if (saved) {
      await onSaved(draft)
      if (another) {
        setDraft(nextReading(draft))
        setAttempted(false)
      } else onClose()
    }
    setBusy(false)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-2xl"
        data-testid="measurement-dialog"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (isMac ? e.metaKey : e.ctrlKey)) {
            e.preventDefault()
            save(false)
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{editing ? t('editReading') : t('newReading')}</DialogTitle>
          <DialogDescription>{t('readingHint')}</DialogDescription>
        </DialogHeader>
        <FieldGrid columns={3}>
          <Field label={t('model')} span={2}>
            <SelectField value={draft.modelId} options={models.map((m) => ({ value: m.modelId, label: m.name }))} onChange={(modelId) => set({ modelId })} />
          </Field>
          <Field label={tc('date')} error={error('date')}>
            <TextField type="date" value={draft.date} onChange={(date) => set({ date })} />
          </Field>
          <Field label={t('site')} span={3} error={error('site')}>
            <TextField value={draft.site} onChange={(site) => set({ site })} placeholder={t('sitePlaceholder')} autoFocus={!editing && draft.site === ''} />
          </Field>
          <Field label={t('throatSpeed')} hint={t('throatSpeedHint')} error={error('throatSpeedMs')}>
            <NumberField value={draft.throatSpeedMs} min={0} decimals={2} optional unit={t('unitMs')} onChange={(throatSpeedMs) => set({ throatSpeedMs })} />
          </Field>
          <Field label={t('pointsMeasured')} hint={t('pointsMeasuredHint')} error={error('pointsMeasured')}>
            <NumberField value={draft.pointsMeasured} min={1} decimals={0} optional onChange={(v) => set({ pointsMeasured: v === null ? null : Math.round(v) })} />
          </Field>
          <Field label={t('outdoorWind')} hint={t('outdoorWindHint')} error={error('windMs')}>
            <NumberField value={draft.windMs} min={0} decimals={1} optional unit={t('unitMs')} onChange={(windMs) => set({ windMs })} />
          </Field>
          <Field label={t('indoorTemp')} error={error('indoorTempC')}>
            <NumberField value={draft.indoorTempC} decimals={1} optional unit={t('unitCelsius')} onChange={(indoorTempC) => set({ indoorTempC })} />
          </Field>
          <Field label={t('outdoorTemp')} error={error('outdoorTempC')}>
            <NumberField value={draft.outdoorTempC} decimals={1} optional unit={t('unitCelsius')} onChange={(outdoorTempC) => set({ outdoorTempC })} />
          </Field>
          <Field label={t('stackHeight')} hint={t('stackHeightHint')} error={error('stackHeightM')}>
            <NumberField value={draft.stackHeightM} min={0} decimals={2} optional unit={t('unitMetres')} onChange={(stackHeightM) => set({ stackHeightM })} />
          </Field>
          <Field label={t('altitude')} error={error('altitudeM')}>
            <NumberField value={draft.altitudeM} decimals={0} optional unit={t('unitAltitude')} onChange={(altitudeM) => set({ altitudeM })} />
          </Field>
          <Field label={t('inletArea')} span={2} hint={t('inletAreaHint')}>
            <NumberField value={draft.inletAreaM2} min={0} decimals={2} optional unit={t('unitSquareMetres')} placeholder={tc('optional')} onChange={(inletAreaM2) => set({ inletAreaM2 })} />
          </Field>
          <Field label={tc('notes')} span={3}>
            <TextField value={draft.note} onChange={(note) => set({ note })} placeholder={t('notePlaceholder')} />
          </Field>
        </FieldGrid>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          {!editing && (
            <Button variant="outline" onClick={() => save(true)} disabled={busy} data-testid="measurement-save-another">
              {t('saveAndAddAnother')}
            </Button>
          )}
          <Tip label={t('saveReading')} keys="mod+enter">
            <Button onClick={() => save(false)} disabled={busy} data-testid="measurement-save">
              {busy && <Spinner />}
              {t('saveReading')}
            </Button>
          </Tip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
