// Personal preferences: language, theme and units. Each change applies at
// once, so the effect is visible behind the dialog (learning by doing).

import { Field, FieldGrid, SelectField } from '@yuxi/ui/components/fields'
import { LOCALE_NAMES, LOCALES, useT } from '@yuxi/ui/i18n'
import type { Preferences, UnitPrefs } from '@yuxi/ui/lib/types'
import { IMPERIAL, METRIC, sameUnits } from '@yuxi/ui/lib/units'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { attempt } from '@/lib/notify'
import { useSession } from '@/stores/session'
import { useShellUi } from './ui-store'

/** The controls alone, reused by the Settings page. */
export function PreferencesForm() {
  const t = useT('shell')
  const preferences = usePreferences((s) => s.preferences)
  const savePreferences = useSession((s) => s.savePreferences)
  const save = (patch: Partial<Preferences>) => attempt(() => savePreferences({ ...preferences, ...patch }))
  const units = (patch: Partial<UnitPrefs>) => save({ units: { ...preferences.units, ...patch } })
  const preset = sameUnits(preferences.units, METRIC) ? 'metric' : sameUnits(preferences.units, IMPERIAL) ? 'imperial' : 'custom'

  return (
    <div className="flex flex-col gap-5">
      <FieldGrid>
        <Field label={t('language')}>
          <SelectField value={preferences.locale} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))} onChange={(locale) => save({ locale })} />
        </Field>
        <Field label={t('theme')}>
          <ToggleGroup type="single" variant="outline" size="sm" spacing={0} className="w-full" value={preferences.theme} onValueChange={(theme) => theme && save({ theme: theme as Preferences['theme'] })}>
            <ToggleGroupItem value="system" className="flex-1">
              {t('themeSystem')}
            </ToggleGroupItem>
            <ToggleGroupItem value="light" className="flex-1">
              {t('themeLight')}
            </ToggleGroupItem>
            <ToggleGroupItem value="dark" className="flex-1">
              {t('themeDark')}
            </ToggleGroupItem>
          </ToggleGroup>
        </Field>
      </FieldGrid>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-sm font-semibold">{t('unitsTitle')}</h3>
          <p className="text-xs leading-snug text-muted-foreground">{t('unitsHint')}</p>
        </div>
        <Field label={t('unitsPreset')}>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={0}
            className="w-full"
            value={preset}
            onValueChange={(v) => {
              if (v === 'metric') save({ units: METRIC })
              else if (v === 'imperial') save({ units: IMPERIAL })
            }}
          >
            <ToggleGroupItem value="metric" className="flex-1">
              {t('unitsMetric')} <span className="text-xs text-muted-foreground">{t('unitsMetricDetail')}</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="imperial" className="flex-1">
              {t('unitsImperial')} <span className="text-xs text-muted-foreground">{t('unitsImperialDetail')}</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="custom" disabled className="flex-none px-3">
              {t('unitsCustom')}
            </ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <FieldGrid>
          <Field label={t('unitLength')}>
            <SelectField
              value={preferences.units.length}
              options={[
                { value: 'm', label: t('unitMetres') },
                { value: 'ft', label: t('unitFeet') },
              ]}
              onChange={(length) => units({ length })}
            />
          </Field>
          <Field label={t('unitFlow')}>
            <SelectField
              value={preferences.units.flow}
              options={[
                { value: 'm3h', label: t('unitM3h') },
                { value: 'cfm', label: t('unitCfm') },
                { value: 'ls', label: t('unitLs') },
              ]}
              onChange={(flow) => units({ flow })}
            />
          </Field>
          <Field label={t('unitTemperature')}>
            <SelectField
              value={preferences.units.temperature}
              options={[
                { value: 'c', label: t('unitCelsius') },
                { value: 'f', label: t('unitFahrenheit') },
              ]}
              onChange={(temperature) => units({ temperature })}
            />
          </Field>
          <Field label={t('unitWind')}>
            <SelectField
              value={preferences.units.wind}
              options={[
                { value: 'kmh', label: t('unitKmh') },
                { value: 'ms', label: t('unitMs') },
                { value: 'mph', label: t('unitMph') },
              ]}
              onChange={(wind) => units({ wind })}
            />
          </Field>
        </FieldGrid>
        <p className="text-xs leading-snug text-muted-foreground">{t('unitsCatalogNote')}</p>
      </div>
    </div>
  )
}

export function PreferencesDialog() {
  const t = useT('shell')
  const open = useShellUi((s) => s.preferences)
  const set = useShellUi((s) => s.set)
  return (
    <Dialog open={open} onOpenChange={(preferences) => set({ preferences })}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('preferences')}</DialogTitle>
          <DialogDescription className="sr-only">{t('unitsHint')}</DialogDescription>
        </DialogHeader>
        <PreferencesForm />
      </DialogContent>
    </Dialog>
  )
}
