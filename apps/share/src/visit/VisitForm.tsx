// The form of a site visit, for the phone. It keeps every keystroke on the
// device, says what is still missing and hands Yuxi a project to import.

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { cn } from 'cn'
import { CameraIcon, CheckIcon, CircleAlertIcon, DownloadIcon, ImagesIcon, LocateFixedIcon, PlusIcon, PrinterIcon, Share2Icon, Trash2Icon } from 'lucide-react'
import { CheckboxField, Field, FieldGrid, Notice, SelectField, TextAreaField, TextField, type Option } from '@yuxi/ui/components/fields'
import { Button } from '@yuxi/ui/components/ui/button'
import { TooltipProvider } from '@yuxi/ui/components/ui/tooltip'
import { LOCALE_NAMES, LOCALES, useT } from '@yuxi/ui/i18n'
import type { Locale } from '@yuxi/ui/lib/types'
import { METRIC, useUnits } from '@yuxi/ui/lib/units'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { fileName, toArchive } from './archive'
import { Choice, Figure, FormSection, Grid, ItemCard, Measure, Pair, PhotoButton, Tap } from './parts'
import { addPhoto, deletePhoto, deletePhotosOf, photosOf } from './photo-store'
import { loadVisits, saveVisits, startVisit, type Saved } from './store'
import { VisitSheet } from './VisitSheet'
import { emptyHeat, emptyOpening, emptyVent, heatDone, MAX_THERMAL, missingOf, newKey, openingDone, SHOTS, thermalDone, TYPICAL_HEAT, ventDone, WALL_IDS, type Missing, type SectionId, type Visit } from './visit'

const COMPASS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']
const MAX_ALIKE = 60

const SECTIONS: { id: SectionId; title: Parameters<ReturnType<typeof useT<'visit'>>>[0] }[] = [
  { id: 'place', title: 'secPlace' }, { id: 'project', title: 'secProject' }, { id: 'use', title: 'secUse' }, { id: 'sizes', title: 'secSizes' }, { id: 'roof', title: 'secRoof' }, { id: 'walls', title: 'secWalls' },
  { id: 'openings', title: 'secOpenings' }, { id: 'heat', title: 'secHeat' }, { id: 'thermal', title: 'secThermal' }, { id: 'vents', title: 'secVents' }, { id: 'photos', title: 'secPhotos' }, { id: 'consent', title: 'secConsent' }, { id: 'notes', title: 'secNotes' },
]

/** Keeps the page and what it loaded, so the form opens at a building without signal. */
async function keepOffline() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  await navigator.serviceWorker.register('/visita-sw.js', { scope: '/visita' })
  const cache = await caches.open('yuxi-visita')
  const loaded = performance.getEntriesByType('resource').map((r) => r.name).filter((url) => url.startsWith(`${location.origin}/_astro/`))
  await cache.addAll([...new Set(['/visita', ...loaded])])
}

