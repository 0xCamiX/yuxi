import { cn } from 'cn'
import { ImageIcon, MapPinIcon, Trash2Icon } from 'lucide-react'
import { CheckboxField, IconButton, Pill, SelectField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Photo, ShotDef } from '@yuxi/ui/lib/types'
import { usePhotoImage, useSeen } from './usePhotoImage'

const UNASSIGNED = '__none__'

export function PhotoCard({ photo, shots, onEnlarge, onUpdate, onDelete }: {
  photo: Photo
  shots: ShotDef[]
  onEnlarge: () => void
  onUpdate: (changes: { shot?: string; included?: boolean }) => void
  onDelete: () => void
}) {
  const t = useT('photos')
  const te = useT('enums')
  const [ref, seen] = useSeen<HTMLDivElement>()
  const url = usePhotoImage(photo.id, false, seen)
  const { quality } = photo
  const options = [{ value: UNASSIGNED, label: t('shotUnassigned') }, ...shots.map((s) => ({ value: s.id, label: te.dyn(`shot.${s.id}`) }))]

  return (
    <div ref={ref} className="flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card" data-testid="photo-card" data-label={photo.label}>
      <button
        type="button"
        onClick={onEnlarge}
        aria-label={t('enlarge', { label: photo.label })}
        className="relative flex aspect-4/3 cursor-zoom-in items-center justify-center bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        {url ? <img src={url} alt={t('photoAlt', { label: photo.label })} loading="lazy" className={cn('size-full object-cover transition-opacity', !photo.included && 'opacity-45')} /> : <ImageIcon className="size-6 text-muted-foreground/60" />}
        <span className="absolute top-1.5 left-1.5 flex gap-1">
          <Pill tone="accent" className="bg-background/90 font-mono">
            {photo.label}
          </Pill>
        </span>
        {quality.issue !== 'none' && (
          <span className="absolute top-1.5 right-1.5">
            <Pill tone={quality.acceptable ? 'warning' : 'danger'} className="bg-background/90">
              {quality.acceptable ? t('lowQuality') : t('rejected')}
            </Pill>
          </span>
        )}
      </button>
      <div className="flex flex-1 flex-col gap-1.5 p-2">
        <SelectField size="sm" aria-label={t('shotOf', { label: photo.label })} value={photo.shot || UNASSIGNED} options={options} onChange={(shot) => onUpdate({ shot: shot === UNASSIGNED ? '' : shot })} />
        {quality.issue !== 'none' && <p className={cn('text-xs leading-snug', quality.acceptable ? 'text-warning' : 'text-destructive')}>{te.dyn(`photoIssue.${quality.issue}`)}</p>}
        {photo.analysis?.description && (
          <p className="line-clamp-2 text-xs leading-snug text-muted-foreground" title={photo.analysis.description}>
            {photo.analysis.description}
          </p>
        )}
        <div className="mt-auto flex items-center justify-between gap-2 pt-0.5">
          <CheckboxField checked={photo.included} label={quality.acceptable ? t('include') : t('includeAnyway')} onChange={(included) => onUpdate({ included })} className="min-w-0 [&_label]:text-xs" />
          <span className="flex shrink-0 items-center gap-1">
            {photo.gps && (
              <Tip label={t('hasGps')}>
                <MapPinIcon className="size-3.5 text-muted-foreground" aria-label={t('hasGps')} />
              </Tip>
            )}
            <IconButton icon={Trash2Icon} label={t('deletePhoto', { label: photo.label })} size="icon-xs" className="text-muted-foreground hover:text-destructive" onClick={onDelete} />
          </span>
        </div>
      </div>
    </div>
  )
}
