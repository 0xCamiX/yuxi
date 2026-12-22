// Where the building is. Exact coordinates drive the climate download and the
// air density, so there are four ways to give them: the Google Maps link the
// client shares (or pasted coordinates), the map, a town centre or the photos'
// GPS. A new point is then looked up by itself: what the place is called, its
// municipality and the altitude of the terrain.

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { BuildingIcon, CameraIcon, ChevronDownIcon, ExternalLinkIcon, MapIcon, MapPinnedIcon, XIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Input } from '@yuxi/ui/components/ui/input'
import { Field, FieldGrid, IconButton, Notice, NumberField, Pill, QuantityField, Section, SelectField, Spinner, TextField, Tip } from '@yuxi/ui/components/fields'
import { useMessage, useT } from '@yuxi/ui/i18n'
import { isWebLink, parseCoordinates } from '@yuxi/ui/lib/format'
import type { LocationSource, NamedPoint, Photo, Shelter, Terrain } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { call, openMapLink } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { useSession } from '@/stores/session'
import { ReasonTip } from '@/features/workspace/ReasonTip'
import type { SectionProps } from './section-props'
import { PlacePicker } from './PlacePicker'
import { nearestTown, sameName } from './places'
import { SpotCard, type Spot } from './SpotCard'

/** How long a typed coordinate must rest before it is looked up. */
const TYPING_MS = 1200

const MapPickerDialog = lazy(() => import('./MapPickerDialog'))

const TERRAINS: Terrain[] = ['open', 'suburban', 'urban']
const SHELTERS: Shelter[] = ['exposed', 'semi_sheltered', 'sheltered']

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * Accepts a Google Maps link or "lat, lon". A pasted value applies at once.
 * Links that carry their coordinates are read here; the short links of the
 * Share button carry none, so the core follows them.
 */
