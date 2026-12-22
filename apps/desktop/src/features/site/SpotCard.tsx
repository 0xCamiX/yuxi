// What was found at the coordinates: what the place is called, its municipality
// and the altitude of the terrain. Without network, the nearest town of the list.

import { MapPinnedIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Spinner } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { NamedPoint } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import type { NearTown } from './places'

export type Spot =
  | { status: 'busy' }
  | { status: 'failed'; nearest: NearTown | null }
  | {
      status: 'done'
      place: NamedPoint | null
      /** False when the name could not be asked for, though the altitude was found. */
      named: boolean
      nearest: NearTown | null
      /** Altitude just filled in; null when it was not found or was put back. */
      altitude: number | null
      /** The altitude it replaced, when it was another. */
      altitudeBefore: number | null
      /** The city that was written, when it was another municipality. */
      cityBefore: string | null
    }

export function SpotCard({ spot, address, onUseAddress, onAltitudeBack, onCityBack, onRetry }: {
  spot: Spot
  /** Address of the project, to offer the one found when it is another. */
  address: string
  onUseAddress: (address: string) => void
  onAltitudeBack: (altitudeM: number) => void
  onCityBack: (city: string) => void
  onRetry: () => void
}) {
  const t = useT('site')
  const tc = useT('common')
  const f = useUnits()
  const near = (nearest: NearTown | null) => nearest && t('spotNearest', { town: nearest.place.name, department: nearest.place.department, km: f.num(nearest.km, nearest.km < 10 ? 1 : 0) })
  const place = spot.status === 'done' ? spot.place : null
  const title = place ? (place.name ?? place.locality ?? place.municipality ?? place.address) : null
  const region = [place?.municipality, place?.department].filter(Boolean).join(', ')

  return (
    <div className="flex items-start gap-3 rounded-lg border bg-muted/30 p-3 text-sm" data-testid="site-spot" aria-live="polite">
      {spot.status === 'busy' ? <Spinner className="mt-0.5" /> : <MapPinnedIcon className="mt-0.5 size-4 shrink-0 text-primary" />}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {spot.status === 'busy' && <span className="text-muted-foreground">{t('spotBusy')}</span>}
        {spot.status === 'failed' && (
          <>
            <span className="font-medium">{t('spotFailed')}</span>
            {spot.nearest && <span className="text-xs text-muted-foreground">{near(spot.nearest)}</span>}
            <Button variant="outline" size="xs" className="mt-1 self-start" onClick={onRetry}>
              {tc('retry')}
            </Button>
          </>
        )}
        {spot.status === 'done' && (
          <>
            <span className="font-medium" data-testid="site-spot-name">
              {title ?? (spot.named ? t('spotNoName') : t('spotFailed'))}
            </span>
            {region && region !== title && <span data-testid="site-spot-region">{t('spotRegion', { region })}</span>}
            {spot.cityBefore !== null && (
              <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                {t('spotCityChanged', { before: spot.cityBefore })}
                <Button variant="link" size="xs" className="h-auto p-0" onClick={() => onCityBack(spot.cityBefore!)}>
                  {t('spotAltitudeBack', { before: spot.cityBefore })}
                </Button>
              </span>
            )}
            {!place && spot.nearest && <span className="text-xs text-muted-foreground">{near(spot.nearest)}</span>}
            {place?.address && (
              <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                {t('spotAddress', { address: place.address })}
                {place.address !== address && (
                  <Button variant="link" size="xs" className="h-auto p-0" onClick={() => onUseAddress(place.address)}>
                    {t('spotUseAddress')}
                  </Button>
                )}
              </span>
            )}
            {spot.altitude !== null && (
              <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums">
                {spot.altitudeBefore === null ? t('spotAltitude', { altitude: f.length(spot.altitude, 0) }) : t('spotAltitudeChanged', { altitude: f.length(spot.altitude, 0), before: f.length(spot.altitudeBefore, 0) })}
                {spot.altitudeBefore !== null && (
                  <Button variant="link" size="xs" className="h-auto p-0" onClick={() => onAltitudeBack(spot.altitudeBefore!)}>
                    {t('spotAltitudeBack', { before: f.length(spot.altitudeBefore, 0) })}
                  </Button>
                )}
              </span>
            )}
            {place && <span className="text-[0.6875rem] text-muted-foreground">{t('spotSource')}</span>}
          </>
        )}
      </div>
    </div>
  )
}
