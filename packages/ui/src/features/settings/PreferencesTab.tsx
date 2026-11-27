// Personal preferences: language, theme and units of the signed-in user. Each
// change applies and saves at once; nothing here affects other users.

import { Section } from '@/components/fields'
import { PreferencesForm } from '@/components/shell'
import { useT } from '@/i18n'

export function PreferencesTab() {
  const t = useT('settings')
  return (
    <Section title={t('preferencesTitle')} description={t('preferencesHint')} className="max-w-3xl">
      <div data-testid="settings-preferences">
        <PreferencesForm />
      </div>
    </Section>
  )
}