export default function VisitForm() {
  useState(() => usePreferences.setState((s) => ({ preferences: { ...s.preferences, units: METRIC, theme: 'light' } })))
  const t = useT('visit')
  const te = useT('enums')
  const ts = useT('site')
  const f = useUnits()
  const locale = usePreferences((s) => s.preferences.locale)
  const [saved, setSaved] = useState<Saved>(loadVisits)
  const [stored, setStored] = useState(true)
  const [gps, setGps] = useState<{ state: 'idle' | 'busy' | 'failed' } | { state: 'done'; metres: number }>({ state: 'idle' })
  const [sheet, setSheet] = useState<'filled' | 'blank'>('filled')
  const [savedFile, setSavedFile] = useState<string | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [reading, setReading] = useState(false)
  const [failedPhotos, setFailedPhotos] = useState<string[]>([])
  const visit = saved.visits.find((v) => v.id === saved.current) ?? saved.visits[0]!

  useEffect(() => setStored(saveVisits(saved)), [saved])
  useEffect(() => void keepOffline().catch(() => {}), [])
  useEffect(() => { document.title = t('title'); document.documentElement.lang = locale }, [t, locale])

  // The pictures of the visit on screen, from the photo store.
  useEffect(() => {
    let urls: string[] = []
    let gone = false
    photosOf(visit.id).then((files) => {
      if (gone) return
      const loaded = files.map((p) => [p.id, thumbUrl(p.thumbnail)] as const)
      urls = loaded.map(([, url]) => url)
      setThumbs((now) => ({ ...now, ...Object.fromEntries(loaded) }))
    }).catch(() => {})
    return () => { gone = true; urls.forEach((url) => URL.revokeObjectURL(url)) }
  }, [visit.id])

  const change = (edit: (draft: Visit) => void) => {
    setSavedFile(null)
    setSaved((s) => ({ ...s, visits: s.visits.map((v) => {
      if (v.id !== visit.id) return v
      const draft = structuredClone(v)
      edit(draft)
      return draft
    }) }))
  }
  const open = (id: string) => { setSaved((s) => ({ ...s, current: id })); setGps({ state: 'idle' }); setSavedFile(null) }
  const start = () => {
    const next = startVisit(visit.visitor)
    setSaved((s) => ({ current: next.id, visits: [next, ...s.visits] }))
    setGps({ state: 'idle' })
    window.scrollTo(0, 0)
  }
  const remove = () => {
    if (!window.confirm(t('deleteConfirm', { name: visit.name || t('untitled') }))) return
    void deletePhotosOf(visit.id).catch(() => {})
    setSaved((s) => {
      const rest = s.visits.filter((v) => v.id !== visit.id)
      const visits = rest.length > 0 ? rest : [startVisit(visit.visitor)]
      return { current: visits[0]!.id, visits }
    })
  }
  const setLocale = (next: Locale) => {
    usePreferences.setState((s) => ({ preferences: { ...s.preferences, locale: next } }))
    try { localStorage.setItem('yuxi.locale', next) } catch {}
  }

  const missing = useMemo(() => missingOf(visit), [visit])
  const blocking = missing.filter((m) => m.blocks)
  const lacks = (id: SectionId) => missing.some((m) => m.section === id)
  const nameOf = (m: Missing) => {
    const label = t.dyn(m.label)
    if (m.item === undefined) return label
    if (m.section === 'openings') return t('item', { name: te.dyn(`openingKind.${visit.openings[m.item - 1]!.kind}`), number: m.item })
    if (m.section === 'thermal') return t('item', { name: label, number: m.item })
    if (m.section === 'heat') return visit.heat[m.item - 1]!.description || t('item', { name: label, number: m.item })
    return t('item', { name: te.dyn(`existingVent.${visit.vents[m.item - 1]!.kind}`), number: m.item })
  }
  const goTo = (id: string) => document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const options = <const T extends string>(prefix: string, values: readonly T[]): Option<T>[] => values.map((value) => ({ value, label: te.dyn(`${prefix}.${value}`) }))
  const wallOptions = WALL_IDS.map((id) => ({ value: id, label: visit.walls[id].partyWall ? t('wallParty', { wall: te.dyn(`wall.${id}`) }) : te.dyn(`wall.${id}`), disabled: visit.walls[id].partyWall }))

  const locate = () => {
    if (!navigator.geolocation) return setGps({ state: 'failed' })
    setGps({ state: 'busy' })
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        change((v) => {
          v.lat = Number(coords.latitude.toFixed(6))
          v.lon = Number(coords.longitude.toFixed(6))
          if (coords.altitude !== null) v.altitudeM = Math.round(coords.altitude)
        })
        setGps({ state: 'done', metres: Math.round(coords.accuracy) })
      },
      () => setGps({ state: 'failed' }),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    )
  }

  const addThermal = async (pictures: File[]) => {
    setReading(true)
    setFailedPhotos([])
    for (const picture of pictures.slice(0, MAX_THERMAL - visit.thermal.length)) {
      try {
        const { point, files } = await addPhoto(visit.id, picture)
        setThumbs((now) => ({ ...now, [point.key]: thumbUrl(files.thumbnail) }))
        change((v) => void v.thermal.push(point))
      } catch {
        setFailedPhotos((now) => [...now, picture.name])
      }
    }
    setReading(false)
  }

  const makeFile = async (): Promise<File | null> => {
    const bytes = toArchive(visit, visit.thermal.length > 0 ? await photosOf(visit.id) : [], locale)
    return bytes && new File([bytes], fileName(visit), { type: 'application/octet-stream' })
  }
  const download = async () => {
    const file = await makeFile()
    if (!file) return
    const url = URL.createObjectURL(file)
    const link = Object.assign(document.createElement('a'), { href: url, download: file.name })
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    setSavedFile(file.name)
  }
  // Not every phone lets a page hand over this kind of file: where it does not, there is the download.
  const canSend = useMemo(() => {
    try { return !!navigator.canShare?.({ files: [new File(['x'], 'visita.yuxi', { type: 'application/octet-stream' })] }) } catch { return false }
  }, [])
  const send = async () => {
    const file = await makeFile()
    if (file) await navigator.share({ files: [file], title: visit.name }).catch(() => {})
  }
  const print = (which: 'filled' | 'blank') => {
    flushSync(() => setSheet(which))
    window.print()
  }

  const wallLengthOf = (wall: 'A' | 'B' | 'C' | 'D' | null) => (wall === null ? undefined : ((wall === 'A' || wall === 'C' ? visit.lengthM : visit.widthM) ?? undefined))
  const none = (key: 'openings' | 'heat' | 'vents', label: string) => visit[key].length === 0 && <CheckboxField checked={visit.none[key]} label={label} onChange={(on) => change((v) => void (v.none[key] = on))} />
  const add = (label: string, onClick: () => void, testId: string) => (
    <Button type="button" variant="outline" className="h-11 w-full" onClick={onClick} data-testid={testId}>
      <PlusIcon /> {label}
    </Button>
  )
  const alike = (value: number, onChange: (n: number) => void, label = t('quantity')) => <Figure label={label} value={value} min={1} max={MAX_ALIKE} decimals={0} onChange={(n) => n !== null && onChange(Math.round(n))} />

  const body: Record<SectionId, { hint?: string; content: ReactNode }> = {
    place: {
      content: (
        <>
          <div className="flex flex-col gap-2">
            <Button type="button" className="h-12 w-full text-base" onClick={locate} disabled={gps.state === 'busy'} data-testid="visit-gps">
              <LocateFixedIcon /> {t(gps.state === 'busy' ? 'locating' : 'useLocation')}
            </Button>
            <p role="status" className={cn('text-sm leading-snug', gps.state === 'failed' ? 'text-destructive' : gps.state === 'done' ? 'text-success' : 'text-muted-foreground')} data-testid="visit-gps-status">
              {gps.state === 'failed' ? t('locationFailed') : gps.state === 'done' ? t('locationDone', { metres: gps.metres }) : t('locationHint')}
            </p>
          </div>
          <Pair>
            <Figure label={t('latitude')} value={visit.lat} min={-90} max={90} decimals={6} onChange={(n) => change((v) => void (v.lat = n))} />
            <Figure label={t('longitude')} value={visit.lon} min={-180} max={180} decimals={6} onChange={(n) => change((v) => void (v.lon = n))} />
          </Pair>
          <Grid>
            <Measure label={t('altitude')} hint={t('altitudeHint')} quantity="length" value={visit.altitudeM} min={-100} max={6000} decimals={0} onChange={(n) => change((v) => void (v.altitudeM = n))} />
            <Field label={t('city')}><TextField value={visit.city} onChange={(s) => change((v) => void (v.city = s))} /></Field>
            <Field label={t('address')}><TextField value={visit.address} onChange={(s) => change((v) => void (v.address = s))} /></Field>
            <Field label={t('mapsUrl')} hint={t('mapsUrlHint')}><TextField type="url" value={visit.mapsUrl} onChange={(s) => change((v) => void (v.mapsUrl = s))} /></Field>
            <Choice label={t('terrain')} value={visit.terrain} options={options('terrain', ['open', 'suburban', 'urban'])} onChange={(x) => change((v) => void (v.terrain = x))} />
            <Choice label={t('shelter')} value={visit.shelter} options={options('shelter', ['exposed', 'semi_sheltered', 'sheltered'])} onChange={(x) => change((v) => void (v.shelter = x))} />
          </Grid>
        </>
      ),
    },
    project: {
      content: (
        <Grid>
          <Field label={t('name')}><TextField value={visit.name} placeholder={t('namePlaceholder')} onChange={(s) => change((v) => void (v.name = s))} /></Field>
          <Field label={t('client')}><TextField value={visit.client.name} onChange={(s) => change((v) => void (v.client.name = s))} /></Field>
          <Field label={t('contact')}><TextField value={visit.client.contact} onChange={(s) => change((v) => void (v.client.contact = s))} /></Field>
          <Field label={t('phone')}><TextField type="tel" value={visit.client.phone} onChange={(s) => change((v) => void (v.client.phone = s))} /></Field>
          <Field label={t('email')}><TextField type="email" value={visit.client.email} onChange={(s) => change((v) => void (v.client.email = s))} /></Field>
          <Field label={t('date')}><TextField type="date" value={visit.date} onChange={(s) => s && change((v) => void (v.date = s))} /></Field>
          <Field label={t('visitor')}><TextField value={visit.visitor} onChange={(s) => change((v) => void (v.visitor = s))} /></Field>
        </Grid>
      ),
    },
    use: {
      content: (
        <Grid>
          <Choice label={t('use')} value={visit.use} testId="visit-use-type" options={options('use', ['warehouse', 'assembly_workshop', 'welding_workshop', 'polluting_workshop', 'foundry', 'kitchen', 'office', 'residential', 'other'])} onChange={(x) => change((v) => void (v.use = x))} />
          <Figure label={t('people')} value={visit.people} min={0} max={5000} decimals={0} onChange={(n) => change((v) => void (v.people = n))} />
          <Field label={t('schedule')}><TextField value={visit.schedule} placeholder={t('schedulePlaceholder')} onChange={(s) => change((v) => void (v.schedule = s))} /></Field>
          <Measure label={t('maxIndoorTemp')} quantity="temp" value={visit.maxIndoorTempC} min={0} max={60} decimals={1} onChange={(n) => change((v) => void (v.maxIndoorTempC = n))} />
          <Measure label={t('indoorTemp')} quantity="temp" value={visit.indoorTempC} min={-20} max={70} decimals={1} onChange={(n) => change((v) => void (v.indoorTempC = n))} />
          <Measure label={t('outdoorTemp')} quantity="temp" value={visit.outdoorTempC} min={-20} max={60} decimals={1} onChange={(n) => change((v) => void (v.outdoorTempC = n))} />
        </Grid>
      ),
    },
    sizes: {
      hint: t('sizesHint'),
      content: (
        <>
          <WallPlan />
          <Pair>
            <Measure label={t('length')} quantity="length" value={visit.lengthM} min={0.5} max={500} onChange={(n) => change((v) => void (v.lengthM = n))} />
            <Measure label={t('width')} quantity="length" value={visit.widthM} min={0.5} max={500} onChange={(n) => change((v) => void (v.widthM = n))} />
          </Pair>
          <Grid>
            <Measure label={t('eaveHeight')} hint={t('eaveHeightHint')} quantity="length" value={visit.eaveHeightM} min={0.5} max={60} onChange={(n) => change((v) => void (v.eaveHeightM = n))} />
            {visit.roof.shape !== 'flat' && <Measure label={t('ridgeHeight')} hint={t('ridgeHeightHint')} quantity="length" value={visit.ridgeHeightM} min={0.5} max={80} onChange={(n) => change((v) => void (v.ridgeHeightM = n))} />}
            <Figure label={t('azimuth')} hint={t('azimuthHint')} value={visit.azimuthDeg} min={0} max={360} decimals={0} unit="°" onChange={(n) => change((v) => void (v.azimuthDeg = n))} />
            <Field label={t('azimuthPick')}>
              <SelectField value={visit.azimuthDeg === null ? null : COMPASS[Math.round(visit.azimuthDeg / 45) % 8]!} placeholder="—" options={options('compass', COMPASS)} onChange={(c) => change((v) => void (v.azimuthDeg = COMPASS.indexOf(c) * 45))} />
            </Field>
            <Field label={t('reference')}><TextField value={visit.referenceDescription} placeholder={t('referencePlaceholder')} onChange={(s) => change((v) => void (v.referenceDescription = s))} /></Field>
            <Measure label={t('referenceLength')} quantity="length" value={visit.referenceLengthM} min={0.05} max={100} onChange={(n) => change((v) => void (v.referenceLengthM = n))} />
          </Grid>
        </>
      ),
    },
    roof: {
      content: (
        <>
          <Grid>
            <Choice label={t('roofShape')} value={visit.roof.shape} options={options('roofShape', ['gable', 'mono_pitch', 'half_hip', 'hip', 'arched', 'flat'])} onChange={(x) => change((v) => void (v.roof.shape = x))} />
            {visit.roof.shape !== 'flat' && <Choice label={t('ridgeAxis')} value={visit.roof.ridgeAxis} options={options('ridgeAxis', ['length', 'width'])} onChange={(x) => change((v) => void (v.roof.ridgeAxis = x))} />}
            <Choice label={t('roofMaterial')} value={visit.roof.material} options={options('roofMaterial', ['fiber_cement', 'metal', 'pvc', 'insulated_panel', 'polycarbonate', 'clay_tile', 'concrete_slab'])} onChange={(x) => change((v) => void (v.roof.material = x))} />
            <Choice label={t('roofTone')} value={visit.roof.tone} options={options('tone', ['light', 'medium', 'dark'])} onChange={(x) => change((v) => void (v.roof.tone = x))} />
            <Measure label={t('roofTopTemp')} hint={t('roofTempHint')} quantity="temp" value={visit.roof.topTempC} min={-20} max={120} decimals={1} onChange={(n) => change((v) => void (v.roof.topTempC = n))} />
            <Measure label={t('roofUnderTemp')} quantity="temp" value={visit.roof.undersideTempC} min={-20} max={120} decimals={1} onChange={(n) => change((v) => void (v.roof.undersideTempC = n))} />
          </Grid>
          <CheckboxField checked={visit.roof.insulated} label={t('insulated')} onChange={(on) => change((v) => void (v.roof.insulated = on))} />
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t('ceiling')}</span>
            <Tap label={t('ceiling')} value={visit.ceiling.exists === null ? null : visit.ceiling.exists ? 'yes' : 'no'} options={[{ value: 'yes', label: t('ceilingYes') }, { value: 'no', label: t('ceilingNo') }]} onChange={(x) => change((v) => void (v.ceiling.exists = x === null ? null : x === 'yes'))} />
          </div>
          {visit.ceiling.exists && (
            <Grid>
              <Measure label={t('ceilingHeight')} quantity="length" value={visit.ceiling.heightM} min={1.8} max={60} onChange={(n) => change((v) => void (v.ceiling.heightM = n))} />
              <Choice label={t('ceilingConnection')} value={visit.ceiling.connection} options={options('ceilingConnection', ['none', 'grilles', 'ducts'])} onChange={(x) => change((v) => void (v.ceiling.connection = x))} />
              {visit.ceiling.connection === 'grilles' && <Measure label={t('grilleArea')} quantity="area" value={visit.ceiling.grilleAreaM2} min={0.01} max={1000} onChange={(n) => change((v) => void (v.ceiling.grilleAreaM2 = n))} />}
            </Grid>
          )}
        </>
      ),
    },
    walls: {
      content: (
        <div className="flex flex-col gap-3">
          {WALL_IDS.map((id) => (
            <div key={id} className="flex flex-col gap-2 border-b pb-3 last:border-0 last:pb-0">
              <span className="text-sm font-medium">{te.dyn(`wall.${id}`)}</span>
              <Grid>
                <Choice label={t('wallMaterial')} value={visit.walls[id].material} options={options('wallMaterial', ['masonry', 'concrete', 'metal_sheet', 'lightweight'])} onChange={(x) => change((v) => void (v.walls[id].material = x))} />
                <CheckboxField className="sm:pt-5" checked={visit.walls[id].partyWall} label={t('partyWall')} onChange={(on) => change((v) => {
                  v.walls[id].partyWall = on
                  // Nothing opens on a wall shared with the neighbour.
                  if (on) for (const o of v.openings) if (o.wall === id) o.wall = null
                })} />
              </Grid>
            </div>
          ))}
        </div>
      ),
    },
    openings: {
      hint: t('openingsHint'),
      content: (
        <>
          {visit.openings.map((o, i) => {
            const set = (edit: (item: typeof o) => void) => change((v) => edit(v.openings[i]!))
            const length = wallLengthOf(o.wall)
            return (
              <ItemCard key={o.key} testId={`visit-opening-${i + 1}`} done={openingDone(o)} title={t('item', { name: te.dyn(`openingKind.${o.kind}`), number: i + 1 })}
                onDuplicate={() => change((v) => void v.openings.splice(i + 1, 0, { ...structuredClone(v.openings[i]!), key: newKey(), positionM: null }))} onRemove={() => change((v) => void v.openings.splice(i, 1))}>
                <Pair>
                  <Choice label={t('kind')} value={o.kind} options={options('openingKind', ['window', 'door', 'gate', 'louver', 'lattice'])} onChange={(x) => set((d) => { if (d.sillHeightM === null && (x === 'door' || x === 'gate')) d.sillHeightM = 0; d.kind = x })} />
                  <Choice label={t('wall')} value={o.wall} options={wallOptions} onChange={(x) => set((d) => void (d.wall = x))} />
                  <Measure label={t('openingWidth')} quantity="length" value={o.widthM} min={0.05} max={length ?? 500} onChange={(n) => set((d) => void (d.widthM = n))} />
                  <Measure label={t('openingHeight')} quantity="length" value={o.heightM} min={0.05} max={60} onChange={(n) => set((d) => void (d.heightM = n))} />
                </Pair>
                <Grid>
                  <Measure label={t('openingSill')} quantity="length" value={o.sillHeightM} min={0} max={60} onChange={(n) => set((d) => void (d.sillHeightM = n))} />
                  <Figure label={t('openPart')} hint={t('openPartHint')} value={o.openPct} min={0} max={100} decimals={0} unit="%" onChange={(n) => set((d) => void (d.openPct = n))} />
                  {alike(o.quantity, (n) => set((d) => void (d.quantity = n)))}
                  {o.quantity === 1 && <Measure label={t('openingPosition')} hint={t('openingPositionHint')} quantity="length" value={o.positionM} min={0} max={length ?? 500} onChange={(n) => set((d) => void (d.positionM = n))} />}
                </Grid>
                {o.quantity > 1 && <p className="text-xs leading-snug text-muted-foreground">{t('openingSpread')}</p>}
                <div className="flex flex-wrap gap-x-6 gap-y-3">
                  <CheckboxField checked={o.insectScreen} label={t('insectScreen')} onChange={(on) => set((d) => void (d.insectScreen = on))} />
                  <CheckboxField checked={o.securityBars} label={t('securityBars')} onChange={(on) => set((d) => void (d.securityBars = on))} />
                </div>
              </ItemCard>
            )
          })}
          {none('openings', t('noOpenings'))}
          {add(t('addOpening'), () => change((v) => { v.openings.push(emptyOpening(v.openings.length === 0 ? 'gate' : 'window')); v.none.openings = false }), 'visit-add-opening')}
        </>
      ),
    },
    heat: {
      hint: t('heatHint'),
      content: (
        <>
          {visit.heat.map((h, i) => {
            const set = (edit: (item: typeof h) => void) => change((v) => edit(v.heat[i]!))
            return (
              <ItemCard key={h.key} testId={`visit-heat-${i + 1}`} done={heatDone(h)} title={h.description || t('item', { name: t('secHeat'), number: i + 1 })}
                onDuplicate={() => change((v) => void v.heat.splice(i + 1, 0, { ...structuredClone(v.heat[i]!), key: newKey(), xM: null, yM: null }))} onRemove={() => change((v) => void v.heat.splice(i, 1))}>
                <Grid>
                  <Field label={t('heatName')}><TextField value={h.description} placeholder={t('heatNamePlaceholder')} onChange={(s) => set((d) => void (d.description = s))} /></Field>
                  {alike(h.quantity, (n) => set((d) => void (d.quantity = n)))}
                  <Figure label={t('heatPower')} hint={t('heatPowerHint')} value={h.powerW} min={0} max={5_000_000} decimals={0} unit="W" onChange={(n) => set((d) => void (d.powerW = n))} />
                  {!h.powerW && <Measure label={t('heatSurfaceTemp')} hint={t('heatSurfaceTempHint')} quantity="temp" value={h.surfaceTempC} min={0} max={1500} decimals={0} onChange={(n) => set((d) => void (d.surfaceTempC = n))} />}
                </Grid>
                <div className="grid grid-cols-3 gap-3">
                  <Measure label={t('heatLength')} quantity="length" value={h.lengthM} min={0.05} max={100} onChange={(n) => set((d) => void (d.lengthM = n))} />
                  <Measure label={t('heatWidth')} quantity="length" value={h.widthM} min={0.05} max={100} onChange={(n) => set((d) => void (d.widthM = n))} />
                  <Measure label={t('heatHeight')} quantity="length" value={h.heightM} min={0.05} max={30} onChange={(n) => set((d) => void (d.heightM = n))} />
                </div>
                {h.quantity > 1 ? <p className="text-xs leading-snug text-muted-foreground">{t('heatSpread')}</p> : (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t('heatPlace')}</span>
                    <div className="grid grid-cols-2 gap-3">
                      <Measure label={t('heatX')} quantity="length" value={h.xM} min={0} max={visit.lengthM ?? 500} onChange={(n) => set((d) => void (d.xM = n))} />
                      <Measure label={t('heatY')} quantity="length" value={h.yM} min={0} max={visit.widthM ?? 500} onChange={(n) => set((d) => void (d.yM = n))} />
                    </div>
                  </div>
                )}
              </ItemCard>
            )
          })}
          {none('heat', t('noHeat'))}
          {add(t('addHeat'), () => change((v) => { v.heat.push(emptyHeat()); v.none.heat = false }), 'visit-add-heat')}
          <Field label={t('heatPick')}>
            <SelectField value={null as string | null} placeholder="—" data-testid="visit-typical-heat" options={TYPICAL_HEAT.map((h) => ({ value: h.id, label: te.dyn(`load.${h.id}`), detail: `${f.num(h.powerW, 0)} W` }))}
              onChange={(id) => change((v) => {
                const typical = TYPICAL_HEAT.find((h) => h.id === id)!
                const [lengthM, widthM, heightM] = typical.size
                v.heat.push({ ...emptyHeat(), description: te.dyn(`load.${id}`), powerW: typical.powerW, lengthM, widthM, heightM })
                v.none.heat = false
              })} />
          </Field>
        </>
      ),
    },
    thermal: {
      hint: t('thermalHint'),
      content: (
        <>
          {visit.thermal.map((p, i) => {
            const set = (edit: (item: typeof p) => void) => change((v) => edit(v.thermal[i]!))
            const title = t('item', { name: t('thermalPoint'), number: i + 1 })
            const places = [t('thermalRoofInside'), t('thermalRoofOutside'), t('thermalWorkplace'), ...WALL_IDS.map((id) => te.dyn(`wall.${id}`)), ...visit.heat.flatMap((h) => h.description.trim() || [])]
            return (
              <ItemCard key={p.key} testId={`visit-thermal-${i + 1}`} done={thermalDone(p)} title={p.place || title} onRemove={() => { void deletePhoto(p.key).catch(() => {}); change((v) => void v.thermal.splice(i, 1)) }}>
                <div className="flex flex-col gap-3.5 sm:flex-row">
                  {thumbs[p.key] && <img src={thumbs[p.key]} alt={t('thermalPhoto', { number: i + 1 })} className="max-h-64 w-full rounded-md bg-muted object-contain sm:w-56" />}
                  <div className="flex min-w-0 flex-1 flex-col gap-3.5">
                    <Field label={t('thermalPlace')}><TextField value={p.place} placeholder={t('thermalPlacePlaceholder')} onChange={(s) => set((d) => void (d.place = s))} /></Field>
                    {p.place === '' && (
                      <div role="group" aria-label={t('thermalPick')} className="flex flex-wrap gap-1.5">
                        {[...new Set(places)].map((place) => <button key={place} type="button" onClick={() => set((d) => void (d.place = place))} className="min-h-9 rounded-full border px-3 text-xs font-medium">{place}</button>)}
                      </div>
                    )}
                    <Measure label={t('thermalTemp')} quantity="temp" value={p.tempC} min={-40} max={1500} decimals={1} onChange={(n) => set((d) => void (d.tempC = n))} />
                  </div>
                </div>
              </ItemCard>
            )
          })}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <PhotoButton multiple icon={ImagesIcon} label={t('thermalChoose')} disabled={reading || visit.thermal.length >= MAX_THERMAL} onPick={(files) => void addThermal(files)} testId="visit-thermal-choose" />
            <PhotoButton camera icon={CameraIcon} label={t('thermalTake')} disabled={reading || visit.thermal.length >= MAX_THERMAL} onPick={(files) => void addThermal(files)} testId="visit-thermal-take" />
          </div>
          <p role="status" className="text-xs text-muted-foreground">{reading ? t('thermalReading') : t('thermalLimit', { max: MAX_THERMAL })}</p>
          {failedPhotos.length > 0 && <Notice tone="warning">{t('thermalFailed', { file: failedPhotos.join(', ') })}</Notice>}
        </>
      ),
    },
    vents: {
      hint: t('ventsHint'),
      content: (
        <>
          {visit.vents.map((x, i) => {
            const set = (edit: (item: typeof x) => void) => change((v) => edit(v.vents[i]!))
            const fan = x.kind === 'exhaust_fan' || x.kind === 'supply_fan'
            return (
              <ItemCard key={x.key} testId={`visit-vent-${i + 1}`} done={ventDone(x)} title={t('item', { name: te.dyn(`existingVent.${x.kind}`), number: i + 1 })}
                onDuplicate={() => change((v) => void v.vents.splice(i + 1, 0, { ...structuredClone(v.vents[i]!), key: newKey() }))} onRemove={() => change((v) => void v.vents.splice(i, 1))}>
                <Grid>
                  <Choice label={t('kind')} value={x.kind} options={options('existingVent', ['wind_turbine', 'exhaust_fan', 'supply_fan', 'roof_opening'])} onChange={(k) => set((d) => { d.kind = k; if (k === 'supply_fan' && d.place === 'roof') d.place = null })} />
                  <Figure label={t('ventQuantity')} value={x.quantity} min={1} max={500} decimals={0} onChange={(n) => n !== null && set((d) => void (d.quantity = Math.round(n)))} />
                  {x.kind === 'wind_turbine' && <Figure label={t('ventThroat')} hint={t('ventThroatHint')} value={x.throatCm} min={5} max={300} decimals={0} unit="cm" onChange={(n) => set((d) => void (d.throatCm = n))} />}
                  {x.kind === 'roof_opening' && <Measure label={t('ventArea')} quantity="area" value={x.areaM2} min={0.01} max={500} onChange={(n) => set((d) => void (d.areaM2 = n))} />}
                  {fan && <Measure label={t('ventFlow')} hint={t('ventFlowHint')} quantity="flow" value={x.flowM3h} min={1} max={500_000} decimals={0} onChange={(n) => set((d) => void (d.flowM3h = n))} />}
                  {fan && <Figure label={t('ventDiameter')} value={x.diameterCm} min={5} max={300} decimals={0} unit="cm" onChange={(n) => set((d) => void (d.diameterCm = n))} />}
                  {fan && <Choice label={t('ventPlace')} value={x.place} options={[...wallOptions, ...(x.kind === 'exhaust_fan' ? [{ value: 'roof' as const, label: t('ventRoof') }] : [])]} onChange={(p) => set((d) => void (d.place = p))} />}
                </Grid>
                <div className="flex flex-col gap-1">
                  <CheckboxField checked={x.works} label={t('ventWorks')} onChange={(on) => set((d) => void (d.works = on))} />
                  {!x.works && <p className="text-xs leading-snug text-muted-foreground">{t('ventWorksHint')}</p>}
                </div>
              </ItemCard>
            )
          })}
          {none('vents', t('noVents'))}
          {add(t('addVent'), () => change((v) => { v.vents.push(emptyVent('wind_turbine')); v.none.vents = false }), 'visit-add-vent')}
        </>
      ),
    },
    photos: {
      hint: t('photosHint'),
      content: (
        <ul className="flex flex-col">
          {SHOTS.map((s) => (
            <li key={s.id} className="flex flex-col gap-2 border-b py-3 first:pt-0 last:border-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex flex-col">
                <span className="text-sm font-medium">{te.dyn(`shot.${s.id}`)}</span>
                <span className="text-xs leading-snug text-muted-foreground">{te.dyn(`shotHint.${s.id}`)}</span>
              </span>
              <span className="shrink-0 sm:w-60">
                <Tap label={te.dyn(`shot.${s.id}`)} value={visit.photos[s.id] ?? null} options={[{ value: 'taken', label: t('photoTaken') }, { value: 'skipped', label: t('photoSkip') }]}
                  onChange={(x) => change((v) => { if (x === null) delete v.photos[s.id]; else v.photos[s.id] = x })} />
              </span>
            </li>
          ))}
        </ul>
      ),
    },
    consent: {
      hint: t('consentHint'),
      content: (
        <>
          <CheckboxField checked={visit.consent.granted} label={t('consentText')} onChange={(on) => change((v) => void (v.consent.granted = on))} />
          <Grid>
            <Field label={t('consentBy')}><TextField value={visit.consent.by} onChange={(s) => change((v) => void (v.consent.by = s))} /></Field>
            <Choice label={t('consentMethod')} value={visit.consent.method || null} options={[ts('consentMethodSigned'), ts('consentMethodEmail'), ts('consentMethodWhatsapp'), ts('consentMethodVerbal')].map((m) => ({ value: m, label: m }))} onChange={(x) => change((v) => void (v.consent.method = x))} />
          </Grid>
        </>
      ),
    },
    notes: { hint: t('notesHint'), content: <TextAreaField rows={5} value={visit.notes} onChange={(s) => change((v) => void (v.notes = s))} /> },
  }

  const list = (items: Missing[]) => (
    <ul className="flex flex-col">
      {items.map((m, i) => (
        <li key={i}>
          <button type="button" onClick={() => goTo(m.section)} className="flex min-h-10 w-full items-center text-left text-sm font-medium underline underline-offset-4">{nameOf(m)}</button>
        </li>
      ))}
    </ul>
  )

  return (
    <TooltipProvider>
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 pb-16 [&_[data-slot=input-group]]:h-11 [&_[data-slot=input]]:h-11 [&_[data-slot=select-trigger]]:min-h-11 print:hidden" data-testid="visit-form">
        <header className="flex flex-col gap-3 pt-5">
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-2xl font-semibold">{t('title')}</h1>
            <div className="flex shrink-0 rounded-lg border p-0.5 text-xs">
              {LOCALES.map((l) => (
                <button key={l} type="button" aria-pressed={l === locale} aria-label={LOCALE_NAMES[l]} onClick={() => setLocale(l)} className={cn('min-h-8 min-w-9 rounded-md px-2 font-medium uppercase', l === locale ? 'bg-muted' : 'text-muted-foreground')} data-testid={`visit-locale-${l}`}>{l}</button>
              ))}
            </div>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">{t('intro')}</p>
          <div className="flex flex-wrap items-end gap-2">
            {saved.visits.length > 1 && (
              <Field label={t('visits')} className="min-w-48 flex-1">
                <SelectField value={visit.id} options={saved.visits.map((v) => ({ value: v.id, label: v.name || t('untitled'), detail: v.date }))} onChange={open} data-testid="visit-list" />
              </Field>
            )}
            <Button type="button" variant="outline" className="h-11" onClick={start} data-testid="visit-new"><PlusIcon /> {t('newVisit')}</Button>
          </div>
        </header>

        <nav className="sticky top-0 z-20 -mx-4 flex flex-col gap-2 border-b bg-background px-4 py-2.5" aria-label={t('title')}>
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="min-w-0 truncate font-medium">{visit.name || t('untitled')}</span>
            <span className={cn('shrink-0', missing.length === 0 ? 'text-success' : 'text-muted-foreground')} data-testid="visit-missing">{missing.length === 0 ? t('complete') : t.n('missing', missing.length)}</span>
          </div>
          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5">
            {SECTIONS.map((s, i) => (
              <button key={s.id} type="button" onClick={() => goTo(s.id)} aria-label={t(s.title)} className={cn('flex min-h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-medium whitespace-nowrap', lacks(s.id) ? 'text-muted-foreground' : 'border-success/40 text-success')}>
                {lacks(s.id) ? `${i + 1}.` : <CheckIcon className="size-3.5" aria-hidden />} {t(s.title)}
              </button>
            ))}
          </div>
        </nav>

        {SECTIONS.map((s, i) => (
          <FormSection key={s.id} id={s.id} number={i + 1} title={t(s.title)} hint={body[s.id].hint} done={!lacks(s.id) && (s.id !== 'thermal' || visit.thermal.length > 0) && (s.id !== 'notes' || visit.notes.trim() !== '')}>
            {body[s.id].content}
          </FormSection>
        ))}

        <section id="sec-finish" className="flex flex-col gap-4 rounded-xl border bg-card p-4" data-testid="visit-finish">
          <h2 className="text-lg font-semibold">{blocking.length === 0 ? t('finishReady') : t('secFinish')}</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">{t('finishText')}</p>
          {blocking.length > 0 ? <div><p className="flex items-center gap-1.5 text-sm text-warning"><CircleAlertIcon className="size-4" aria-hidden /> {t('finishBlocked')}</p>{list(blocking)}</div> : missing.length > 0 && <div><p className="text-sm">{t('finishMissing')}</p>{list(missing)}</div>}
          <FieldGrid>
            <Button type="button" className="h-12 text-base" disabled={blocking.length > 0} onClick={() => void download()} data-testid="visit-download"><DownloadIcon /> {t('makeFile')}</Button>
            {canSend && <Button type="button" variant="outline" className="h-12 text-base" disabled={blocking.length > 0} onClick={() => void send()} data-testid="visit-send"><Share2Icon /> {t('sendFile')}</Button>}
            <Button type="button" variant="outline" className="h-11" onClick={() => print('filled')} data-testid="visit-print"><PrinterIcon /> {t('printFilled')}</Button>
            <Button type="button" variant="outline" className="h-11" onClick={() => print('blank')} data-testid="visit-print-blank"><PrinterIcon /> {t('printBlank')}</Button>
          </FieldGrid>
          {savedFile && <Notice tone="success">{t('fileSaved', { file: savedFile })}</Notice>}
        </section>

        <footer className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span role="status" className={cn(!stored && 'text-destructive')}>{t(stored ? 'saved' : 'notSaved')}</span>
          <Button type="button" variant="ghost" className="h-11 text-destructive" onClick={remove} data-testid="visit-delete"><Trash2Icon /> {t('deleteVisit')}</Button>
        </footer>
      </div>
      <VisitSheet visit={visit} thumbs={thumbs} blank={sheet === 'blank'} />
    </TooltipProvider>
  )
}

const thumbUrl = (jpeg: ArrayBuffer) => URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }))

/** The building from above, with the letters every other question uses. */
function WallPlan() {
  const ts = useT('site')
  return (
    <svg viewBox="0 0 220 128" className="mx-auto w-full max-w-72 text-foreground" role="img" aria-label={ts('diagramLabel')}>
      <rect x="50" y="24" width="120" height="66" rx="2" className="fill-muted stroke-current" strokeWidth="1.5" />
      <g className="fill-current text-[13px] font-semibold" textAnchor="middle">
        <text x="110" y="17">C</text>
        <text x="184" y="62">B</text>
        <text x="36" y="62">D</text>
      </g>
      <text x="110" y="106" textAnchor="middle" className="fill-primary text-[12px] font-semibold">{ts('diagramMainFacade')}</text>
      <text x="110" y="122" textAnchor="middle" className="fill-muted-foreground text-[10px]">{ts('diagramViewer')}</text>
    </svg>
  )
}
