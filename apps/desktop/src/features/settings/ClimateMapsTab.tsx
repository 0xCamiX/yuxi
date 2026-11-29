// Climate and maps: where the hourly weather of each project is downloaded
// from, and which tile server draws the site map.

import { RotateCcwIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, Notice, Pill, Section, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Settings, WeatherProviderId } from '@yuxi/ui/lib/types'
import { useSession } from '@/stores/session'
import { ChoiceCards } from './ChoiceCards'
import { OSM_ATTRIBUTION, OSM_TILE_URL, TILE_PARTS, isTileTemplate } from './state'

const FALLBACK_PROVIDERS: WeatherProviderId[] = ['nasa_power', 'open_meteo']

export function ClimateMapsTab({ settings, change }: { settings: Settings; change: (mutate: (draft: Settings) => void) => void }) {
  const t = useT('settings')
  const te = useT('enums')
  const providers = useSession((s) => s.lists?.weatherProviders) ?? FALLBACK_PROVIDERS
  const { weather, map } = settings
  const isOsm = map.tileUrlTemplate.trim() === OSM_TILE_URL && map.attribution.trim() === OSM_ATTRIBUTION
  const usesOsm = map.tileUrlTemplate.includes('tile.openstreetmap.org')
  // What may be used in a paid study: NASA POWER is open data; Open-Meteo needs the key of a commercial plan, also for the altitude lookup.
  const hasKey = weather.openMeteoApiKey.trim() !== ''
  const licensedWeather = weather.provider === 'nasa_power' || hasKey
  const licensedElevation = hasKey

  return (
    <div className="flex flex-col gap-4" data-testid="settings-climate">
      <Section title={t('weatherTitle')} description={t('weatherHint')}>
        <div className="flex flex-col gap-4">
          <ChoiceCards
            value={weather.provider}
            label={t('weatherProvider')}
            options={providers.map((id) => ({ value: id, label: te.dyn(`provider.${id}`), description: t.dyn(`providerText.${id}`) }))}
            onChange={(provider) =>
              change((d) => {
                d.weather.provider = provider
              })
            }
          />
          {weather.provider === 'open_meteo' && (
            <div className="flex max-w-xl flex-col gap-2">
              <Field label={t('openMeteoKey')} hint={t('openMeteoKeyHint')}>
                <TextField
                  type="password"
                  value={weather.openMeteoApiKey}
                  placeholder={t('openMeteoKeyPlaceholder')}
                  onChange={(openMeteoApiKey) =>
                    change((d) => {
                      d.weather.openMeteoApiKey = openMeteoApiKey
                    })
                  }
                />
              </Field>
              <div>
                <Pill tone={weather.openMeteoApiKey.trim() ? 'success' : 'warning'}>{weather.openMeteoApiKey.trim() ? t('openMeteoLicensed') : t('openMeteoFree')}</Pill>
              </div>
            </div>
          )}
          <Notice tone={licensedWeather && licensedElevation ? 'success' : 'warning'} title={t('commercialTitle')}>
            <span className="flex flex-col gap-1" data-testid="settings-commercial">
              <span>{licensedWeather ? t('commercialWeatherOk', { provider: te.dyn(`provider.${weather.provider}`) }) : t('commercialWeatherNo')}</span>
              <span>{licensedElevation ? t('commercialElevationOk') : t('commercialElevationNo')}</span>
            </span>
          </Notice>
        </div>
      </Section>

      <Section
        title={t('mapTitle')}
        description={t('mapHint')}
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={isOsm}
            data-testid="settings-map-reset"
            onClick={() =>
              change((d) => {
                d.map = { tileUrlTemplate: OSM_TILE_URL, attribution: OSM_ATTRIBUTION }
              })
            }
          >
            <RotateCcwIcon />
            {t('mapReset')}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <FieldGrid columns={3}>
            <Field label={t('tileUrl')} span={2} hint={t('tileUrlHint', TILE_PARTS)} error={isTileTemplate(map.tileUrlTemplate) ? undefined : t('errorTileTemplate', TILE_PARTS)}>
              <TextField
                value={map.tileUrlTemplate}
                className="font-mono text-xs"
                onChange={(tileUrlTemplate) =>
                  change((d) => {
                    d.map.tileUrlTemplate = tileUrlTemplate
                  })
                }
              />
            </Field>
            <Field label={t('attribution')} hint={t('attributionHint')}>
              <TextField
                value={map.attribution}
                onChange={(attribution) =>
                  change((d) => {
                    d.map.attribution = attribution
                  })
                }
              />
            </Field>
          </FieldGrid>
          {usesOsm && <Notice tone="neutral">{t('osmNote')}</Notice>}
        </div>
      </Section>
    </div>
  )
}
