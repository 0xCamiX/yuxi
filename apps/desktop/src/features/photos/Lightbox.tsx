// The full analysis copy of a photo, with the arrow keys to walk the set.

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { IconButton, LoadingState } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Photo } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { usePhotoImage } from './usePhotoImage'

export function Lightbox({ photos, photoId, onChange }: { photos: Photo[]; photoId: string | null; onChange: (photoId: string | null) => void }) {
  const t = useT('photos')
  const te = useT('enums')
  const f = useUnits()
  const index = photos.findIndex((p) => p.id === photoId)
  const photo = index >= 0 ? photos[index] : null
  const url = usePhotoImage(photo?.id ?? null, true)
  const step = (delta: number) => {
    const next = photos[index + delta]
    if (next) onChange(next.id)
  }

  return (
    <Dialog open={photo !== null} onOpenChange={(open) => !open && onChange(null)}>
      <DialogContent
        className="sm:max-w-5xl"
        data-testid="photo-lightbox"
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') step(-1)
          else if (e.key === 'ArrowRight') step(1)
        }}
      >
        {photo && (
          <>
            <DialogHeader>
              <DialogTitle>{t('lightboxTitle', { label: photo.label })}</DialogTitle>
              <DialogDescription>
                {[photo.shot ? te.dyn(`shot.${photo.shot}`) : t('shotUnassigned'), photo.thermal?.place, photo.thermal && photo.thermal.tempC !== null && f.temp(photo.thermal.tempC), photo.originalName, photo.analysis?.description].filter(Boolean).join(' · ')}
              </DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <IconButton icon={ChevronLeftIcon} label={t('previousPhoto')} keys="arrowleft" variant="outline" disabled={index <= 0} onClick={() => step(-1)} />
              <div className="flex h-[min(72vh,48rem)] min-w-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-muted">
                {url ? <img src={url} alt={t('photoAlt', { label: photo.label })} className="max-h-full max-w-full object-contain" /> : <LoadingState />}
              </div>
              <IconButton icon={ChevronRightIcon} label={t('nextPhoto')} keys="arrowright" variant="outline" disabled={index >= photos.length - 1} onClick={() => step(1)} />
            </div>
            {!photo.thermal && photo.quality.issue !== 'none' && <p className="text-xs text-muted-foreground">{te.dyn(`photoIssue.${photo.quality.issue}`)}</p>}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
