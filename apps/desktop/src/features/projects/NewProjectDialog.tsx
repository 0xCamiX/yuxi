// The shortest path to a project: a name, what the building is used for and,
// optionally, the town where it is. Everything else is filled in later.

import { useEffect, useState } from 'react'
import { ChevronDownIcon, MapPinIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, SelectField, Spinner, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Location, UseType } from '@yuxi/ui/lib/types'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { useSession } from '@/stores/session'
import { PlacePicker } from '@/features/site/PlacePicker'

const NO_CITY = '__none__'
const DEFAULT_USE: UseType = 'warehouse'

export function NewProjectDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: (projectId: string) => void }) {
  const t = useT('projects')
  const tc = useT('common')
  const te = useT('enums')
  const lists = useSession((s) => s.lists)
  const [name, setName] = useState('')
  const [client, setClient] = useState('')
  const [use, setUse] = useState<UseType>(DEFAULT_USE)
  const [city, setCity] = useState(NO_CITY)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setName('')
    setClient('')
    setUse(DEFAULT_USE)
    setCity(NO_CITY)
  }, [open])

  const valid = name.trim() !== ''
  const create = async () => {
    if (!valid || busy) return
    setBusy(true)
    const preset = lists?.places.find((c) => c.name === city)
    const location: Location | undefined = preset
      ? { address: '', city: preset.name, lat: preset.lat, lon: preset.lon, altitudeM: preset.altitudeM, terrain: 'suburban', shelter: 'semi_sheltered', source: 'city', mapsUrl: '' }
      : undefined
    const bundle = await attempt(() => call('project_create', { name: name.trim(), use, client: { name: client.trim(), contact: '', phone: '', email: '' }, location }))
    setBusy(false)
    if (bundle) onCreated(bundle.project.id)
  }

  const uses = (lists?.achRanges ?? []).map((r) => ({ value: r.use, label: te.dyn(`use.${r.use}`) }))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="new-project-dialog">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            create()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('dialogTitle')}</DialogTitle>
            <DialogDescription>{t('dialogDescription')}</DialogDescription>
          </DialogHeader>
          <FieldGrid columns={2}>
            <Field label={t('fieldName')} span={2}>
              <TextField value={name} onChange={setName} placeholder={t('fieldNamePlaceholder')} autoFocus maxLength={120} />
            </Field>
            <Field label={t('fieldClient')}>
              <TextField value={client} onChange={setClient} placeholder={t('fieldClientPlaceholder')} maxLength={120} />
            </Field>
            <Field label={t('fieldUse')} hint={t('fieldUseHint')}>
              <SelectField value={use} options={uses} onChange={setUse} />
            </Field>
            <Field label={t('fieldCity')} hint={t('fieldCityHint')} span={2}>
              <PlacePicker onPick={(place) => setCity(place.name)}>
                <Button type="button" variant="outline" className="w-full justify-start font-normal" data-testid="project-city">
                  <MapPinIcon className="text-muted-foreground" />
                  <span className="flex-1 truncate text-left">{city === NO_CITY ? t('cityLater') : city}</span>
                  <ChevronDownIcon className="text-muted-foreground" />
                </Button>
              </PlacePicker>
            </Field>
          </FieldGrid>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={!valid || busy} data-testid="project-create">
              {busy && <Spinner />}
              {t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
