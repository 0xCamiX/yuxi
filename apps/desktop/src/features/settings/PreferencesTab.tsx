// Personal preferences: language, theme and units of the signed-in user. Each
// change applies and saves at once; nothing here affects other users.

import { Section } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { PreferencesForm } from '@/components/shell'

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
