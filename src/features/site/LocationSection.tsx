// Where the building is. Exact coordinates drive the climate download and the
// air density, so there are four ways to give them: paste, map, city centre
// or the photos' GPS; the altitude can then be looked up for that point.

import { lazy, Suspense, useMemo, useState } from 'react'
import { BuildingIcon, CameraIcon, ChevronDownIcon, MapIcon, MountainIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Field, FieldGrid, Notice, NumberField, Pill, QuantityField, Section, SelectField, Spinner, TextField, Tip } from '@/components/fields'
import { useT } from '@/i18n'
import { call } from '@/lib/api'
import { parseCoordinates } from '@/lib/format'
import { attempt, notify } from '@/lib/notify'
import type { LocationSource, Photo, Shelter, Terrain } from '@/lib/types'
import { useUnits } from '@/lib/units'
import { useSession } from '@/stores/session'
import { ReasonTip } from '@/features/workspace/ReasonTip'
import type { SectionProps } from './section-props'

const MapPickerDialog = lazy(() => import('./MapPickerDialog'))

const TERRAINS: Terrain[] = ['open', 'suburban', 'urban']
const SHELTERS: Shelter[] = ['exposed', 'semi_sheltered', 'sheltered']

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Accepts "lat, lon" or a Google Maps link; a pasted value that reads as coordinates applies at once. */
function CoordinatesBox({ onApply }: { onApply: (lat: number, lon: number) => void }) {
  const t = useT('site')
  const tc = useT('common')
  const f = useUnits()
  const [text, setText] = useState('')
  const [failed, setFailed] = useState(false)
  const [applied, setApplied] = useState<string | null>(null)
  const parsed = useMemo(() => parseCoordinates(text), [text])
  const describe = (p: { lat: number; lon: number }) => t('pointText', { lat: f.num(p.lat, 5), lon: f.num(p.lon, 5) })

  const apply = (value: string) => {
    const point = parseCoordinates(value)
    if (!point) return setFailed(value.trim() !== '')
    onApply(point.lat, point.lon)
    setApplied(describe(point))
    setText('')
    setFailed(false)
  }

  const hint = parsed ? t('pastePreview', { point: describe(parsed) }) : applied && !text ? t('pasteApplied', { point: applied }) : t('pasteHint')
  return (
    <Field label={t('pasteLabel')} hint={hint} error={failed ? t('pasteError') : undefined}>
      <span className="flex gap-2">
        <Input
          value={text}
          placeholder={t('pastePlaceholder')}
          autoComplete="off"
          aria-invalid={failed || undefined}
          data-testid="site-coordinates-box"
          onChange={(e) => {
            setText(e.target.value)
            setFailed(false)
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text')
            if (!parseCoordinates(pasted)) return
            e.preventDefault()
            apply(pasted)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            apply(text)
          }}
        />
        <Button type="button" variant="outline" disabled={!parsed} onClick={() => apply(text)}>
          {tc('apply')}
        </Button>
      </span>
    </Field>
  )
}

