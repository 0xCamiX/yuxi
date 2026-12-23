// The same questions on paper: blank, to fill by hand, or with what the visit
// already has, to print or keep as a PDF. Only shown when printing.

import type { ReactNode } from 'react'
import { useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import { useUnits } from '@yuxi/ui/lib/units'
import { emptyVisit, SHOTS, WALL_IDS, type Visit } from './visit'

/** Rows left to write on when the list is printed blank. */
const BLANK_ROWS = { openings: 12, heat: 8, thermal: 6, vents: 5, notes: 5 }

export function VisitSheet({ visit, thumbs, blank }: { visit: Visit; thumbs: Record<string, string>; blank: boolean }) {
  const t = useT('visit')
  const te = useT('enums')
  const f = useUnits()
  const locale = t.locale
  const v = blank ? emptyVisit('', '') : visit

  const measure = (n: number | null, unit: string, digits = 2) => (n === null ? '' : `${f.num(n, Number.isInteger(n) ? 0 : digits)} ${unit}`)
  const boxes = (labels: string[]) => <span className="flex flex-wrap gap-x-4">{labels.map((label) => <span key={label} className="whitespace-nowrap">☐ {label}</span>)}</span>
  const pick = (prefix: string, value: string | null, all: readonly string[]) => (value !== null ? te.dyn(`${prefix}.${value}`) : blank ? boxes(all.map((x) => te.dyn(`${prefix}.${x}`))) : '')
  const yesNo = (value: boolean | null) => (blank ? boxes([t('sheetYes'), t('sheetNo')]) : value === null ? '' : t(value ? 'sheetYes' : 'sheetNo'))

  const line = (label: string, value: ReactNode, unit = '', wide = false) => (
    <div className={`flex items-end gap-2 ${wide ? 'col-span-2' : ''}`}>
      <span className="shrink-0 text-[9pt]">{label}</span>
      <span className="flex min-h-[6mm] flex-1 items-end border-b border-black/50 text-[9.5pt] font-medium">{value}</span>
      {blank && unit && <span className="shrink-0 text-[8pt]">{unit}</span>}
    </div>
  )
  const block = (title: string, children: ReactNode, hint?: string) => (
    <section>
      <h2 className="mt-4 mb-1 break-after-avoid border-b-2 border-black text-[11pt] font-semibold">{title}</h2>
      {hint && <p className="mb-1 break-after-avoid text-[8pt]">{hint}</p>}
      {children}
    </section>
  )
  const lines = (children: ReactNode) => <div className="grid break-inside-avoid grid-cols-2 gap-x-6 gap-y-1.5">{children}</div>
  /** `wide` is the column to write words in: it gets the room a blank list would not give it. */
  const table = (heads: string[], rows: ReactNode[][], empty: number, none: string, wide = 1) => {
    const all = blank && empty > 0 ? Array.from({ length: empty }, (_, i) => [String(i + 1), ...heads.slice(1).map(() => '')]) : rows
    if (all.length === 0) return <p className="text-[9.5pt]">{none}</p>
    return (
      <table className="w-full border-collapse text-[8.5pt]">
        <thead><tr>{heads.map((h, i) => <th key={h} style={i === wide ? { width: '30mm' } : i === 0 ? { width: '1%' } : undefined} className="border border-black/60 px-1 py-0.5 text-left align-bottom font-semibold">{h}</th>)}</tr></thead>
        <tbody>{all.map((row, i) => <tr key={i} className="break-inside-avoid">{row.map((cell, j) => <td key={j} className="h-[7mm] border border-black/60 px-1">{cell}</td>)}</tr>)}</tbody>
      </table>
    )
  }

  return (
    <div className="hidden bg-white px-1 text-black print:block" data-testid="visit-sheet">
      <h1 className="text-[15pt] font-semibold">Yuxi · {t('title')}</h1>

      {block(t('secProject'), lines(<>
        {line(t('name'), v.name)}{line(t('date'), v.date ? formatDate(v.date, locale) : '')}
        {line(t('client'), v.client.name)}{line(t('contact'), v.client.contact)}
        {line(t('phone'), v.client.phone)}{line(t('email'), v.client.email)}
        {line(t('visitor'), v.visitor)}
      </>))}

      {block(t('secPlace'), lines(<>
        {line(t('city'), v.city)}{line(t('address'), v.address)}
        {line(t('latitude'), v.lat === null ? '' : String(v.lat))}{line(t('longitude'), v.lon === null ? '' : String(v.lon))}
        {line(t('altitude'), measure(v.altitudeM, 'm', 0), 'm')}{!blank && line(t('mapsUrl'), v.mapsUrl)}
        {line(t('terrain'), pick('terrain', v.terrain, ['open', 'suburban', 'urban']), '', true)}
        {line(t('shelter'), pick('shelter', v.shelter, ['exposed', 'semi_sheltered', 'sheltered']), '', true)}
      </>))}

      {block(t('secUse'), lines(<>
        {line(t('use'), v.use ? te.dyn(`use.${v.use}`) : '')}{line(t('people'), v.people === null ? '' : String(v.people))}
        {line(t('schedule'), v.schedule)}{line(t('maxIndoorTemp'), measure(v.maxIndoorTempC, '°C', 1), '°C')}
        {line(t('indoorTemp'), measure(v.indoorTempC, '°C', 1), '°C')}{line(t('outdoorTemp'), measure(v.outdoorTempC, '°C', 1), '°C')}
      </>))}

      {block(t('secSizes'), lines(<>
        {line(t('length'), measure(v.lengthM, 'm'), 'm')}{line(t('width'), measure(v.widthM, 'm'), 'm')}
        {line(t('eaveHeight'), measure(v.eaveHeightM, 'm'), 'm')}{line(t('ridgeHeight'), measure(v.ridgeHeightM, 'm'), 'm')}
        {line(t('azimuth'), measure(v.azimuthDeg, '°', 0), '°')}{line(`${t('reference')}`, [v.referenceDescription, measure(v.referenceLengthM, 'm')].filter(Boolean).join(': '), 'm')}
      </>), t('sizesHint'))}

      {block(t('secRoof'), lines(<>
        {line(t('roofShape'), pick('roofShape', v.roof.shape, ['gable', 'mono_pitch', 'half_hip', 'hip', 'arched', 'flat']), '', true)}
        {line(t('ridgeAxis'), pick('ridgeAxis', v.roof.ridgeAxis, ['length', 'width']), '', true)}
        {line(t('roofMaterial'), pick('roofMaterial', v.roof.material, ['fiber_cement', 'metal', 'pvc', 'insulated_panel', 'polycarbonate', 'clay_tile', 'concrete_slab']), '', true)}
        {line(t('roofTone'), pick('tone', v.roof.tone, ['light', 'medium', 'dark']))}{line(t('insulated'), yesNo(v.roof.insulated))}
        {line(t('roofTopTemp'), measure(v.roof.topTempC, '°C', 1), '°C')}{line(t('roofUnderTemp'), measure(v.roof.undersideTempC, '°C', 1), '°C')}
        {line(t('ceiling'), yesNo(v.ceiling.exists))}{line(t('ceilingHeight'), measure(v.ceiling.heightM, 'm'), 'm')}
        {(blank || v.ceiling.exists) && line(t('ceilingConnection'), pick('ceilingConnection', blank ? null : v.ceiling.connection, ['none', 'grilles', 'ducts']), '', true)}
        {(blank || v.ceiling.connection === 'grilles') && line(t('grilleArea'), measure(v.ceiling.grilleAreaM2, 'm²'), 'm²')}
      </>))}

      {block(t('secWalls'), table([t('wall'), t('wallMaterial'), t('partyWall')], WALL_IDS.map((id) => [id, v.walls[id].material ? te.dyn(`wallMaterial.${v.walls[id].material}`) : '', yesNo(v.walls[id].partyWall)]), 0, ''),
        blank ? `${t('wallMaterial')}: ${['masonry', 'concrete', 'metal_sheet', 'lightweight'].map((m) => te.dyn(`wallMaterial.${m}`)).join(' · ')}` : undefined)}

      {block(t('secOpenings'), table(
        [t('sheetNumber'), t('kind'), t('wall'), t('quantity'), `${t('openingWidth')} (m)`, `${t('openingHeight')} (m)`, `${t('openingSill')} (m)`, `${t('openingPosition')} (m)`, `${t('openPart')} (%)`, t('insectScreen'), t('securityBars')],
        v.openings.map((o, i) => [String(i + 1), te.dyn(`openingKind.${o.kind}`), o.wall ?? '', String(o.quantity), f.num(o.widthM, 2), f.num(o.heightM, 2), f.num(o.sillHeightM, 2), o.quantity > 1 ? '—' : f.num(o.positionM, 2), o.openPct === null ? '—' : String(o.openPct), t(o.insectScreen ? 'sheetYes' : 'sheetNo'), t(o.securityBars ? 'sheetYes' : 'sheetNo')]),
        BLANK_ROWS.openings, v.none.openings ? t('noOpenings') : '—'), t('openingsHint'))}

      {block(t('secHeat'), table(
        [t('sheetNumber'), t('heatName'), t('quantity'), `${t('heatPower')} (W)`, `${t('heatSurfaceTemp')} (°C)`, `${t('sheetSizes')} (m)`, `${t('heatX')} (m)`, `${t('heatY')} (m)`],
        v.heat.map((h, i) => [String(i + 1), h.description, String(h.quantity), f.num(h.powerW, 0), h.powerW ? '—' : f.num(h.surfaceTempC, 0), [h.lengthM, h.widthM, h.heightM].map((n) => f.num(n, 2)).join(' × '), h.quantity > 1 ? '—' : f.num(h.xM, 2), h.quantity > 1 ? '—' : f.num(h.yM, 2)]),
        BLANK_ROWS.heat, v.none.heat ? t('noHeat') : '—'), t('heatHint'))}

      {(blank || v.thermal.length > 0) && block(t('secThermal'), blank ? table([t('sheetNumber'), t('thermalPlace'), `${t('thermalTemp')} (°C)`], [], BLANK_ROWS.thermal, '', 2) : (
        <div className="grid grid-cols-3 gap-3">
          {v.thermal.map((p, i) => (
            <figure key={p.key} className="break-inside-avoid text-[8.5pt]">
              {thumbs[p.key] && <img src={thumbs[p.key]} alt="" className="h-[42mm] w-full object-contain" />}
              <figcaption>{[`${i + 1}. ${p.place}`, measure(p.tempC, '°C', 1)].filter(Boolean).join(' · ')}</figcaption>
            </figure>
          ))}
        </div>
      ))}

      {block(t('secVents'), table(
        [t('sheetNumber'), t('kind'), t('ventQuantity'), `${t('ventThroat')} / ${t('ventDiameter')} (cm)`, `${t('ventFlow')} (m³/h)`, `${t('ventArea')} (m²)`, t('ventPlace'), t('ventWorks')],
        v.vents.map((x, i) => [String(i + 1), te.dyn(`existingVent.${x.kind}`), String(x.quantity), f.num(x.kind === 'wind_turbine' ? x.throatCm : x.diameterCm, 0), f.num(x.flowM3h, 0), f.num(x.areaM2, 2), x.place === 'roof' || x.kind === 'wind_turbine' || x.kind === 'roof_opening' ? t('ventRoof') : x.place ? te.dyn(`wall.${x.place}`) : '—', t(x.works ? 'sheetYes' : 'sheetNo')]),
        BLANK_ROWS.vents, v.none.vents ? t('noVents') : '—'), blank ? ['wind_turbine', 'exhaust_fan', 'supply_fan', 'roof_opening'].map((k) => te.dyn(`existingVent.${k}`)).join(' · ') : t('ventsHint'))}

      {block(t('secPhotos'), <div className="grid grid-cols-3 gap-x-4 gap-y-1 text-[9pt]">{SHOTS.map((s) => <span key={s.id}>{v.photos[s.id] === 'taken' ? '☑' : v.photos[s.id] === 'skipped' ? '—' : '☐'} {te.dyn(`shot.${s.id}`)}</span>)}</div>)}

      {block(t('secConsent'), lines(<>
        {line(t('consentText'), yesNo(blank ? null : v.consent.granted), '', true)}
        {line(t('consentBy'), v.consent.by)}{line(t('consentMethod'), v.consent.method)}
        {line(t('sheetSignature'), '', '', true)}
      </>), t('consentHint'))}

      {block(t('secNotes'), blank ? <div>{Array.from({ length: BLANK_ROWS.notes }, (_, i) => <div key={i} className="h-[8mm] border-b border-black/50" />)}</div> : <p className="text-[9.5pt] whitespace-pre-wrap">{v.notes || '—'}</p>)}
    </div>
  )
}
