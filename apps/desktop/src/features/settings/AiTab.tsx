// AI: how the installation reaches Claude (own key or vendor-managed proxy),
// which model analyses the photos and how much each project may spend.

import { Field, FieldGrid, NumberField, Section, SelectField, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { AiMode, AiSettings, Settings } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { useSession } from '@/stores/session'
import { AiCredential } from './AiCredential'
import { ChoiceCards } from './ChoiceCards'
import { isHttpUrl } from './state'

const MODES: AiMode[] = ['byok', 'managed']

export function AiTab({ settings, saved, change }: { settings: Settings; saved: Settings; change: (mutate: (draft: Settings) => void) => void }) {
  const t = useT('settings')
  const te = useT('enums')
  const f = useUnits()
  const models = useSession((s) => s.lists?.aiModels) ?? []
  const ai = settings.ai
  const set = (patch: Partial<AiSettings>) => change((d) => Object.assign(d.ai, patch))

  const modelOptions = models.map((m) => ({ value: m.id, label: t('modelOption', { name: m.name, input: f.money(m.inputUsdPerMTok, 'USD'), output: f.money(m.outputUsdPerMTok, 'USD') }) }))
  // A model removed from the list stays visible so the admin sees why it must be replaced.
  if (!models.some((m) => m.id === ai.model)) modelOptions.push({ value: ai.model, label: t('modelUnavailable', { model: ai.model }) })

  const url = ai.managedBaseUrl.trim()
  const urlError = ai.mode === 'managed' && url === '' ? t('errorManagedUrlRequired') : url !== '' && !isHttpUrl(url) ? t('errorManagedUrl') : undefined

  return (
    <div className="flex flex-col gap-4" data-testid="settings-ai">
      <Section title={t('aiModeTitle')} description={t('aiModeHint')}>
        <div className="flex flex-col gap-4">
          <ChoiceCards value={ai.mode} label={t('aiModeTitle')} options={MODES.map((mode) => ({ value: mode, label: te.dyn(`aiMode.${mode}`), description: t.dyn(`aiModeText.${mode}`) }))} onChange={(mode) => set({ mode })} />
          {ai.mode === 'managed' && (
            <Field label={t('managedBaseUrl')} hint={t('managedBaseUrlHint')} error={urlError} className="max-w-xl">
              <TextField type="url" value={ai.managedBaseUrl} onChange={(managedBaseUrl) => set({ managedBaseUrl })} placeholder={t('managedBaseUrlPlaceholder')} />
            </Field>
          )}
        </div>
      </Section>

      <AiCredential modeUnsaved={ai.mode !== saved.ai.mode} />

      <Section title={t('reconstructionTitle')} description={t('reconstructionHint')}>
        <FieldGrid columns={3}>
          <Field label={t('aiModel')} span={3} hint={t('aiModelHint')} className="max-w-xl">
            <SelectField value={ai.model} options={modelOptions} onChange={(model) => set({ model })} />
          </Field>
          <Field label={t('photoResolution')} span={2} hint={t('photoResolutionHint')}>
            <SelectField
              value={ai.photoResolution}
              options={[
                { value: 'high', label: t('resolutionHigh') },
                { value: 'medium', label: t('resolutionMedium') },
              ]}
              onChange={(photoResolution) => set({ photoResolution })}
            />
          </Field>
          <Field label={t('defaultBudget')} hint={t('defaultBudgetHint')}>
            <NumberField value={ai.defaultBudgetUsd} min={0.01} decimals={2} unit={t('unitUsd')} onChange={(v) => v !== null && set({ defaultBudgetUsd: v })} />
          </Field>
        </FieldGrid>
      </Section>
    </div>
  )
}