function CoordinatesBox({ onApply }: { onApply: (lat: number, lon: number, link: string | null) => void }) {
  const t = useT('site')
  const tc = useT('common')
  const f = useUnits()
  const say = useMessage()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [applied, setApplied] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const parsed = useMemo(() => parseCoordinates(text), [text])
  const link = isWebLink(text)
  const describe = (p: { lat: number; lon: number }) => t('pointText', { lat: f.num(p.lat, 5), lon: f.num(p.lon, 5) })

  const done = (point: { lat: number; lon: number }, from: string | null) => {
    onApply(point.lat, point.lon, from)
    setApplied(describe(point))
    setText('')
    setError(null)
  }
  const apply = async (value: string) => {
    if (busy) return
    const from = isWebLink(value) ? value.trim() : null
    const point = parseCoordinates(value)
    if (point) return done(point, from)
    if (!from) return setError(value.trim() === '' ? null : t('pasteError'))
    setBusy(true)
    try {
      done(await call('location_from_link', { url: from }), from)
    } catch (e) {
      setError(say(e))
    } finally {
      setBusy(false)
    }
  }

  const hint = busy ? t('pasteResolving') : parsed ? t('pastePreview', { point: describe(parsed) }) : link ? t('pasteLinkPreview') : applied && !text ? t('pasteApplied', { point: applied }) : t('pasteHint')
  return (
    <Field label={t('pasteLabel')} hint={hint} error={error ?? undefined}>
      <span className="flex gap-2">
        <Input
          value={text}
          placeholder={t('pastePlaceholder')}
          autoComplete="off"
          aria-invalid={!!error || undefined}
          disabled={busy}
          data-testid="site-coordinates-box"
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text')
            if (!parseCoordinates(pasted) && !isWebLink(pasted)) return
            e.preventDefault()
            setText(pasted.trim())
            void apply(pasted)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            void apply(text)
          }}
        />
        <Button type="button" variant="outline" disabled={busy || (!parsed && !link)} onClick={() => void apply(text)} data-testid="site-coordinates-apply">
          {busy && <Spinner />}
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
  const lists = useSession((s) => s.lists)
  const location = project.location
  const [mapOpen, setMapOpen] = useState(false)
  // Opened at least once: from then on the dialog stays mounted so it can animate out.
  const [mapLoaded, setMapLoaded] = useState(false)
  // What was found at the point; null until it is looked up.
  const [spot, setSpot] = useState<Spot | null>(null)
  const point = location.lat !== null && location.lon !== null ? { lat: location.lat, lon: location.lon } : null
  const cityCentre = (lists?.places ?? []).find((c) => c.name === location.city)
  const gps = photos.flatMap((p) => (p.gps ? [p.gps] : []))

  // Only the last point asked for counts, and none once the section is gone.
  const lookup = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(
    () => () => {
      lookup.current = -1
      clearTimeout(timer.current)
    },
    [],
  )
  /** The address the last lookup wrote: a newer one may replace it, never one the advisor typed. */
  const foundAddress = useRef('')

  /** Looks up the name of the point and the altitude of its terrain, and fills them in. */
  const identify = async (lat: number, lon: number) => {
    clearTimeout(timer.current)
    const request = ++lookup.current
    setSpot({ status: 'busy' })
    const [name, ground] = await Promise.allSettled([call('location_name', { lat, lon }), call('location_elevation', { lat, lon })])
    if (request !== lookup.current) return
    const place: NamedPoint | null = name.status === 'fulfilled' ? name.value : null
    const altitude = ground.status === 'fulfilled' ? Math.round(ground.value.elevationM) : null
    const before = latest.current
    // "Yumbo, zona Acopi" already says the municipality: it stays as typed.
    const city = place?.municipality && !sameName(before.city, place.municipality) ? place.municipality : null
    change((p) => {
      if (altitude !== null) p.location.altitudeM = altitude
      if (city !== null) p.location.city = city
      // Without network the address stays; with an answer, the one of the previous point no longer applies.
      if (name.status === 'fulfilled' && (p.location.address.trim() === '' || p.location.address === foundAddress.current)) {
        p.location.address = place?.address ?? ''
        foundAddress.current = p.location.address
      }
    })
    if (name.status === 'rejected' && altitude === null) return setSpot({ status: 'failed', nearest: nearestTown(lists?.places ?? [], lat, lon) })
    setSpot({
      status: 'done',
      place,
      named: name.status === 'fulfilled',
      nearest: place ? null : nearestTown(lists?.places ?? [], lat, lon),
      altitude,
      altitudeBefore: altitude !== null && Math.round(before.altitudeM) !== altitude ? before.altitudeM : null,
      cityBefore: city !== null && before.city.trim() !== '' ? before.city : null,
    })
  }
  const latest = useRef(location)
  latest.current = location

  const setPoint = (lat: number, lon: number, source: LocationSource) => {
    const at = { lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) }
    change((p) => {
      p.location.lat = at.lat
      p.location.lon = at.lon
      p.location.source = source
    })
    void identify(at.lat, at.lon)
  }
  /** A coordinate being typed is looked up once it settles. */
  const typed = (lat: number | null, lon: number | null) => {
    clearTimeout(timer.current)
    lookup.current++
    setSpot(null)
    if (lat !== null && lon !== null) timer.current = setTimeout(() => void identify(lat, lon), TYPING_MS)
  }

  return (
    <Section title={t('locationSection')} description={t('locationDescription')}>
      <div className="flex flex-col gap-4" data-testid="site-location">
        {(!point || location.source === 'city') && <Notice title={t('whyCoordinatesTitle')}>{t('whyCoordinates')}</Notice>}

        <CoordinatesBox
          onApply={(lat, lon, link) => {
            setPoint(lat, lon, link ? 'map_link' : 'manual')
            if (link) change((p) => void (p.location.mapsUrl = link))
          }}
        />
        {location.mapsUrl && (
          <Field label={t('mapLinkLabel')} hint={t('mapLinkHint')}>
            <span className="flex items-center gap-1" data-testid="site-map-link">
              <span className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2.5 py-1.5 font-mono text-xs text-muted-foreground" title={location.mapsUrl}>
                {location.mapsUrl}
              </span>
              <IconButton icon={ExternalLinkIcon} label={t('mapLinkOpen')} onClick={() => void attempt(() => openMapLink(location.mapsUrl))} />
              <IconButton icon={XIcon} label={t('mapLinkRemove')} onClick={() => change((p) => void (p.location.mapsUrl = ''))} />
            </span>
          </Field>
        )}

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
          <PlacePicker
            onPick={(c) => {
              change((p) => {
                p.location = { ...p.location, city: c.name, lat: c.lat, lon: c.lon, altitudeM: c.altitudeM, source: 'city' }
              })
              // The town brings its own altitude; the map opens on it to set the exact point of the building.
              lookup.current++
              setSpot(null)
              notify.success(t('placePicked', { city: c.name }))
              setMapLoaded(true)
              setMapOpen(true)
            }}
          >
            <Button variant="outline" size="sm" data-testid="site-city-centre" title={t('useCityHint')}>
              <BuildingIcon />
              {t('useCityCentre')}
              <ChevronDownIcon className="text-muted-foreground" />
            </Button>
          </PlacePicker>
          {gps.length > 0 && (
            <Tip label={t.n('usePhotoGpsHint', gps.length)}>
              <Button variant="outline" size="sm" data-testid="site-photo-gps" onClick={() => setPoint(median(gps.map((g) => g.lat)), median(gps.map((g) => g.lon)), 'photo_gps')}>
                <CameraIcon />
                {t('usePhotoGps')}
              </Button>
            </Tip>
          )}
          <ReasonTip reason={!point && t('identifyNeedsPoint')} label={t('identifyHint')}>
            <Button variant="outline" size="sm" disabled={!point || spot?.status === 'busy'} onClick={() => point && void identify(point.lat, point.lon)} data-testid="site-identify">
              {spot?.status === 'busy' ? <Spinner /> : <MapPinnedIcon />}
              {t('identify')}
            </Button>
          </ReasonTip>
        </div>

        {spot && (
          <SpotCard
            spot={spot}
            address={location.address}
            onUseAddress={(address) => {
              foundAddress.current = address
              change((p) => void (p.location.address = address))
            }}
            onAltitudeBack={(altitude) => {
              change((p) => void (p.location.altitudeM = altitude))
              setSpot((now) => (now?.status === 'done' ? { ...now, altitude: null, altitudeBefore: null } : now))
            }}
            onCityBack={(city) => {
              change((p) => void (p.location.city = city))
              setSpot((now) => (now?.status === 'done' ? { ...now, cityBefore: null } : now))
            }}
            onRetry={() => point && void identify(point.lat, point.lon)}
          />
        )}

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
                typed(v, location.lon)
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
                typed(location.lat, v)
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
              onChange={(v) => change((p) => void (p.location.altitudeM = v ?? 0))}
            />
          </Field>
        </FieldGrid>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {t('coordinateSource')}
          <Pill tone={point ? 'info' : 'neutral'} className="font-normal">
            {point ? te.dyn(`locationSource.${location.source}`) : t('noCoordinates')}
          </Pill>
        </div>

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
          {/* At a town centre the map opens over the town, with no pin, for the advisor to find the building. */}
          <MapPickerDialog open={mapOpen} onOpenChange={setMapOpen} initial={location.source === 'city' ? null : point} fallback={cityCentre ? { lat: cityCentre.lat, lon: cityCentre.lon } : point} onPick={(p) => setPoint(p.lat, p.lon, 'map')} />
        </Suspense>
      )}
    </Section>
  )
}
