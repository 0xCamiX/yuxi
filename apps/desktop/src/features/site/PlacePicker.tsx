// A town of Colombia to place a project: typed to search, by town or department,
// with or without accents. It fills the town centre; the exact point is then
// set on the map.

import { useState, type ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@yuxi/ui/components/ui/popover'
import { useT } from '@yuxi/ui/i18n'
import type { Place } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { useSession } from '@/stores/session'

/** Lower case and without accents, so "bogota" finds Bogotá. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function PlacePicker({ onPick, children, align = 'start' }: { onPick: (place: Place) => void; children: ReactNode; align?: 'start' | 'end' }) {
  const t = useT('site')
  const f = useUnits()
  const places = useSession((s) => s.lists?.places) ?? []
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-80 p-0" data-testid="place-picker">
        <Command filter={(value, search) => (fold(value).includes(fold(search.trim())) ? 1 : 0)}>
          <CommandInput placeholder={t('placeSearch')} />
          <CommandList className="max-h-72">
            <CommandEmpty>{t('placeNone')}</CommandEmpty>
            {places.map((place) => (
              <CommandItem
                key={`${place.name}-${place.department}`}
                value={`${place.name} ${place.department}`}
                onSelect={() => {
                  onPick(place)
                  setOpen(false)
                }}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{place.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{place.department}</span>
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{f.length(place.altitudeM, 0)}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
