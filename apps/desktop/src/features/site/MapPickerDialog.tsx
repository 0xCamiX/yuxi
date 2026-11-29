// Map picker: click the roof of the building or drag the marker. The tile
// server comes from the organization's settings. Loaded on demand, so Leaflet
// only costs something when the picker is opened.

import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { Button } from '@yuxi/ui/components/ui/button'
import { ErrorState, LoadingState, Notice } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { MapSettings } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { call } from '@/lib/api'
import { navigate, routes } from '@/lib/routes'

export interface Point {
  lat: number
  lon: number
}

/** Bogotá, at a zoom that shows the country: the start when nothing is known about the site. */
const DEFAULT_VIEW = { center: [4.6, -74.08] as [number, number], zoom: 6 }

// Leaflet's image markers break under a bundler: the pin is drawn with CSS.
const PIN = L.divIcon({
  className: '',
  html: '<span class="relative block size-6 -rotate-45 rounded-full rounded-bl-none border-2 border-background bg-primary shadow-md"><span class="absolute inset-1.5 rounded-full bg-background"></span></span>',
  iconSize: [24, 24],
  iconAnchor: [12, 29],
})

const round = (v: number) => Number(v.toFixed(6))

export default function MapPickerDialog({ open, onOpenChange, initial, fallback, onPick }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The project's current point, if it has one. */
  initial: Point | null
  /** Where to centre the map when there is no point yet (the city's centre). */
  fallback: Point | null
  onPick: (point: Point) => void
}) {
  const t = useT('site')
  const tc = useT('common')
  const f = useUnits()
  const [settings, setSettings] = useState<MapSettings | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [point, setPoint] = useState<Point | null>(initial)
  // A callback ref: the dialog mounts its content in a portal, after this component renders.
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const start = useRef({ initial, fallback })
  start.current = { initial, fallback }

  const loadSettings = () => {
    setError(null)
    call('settings_get').then((s) => setSettings(s.map), setError)
  }
  useEffect(() => {
    if (!open) return
    setPoint(start.current.initial)
    loadSettings()
  }, [open])

  const tiles = settings?.tileUrlTemplate.trim() ?? ''
  const attribution = settings?.attribution ?? ''
  useEffect(() => {
    if (!container || !tiles) return
    const { initial, fallback } = start.current
    const centre = initial ?? fallback
    const map = L.map(container, { center: centre ? [centre.lat, centre.lon] : DEFAULT_VIEW.center, zoom: initial ? 17 : fallback ? 12 : DEFAULT_VIEW.zoom })
    map.attributionControl.setPrefix(false)
    L.tileLayer(tiles, { attribution, maxZoom: 19 }).addTo(map)

    let marker: L.Marker | null = null
    const read = (at: L.LatLng) => {
      const wrapped = at.wrap()
      setPoint({ lat: round(wrapped.lat), lon: round(wrapped.lng) })
    }
    const place = (at: L.LatLng) => {
      if (marker) marker.setLatLng(at)
      else {
        marker = L.marker(at, { icon: PIN, draggable: true, autoPan: true }).addTo(map)
        marker.on('dragend', () => marker && read(marker.getLatLng()))
      }
      read(at)
    }
    if (initial) place(L.latLng(initial.lat, initial.lon))
    map.on('click', (e) => place(e.latlng))

    // The dialog animates in: measure again once the container has its final size.
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(container)
    return () => {
      observer.disconnect()
      map.remove()
    }
  }, [container, tiles, attribution])

  const confirm = () => {
    if (!point) return
    onPick(point)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl" data-testid="map-picker">
        <DialogHeader>
          <DialogTitle>{t('mapTitle')}</DialogTitle>
          <DialogDescription>{t('mapDescription')}</DialogDescription>
        </DialogHeader>
        {error ? (
          <ErrorState error={error} onRetry={loadSettings} />
        ) : !settings ? (
          <LoadingState />
        ) : !tiles ? (
          <Notice
            tone="warning"
            title={t('mapNoTilesTitle')}
            action={
              <Button variant="outline" size="sm" onClick={() => navigate(routes.settings())}>
                {t('openSettings')}
              </Button>
            }
          >
            {t('mapNoTiles')}
          </Notice>
        ) : (
          <>
            <div ref={setContainer} role="application" aria-label={t('mapLabel')} className="isolate h-[min(60vh,32rem)] w-full overflow-hidden rounded-lg border bg-muted" />
            <p className="text-xs text-muted-foreground">{t('mapOffline')}</p>
          </>
        )}
        <DialogFooter className="sm:items-center">
          <span className="text-sm text-muted-foreground tabular-nums sm:mr-auto" aria-live="polite" data-testid="map-point">
            {point ? t('pointText', { lat: f.num(point.lat, 5), lon: f.num(point.lon, 5) }) : t('mapNoPoint')}
          </span>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button onClick={confirm} disabled={!point} data-testid="map-use-point">
            {t('mapUsePoint')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