export function LocationSection({ project, change, photos }: SectionProps & { photos: Photo[] }) {
  const t = useT('site')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const lists = useSession((s) => s.lists)
  const location = project.location
  const [mapOpen, setMapOpen] = useState(false)
  // Opened at least once: from then on the dialog stays mounted so it can animate out.
  const [mapLoaded, setMapLoaded] = useState(false)
  const [elevation, setElevation] = useState<'idle' | 'offer' | 'busy'>('idle')
  const point = location.lat !== null && location.lon !== null ? { lat: location.lat, lon: location.lon } : null
  const cities = lists?.cities ?? []
  const cityCentre = cities.find((c) => c.name === location.city)
  const gps = photos.flatMap((p) => (p.gps ? [p.gps] : []))

  const setPoint = (lat: number, lon: number, source: LocationSource) => {
    change((p) => {
      p.location.lat = Number(lat.toFixed(6))
      p.location.lon = Number(lon.toFixed(6))
      p.location.source = source
    })
    // The altitude probably no longer matches: offer to look it up.
    setElevation('offer')
  }

  const lookUpElevation = async () => {
    if (!point || elevation === 'busy') return
    setElevation('busy')
    const result = await attempt(() => call('location_elevation', point))
    if (!result) return setElevation('offer')
    change((p) => {
      p.location.altitudeM = Math.round(result.elevationM)
    })
    notify.success(t('elevationFound', { altitude: f.length(result.elevationM, 0) }))
    setElevation('idle')
  }

  const elevationButton = (
    <ReasonTip reason={!point && t('elevationNeedsPoint')} label={t('lookUpElevationHint')}>
      <Button variant="outline" size="sm" disabled={!point || elevation === 'busy'} onClick={lookUpElevation} data-testid="site-elevation">
        {elevation === 'busy' ? <Spinner /> : <MountainIcon />}
        {t('lookUpElevation')}
      </Button>
    </ReasonTip>
  )

  return (
    <Section title={t('locationSection')} description={t('locationDescription')}>
      <div className="flex flex-col gap-4" data-testid="site-location">
        <Notice title={t('whyCoordinatesTitle')}>{t('whyCoordinates')}</Notice>

        <CoordinatesBox onApply={(lat, lon) => setPoint(lat, lon, 'manual')} />

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            data-testid="site-map-open"
            onClick={() => {
              setMapLoaded(true)
              setMapOpen(true)
            }}
          >
            <MapIcon />
            {t('pickOnMap')}
          </Button>
          {cities.length > 0 && (
            <DropdownMenu>
              <Tip label={t('useCityHint')}>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" data-testid="site-city-centre">
                    <BuildingIcon />
                    {t('useCityCentre')}
                    <ChevronDownIcon className="text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
              </Tip>
              <DropdownMenuContent className="w-60">
                {cities.map((c) => (
                  <DropdownMenuItem
                    key={c.name}
                    onSelect={() => {
                      change((p) => {
                        p.location = { ...p.location, city: c.name, lat: c.lat, lon: c.lon, altitudeM: c.altitudeM, source: 'city' }
                      })
                      // The preset brings its own altitude.
                      setElevation('idle')
                    }}
                  >
                    <span className="flex-1 truncate">{c.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{f.length(c.altitudeM, 0)}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {gps.length > 0 && (
            <Tip label={t.n('usePhotoGpsHint', gps.length)}>
              <Button variant="outline" size="sm" data-testid="site-photo-gps" onClick={() => setPoint(median(gps.map((g) => g.lat)), median(gps.map((g) => g.lon)), 'photo_gps')}>
                <CameraIcon />
                {t('usePhotoGps')}
              </Button>
            </Tip>
          )}
          {elevationButton}
        </div>

        <FieldGrid columns={3}>
          <Field label={t('latitude')}>
            <NumberField
              value={location.lat}
              optional
              min={-90}
              max={90}
              decimals={5}
              unit={tc('degrees')}
              onChange={(v) => {
                change((p) => {
                  p.location.lat = v
                  p.location.source = 'manual'
                })
                if (v !== null && location.lon !== null) setElevation('offer')
              }}
            />
          </Field>
          <Field label={t('longitude')}>
            <NumberField
              value={location.lon}
              optional
              min={-180}
              max={180}
              decimals={5}
              unit={tc('degrees')}
              onChange={(v) => {
                change((p) => {
                  p.location.lon = v
                  p.location.source = 'manual'
                })
                if (v !== null && location.lat !== null) setElevation('offer')
              }}
            />
          </Field>
          <Field label={t('altitude')} hint={t('altitudeHint')}>
            <QuantityField
              quantity="length"
              value={location.altitudeM}
              min={-100}
              max={5000}
              decimals={0}
              step={10}
              onChange={(v) => {
                change((p) => {
                  p.location.altitudeM = v ?? 0
                })
                setElevation('idle')
              }}
            />
          </Field>
        </FieldGrid>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {t('coordinateSource')}
          <Pill tone={point ? 'info' : 'neutral'} className="font-normal">
            {point ? te.dyn(`locationSource.${location.source}`) : t('noCoordinates')}
          </Pill>
        </div>

        {elevation !== 'idle' && point && (
          <Notice
            tone="info"
            title={t('elevationOfferTitle')}
            action={
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setElevation('idle')}>
                  {t('elevationDismiss')}
                </Button>
                <Button size="sm" disabled={elevation === 'busy'} onClick={lookUpElevation} data-testid="site-elevation-offer">
                  {elevation === 'busy' && <Spinner />}
                  {t('lookUpElevation')}
                </Button>
              </div>
            }
          >
            {t('elevationOffer')}
          </Notice>
        )}

        <FieldGrid columns={2}>
          <Field label={t('city')}>
            <TextField value={location.city} onChange={(v) => change((p) => void (p.location.city = v))} />
          </Field>
          <Field label={t('address')}>
            <TextField value={location.address} onChange={(v) => change((p) => void (p.location.address = v))} />
          </Field>
          <Field label={t('terrain')}>
            <SelectField value={location.terrain} options={TERRAINS.map((v) => ({ value: v, label: te.dyn(`terrain.${v}`) }))} onChange={(v) => change((p) => void (p.location.terrain = v))} />
          </Field>
          <Field label={t('shelter')}>
            <SelectField value={location.shelter} options={SHELTERS.map((v) => ({ value: v, label: te.dyn(`shelter.${v}`) }))} onChange={(v) => change((p) => void (p.location.shelter = v))} />
          </Field>
        </FieldGrid>
      </div>

      {mapLoaded && (
        <Suspense fallback={null}>
          <MapPickerDialog open={mapOpen} onOpenChange={setMapOpen} initial={point} fallback={cityCentre ? { lat: cityCentre.lat, lon: cityCentre.lon } : null} onPick={(p) => setPoint(p.lat, p.lon, 'map')} />
        </Suspense>
      )}
    </Section>
  )
}
