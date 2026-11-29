import { Field, FieldGrid, Notice, Section, SelectField, SwitchField, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { SectionProps } from './section-props'

const NOT_RECORDED = '__none__'
const METHODS = ['consentMethodSigned', 'consentMethodEmail', 'consentMethodWhatsapp', 'consentMethodVerbal'] as const

/** Today in the user's time zone, as the calendar day a date field holds. */
function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function ConsentSection({ project, change }: SectionProps) {
  const t = useT('site')
  const consent = project.consent
  // The method is stored as text, as it will read on the report. One recorded in the other language stays selectable.
  const known = METHODS.map((key) => t(key))
  const methods = [{ value: NOT_RECORDED, label: t('consentMethodNone') }, ...[...known, ...(consent.method && !known.includes(consent.method) ? [consent.method] : [])].map((m) => ({ value: m, label: m }))]

  return (
    <Section title={t('consentSection')} description={t('consentDescription')}>
      <div className="flex flex-col gap-3" data-testid="site-consent">
        <Notice tone={consent.granted ? 'success' : 'warning'}>{t('consentNotice')}</Notice>
        <SwitchField
          checked={consent.granted}
          label={t('consentGranted')}
          onChange={(granted) =>
            change((p) => {
              p.consent.granted = granted
              if (granted && !p.consent.date) p.consent.date = today()
            })
          }
        />
        <FieldGrid columns={3}>
          <Field label={t('consentBy')}>
            <TextField value={consent.grantedBy} onChange={(v) => change((p) => void (p.consent.grantedBy = v))} />
          </Field>
          <Field label={t('consentDate')}>
            <TextField type="date" value={consent.date} onChange={(v) => change((p) => void (p.consent.date = v))} />
          </Field>
          <Field label={t('consentMethod')}>
            <SelectField value={consent.method || NOT_RECORDED} options={methods} onChange={(v) => change((p) => void (p.consent.method = v === NOT_RECORDED ? '' : v))} />
          </Field>
        </FieldGrid>
      </div>
    </Section>
  )
}
