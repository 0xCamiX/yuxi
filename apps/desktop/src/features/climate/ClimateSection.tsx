// The site's climate: where it comes from, how to load it (download for the
// coordinates, or a city's averages offline) and what the year looks like.

import { CloudDownloadIcon, CloudSunIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { EmptyState, Field, Notice, Pill, Section, SelectField, Spinner } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { formatDate, monthName } from '@yuxi/ui/lib/format'
import type { Project, WeatherProviderId } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { navigate, routes } from '@/lib/routes'
import { useSession } from '@/stores/session'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { ReasonTip } from '@/features/workspace/ReasonTip'
import { MonthlyTable } from './MonthlyTable'
import { capitalize } from './scenario-label'

export type ClimateTask = 'download' | 'city' | 'scenarios' | 'day-night'

const HOTTEST = 0
/** About 2 km: beyond this the downloaded series belongs to another place. */
const MOVED_DEG = 0.02

export function ClimateSection({ project, provider, busy, onDownload, onUseCity, onDesignMonth }: {
  /** The saved project: the climate and the design month are owned by the core. */
  project: Project
  /** The weather service downloads use; `null` while the settings load. */
  provider: WeatherProviderId | null
  busy: ClimateTask | null
  onDownload: () => void
  onUseCity: (city: string) => void
  onDesignMonth: (month: number | null) => void
}) {
  const t = useT('climate')
  const te = useT('enums')
  const f = useUnits()
  const goTo = useWorkspaceNav((s) => s.goTo)
  const list = (names: string[]) => new Intl.ListFormat(t.locale, { type: 'conjunction' }).format(names)
  const cities = useSession((s) => s.lists?.cities) ?? []
  const { climate, location } = project
  const hasPoint = location.lat !== null && location.lon !== null
  const point = (lat: number, lon: number) => t('pointText', { lat: f.num(lat, 4), lon: f.num(lon, 4) })
  const moved = !!climate && climate.provider !== 'city_preset' && hasPoint && (Math.abs(climate.lat - location.lat!) > MOVED_DEG || Math.abs(climate.lon - location.lon!) > MOVED_DEG)
  const scenarioMonth = project.scenarios.find((s) => s.kind !== 'custom' && s.month !== null)?.month ?? null

  const provenance = climate
    ? climate.year
      ? t('provenance', { provider: te.dyn(`provider.${climate.provider}`), year: climate.year, date: formatDate(climate.fetchedAt, t.locale, true) })
      : t('provenanceNoYear', { provider: te.dyn(`provider.${climate.provider}`), date: formatDate(climate.fetchedAt, t.locale, true) })
    : t('noClimate')

  const downloadButton = (
    <ReasonTip reason={!hasPoint && t('needCoordinatesShort')} label={t('downloadHint')} keys="mod+enter">
      <Button variant={climate ? 'outline' : 'default'} disabled={busy !== null || !hasPoint} onClick={onDownload} data-testid="climate-download">
        {busy === 'download' ? <Spinner /> : <CloudDownloadIcon />}
        {climate && climate.provider !== 'city_preset' ? t('downloadAgain') : t('download')}
      </Button>
    </ReasonTip>
  )
  const cityPicker = cities.length > 0 && (
    <SelectField
      className="w-64"
      aria-label={t('cityPresetLabel')}
      placeholder={t('cityPreset')}
      value={null}
      disabled={busy !== null}
      options={cities.map((c) => ({ value: c.name, label: c.name }))}
      onChange={onUseCity}
    />
  )

  return (
    <Section title={t('climateSection')} description={<span data-testid="climate-provenance">{provenance}</span>}>
      <div className="flex flex-col gap-3">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {hasPoint && <span className="tabular-nums">{t('siteLine', { point: point(location.lat!, location.lon!), altitude: f.length(location.altitudeM, 0) })}</span>}
          <span data-testid="climate-provider">{provider ? t('sourceLine', { provider: te.dyn(`provider.${provider}`) }) : t('sourceUnknown')}</span>
          <Button variant="link" size="xs" className="h-auto p-0" onClick={() => navigate(routes.settings())}>
            {t('changeInSettings')}
          </Button>
          {climate?.licensed && <Pill tone="success">{t('licensed')}</Pill>}
        </p>

        {!hasPoint && (
          <Notice
            tone="warning"
            title={t('needCoordinatesTitle')}
            action={
              <Button variant="outline" size="sm" onClick={() => goTo('site')}>
                {t('goToSite')}
              </Button>
            }
          >
            {t('needCoordinates')}
          </Notice>
        )}
        {moved && climate && (
          <Notice tone="warning" title={t('movedTitle')}>
            {t('moved', { point: point(climate.lat, climate.lon) })}
          </Notice>
        )}
        {climate?.provider === 'open_meteo' && !climate.licensed && <Notice tone="neutral">{t('unlicensed')}</Notice>}

        {climate ? (
          <div className="flex flex-wrap items-center gap-2">
            {downloadButton}
            {cityPicker}
          </div>
        ) : (
          <EmptyState icon={CloudSunIcon} title={t('emptyTitle')} description={t('emptyText')}>
            {downloadButton}
            {cityPicker}
          </EmptyState>
        )}

        {cities.length > 0 && <p className="text-xs leading-snug text-muted-foreground" data-testid="climate-cities-note">{t('cityPresetNote', { cities: list(cities.map((c) => c.name)) })}</p>}

        {climate && climate.months.length > 0 && (
          <>
            <MonthlyTable months={climate.months} scenarioMonth={scenarioMonth} />
            <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
              <Field label={t('designMonth')} className="w-56">
                <SelectField
                  value={project.parameters.designMonth ?? HOTTEST}
                  disabled={busy !== null}
                  options={[{ value: HOTTEST, label: t('hottest') }, ...climate.months.map((m) => ({ value: m.month, label: capitalize(monthName(m.month, t.locale)) }))]}
                  onChange={(month) => onDesignMonth(month === HOTTEST ? null : month)}
                />
              </Field>
              {busy === 'scenarios' && <Spinner className="mb-2" />}
              <p className="min-w-64 flex-1 text-xs leading-snug text-muted-foreground">{t('gridNote')}</p>
            </div>
          </>
        )}
        {climate && climate.months.length === 0 && climate.city && (
          <Notice>
            {t('cityNotice', {
              city: climate.city.city,
              calm: f.wind(climate.city.calmMonthWindKmh),
              windy: f.wind(climate.city.windyMonthWindKmh),
              max: f.temp(climate.city.typicalMaxTempC),
              mean: f.temp(climate.city.meanTempC),
              solar: f.num(climate.city.typicalSolarWm2),
            })}
          </Notice>
        )}
      </div>
    </Section>
  )
}
