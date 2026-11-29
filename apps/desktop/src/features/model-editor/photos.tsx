// The photos that support an element of the model: labelled thumbnails that
// open enlarged, so the advisor can check what the AI saw.

import { useEffect, useState } from 'react'
import { Pill, Spinner } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Photo } from '@yuxi/ui/lib/types'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { call } from '@/lib/api'

const cache = new Map<string, string>()

/** Data URL of a photo (thumbnail, or the full analysis copy), cached for the session. */
export function usePhotoImage(id: string | null, full = false): string | null {
  const key = id ? `${id}:${full}` : ''
  const [url, setUrl] = useState<string | null>(key ? (cache.get(key) ?? null) : null)
  useEffect(() => {
    if (!id) return setUrl(null)
    const cached = cache.get(key)
    if (cached) return setUrl(cached)
    setUrl(null)
    let current = true
    call('photo_image', { id, full })
      .then((r) => {
        cache.set(key, r.url)
        if (current) setUrl(r.url)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [id, full, key])
  return url
}

function Thumbnail({ photo, onOpen }: { photo: Photo; onOpen: () => void }) {
  const t = useT('model')
  const url = usePhotoImage(photo.id)
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t('photoEnlarge', { label: photo.label })}
      className="relative h-20 w-28 shrink-0 overflow-hidden rounded-md border bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {url && <img src={url} alt="" className="size-full object-cover" />}
      <Pill tone="accent" className="absolute bottom-1 left-1 bg-background/90">{photo.label}</Pill>
    </button>
  )
}

/** Thumbnails for the given photo labels (F01, F02…); a label without a photo in the project shows as a plain pill. */
export function SupportingPhotos({ labels, photos }: { labels: string[]; photos: Photo[] }) {
  const t = useT('model')
  const [open, setOpen] = useState<Photo | null>(null)
  const full = usePhotoImage(open?.id ?? null, true)
  if (labels.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {labels.map((label) => {
        const photo = photos.find((p) => p.label === label)
        return photo ? <Thumbnail key={label} photo={photo} onOpen={() => setOpen(photo)} /> : <Pill key={label}>{label}</Pill>
      })}
      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="p-2 sm:max-w-4xl">
          <DialogTitle className="sr-only">{t('photoTitle', { label: open?.label ?? '' })}</DialogTitle>
          <DialogDescription className="sr-only">{open?.analysis?.description ?? open?.originalName ?? ''}</DialogDescription>
          {full ? (
            <img src={full} alt={t('photoTitle', { label: open?.label ?? '' })} className="max-h-[80vh] w-full rounded-lg object-contain" />
          ) : (
            <div className="flex h-64 items-center justify-center">
              <Spinner />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
