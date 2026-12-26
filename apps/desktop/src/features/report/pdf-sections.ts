// Sections of the client report that describe the building, the climate, the
// results, the calculation basis, the warnings and the versions. The proposal
// and the quote are in ./pdf-proposal.ts.

import { peakAndAverage } from '@yuxi/ui/features/simulation/peak-and-average'
import { compassPoint, formatDate, wallAzimuth } from '@yuxi/ui/lib/format'
import { WALLS } from '@yuxi/ui/lib/geometry'
import type { ReportData, Scenario, SimResult } from '@yuxi/ui/lib/types'
import { INK } from './accent'
import { CONTENT_WIDTH, fitImage, MARGIN, MUTED, PAPER, RULE, SHORT, type ReportKey, type ReportText, type Sheet } from './pdf-kit'

/** What every section needs: the data, the sheet being written and the report's language. */
export interface ReportContext {
  d: ReportData
  sheet: Sheet
  text: ReportText
  /** Scenario the proposal is sized with. */
  design: Scenario | undefined
  /** Turbines in the proposal; 0 without one. */
  units: number
  /** False: the report shows no amount of money anywhere. */
  prices: boolean
}

export const resultOf = (list: SimResult[] | null, id: string | undefined) => list?.find((r) => r.scenarioId === id)
export const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** Helpers that turn core values into words in the report's language. */
export function wording({ text }: ReportContext) {
  const { t, label, f } = text
  return {
    scenarioName: (s: Scenario) => s.name.trim() || label('scenario', s.kind),
    compass: (deg: number) => label('compass', compassPoint(deg)),
    percent: (fraction: number) => t('pdfPercent', { value: f.num(fraction * 100, 0) }),
    count: (one: ReportKey, other: ReportKey, n: number) => t(n === 1 ? one : other, { count: n }),
    size: (widthM: number, heightM: number) => t('pdfSize', { width: f.num(f.toUser.length(widthM), 2), height: f.num(f.toUser.length(heightM), 2) }),
  }
}

export function buildingSection(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, label, say, f } = ctx.text
  const w = wording(ctx)
  const { project: p, model: m, geometry: g } = d
  const ceiling = m.roof.ceiling
  // Each source with the heat the simulation counted for it: its nameplate power, or the one derived from its measured temperature.
  const counted = resultOf(d.simulation.current, ctx.design?.id)?.heatSources ?? []
  const heat = m.heatSources.flatMap((h) => {
    const result = counted.find((x) => x.id === h.id)
    if (result?.fromTemperature && h.surfaceTempC !== null) return [t('pdfHeatSourceMeasured', { description: h.description || h.id, power: f.num(result.powerKw, 1), temp: f.temp(h.surfaceTempC) })]
    return h.powerKw ? [t('pdfHeatSource', { description: h.description || h.id, power: f.num(h.powerKw, 1) })] : []
  })
  const { measuredSurfaceTempC: above, measuredUndersideTempC: below } = m.roof
  const roofMeasured =
    above !== null && below !== null
      ? t('pdfRoofMeasuredBoth', { above: f.temp(above), below: f.temp(below) })
      : above !== null
        ? t('pdfRoofMeasuredAbove', { above: f.temp(above) })
        : below !== null
          ? t('pdfRoofMeasuredBelow', { below: f.temp(below) })
          : null

  sheet.heading(t('pdfBuildingTitle'))
  sheet.pairs([
    [t('pdfUse'), label('use', p.use)],
    [t('pdfPlan'), t('pdfPlanValue', { length: f.length(m.envelope.lengthM), width: f.length(m.envelope.widthM) })],
    [t('pdfHeights'), t('pdfHeightsValue', { eave: f.length(m.envelope.eaveHeightM), max: f.length(g.maxHeightM) })],
    [t('pdfVolume'), ceiling.exists ? t('pdfVolumeCeiling', { volume: f.volume(g.occupiedVolumeM3), height: f.length(ceiling.heightM) }) : f.volume(g.occupiedVolumeM3)],
    [
      t('pdfRoof'),
      t(m.roof.insulated ? 'pdfRoofInsulated' : 'pdfRoofValue', {
        shape: label('roofShape', m.roof.shape),
        material: lowerFirst(label('roofMaterial', m.roof.material)),
        tone: lowerFirst(label('tone', m.roof.tone)),
        pitch: f.num(g.pitchDeg, 0),
        area: f.area(g.roofAreaM2, 0),
      }),
    ],
    [t('pdfOrientation'), t('pdfOrientationValue', { direction: w.compass(m.envelope.wallAAzimuthDeg), degrees: f.num(m.envelope.wallAAzimuthDeg, 0) })],
    [t('pdfPartyWalls'), WALLS.filter((id) => m.walls[id].partyWall).join(', ') || t('pdfNone')],
    [t('pdfLocation'), t('pdfLocationValue', { place: [p.location.city, t('pdfAltitude', { altitude: f.length(p.location.altitudeM, 0) })].filter(Boolean).join(', '), terrain: lowerFirst(label('terrain', p.location.terrain)) })],
    ...(p.location.mapsUrl ? [[t('pdfMapLink'), p.location.mapsUrl] as [string, string]] : []),
    ...(roofMeasured ? [[t('pdfRoofMeasured'), roofMeasured] as [string, string]] : []),
    [t('pdfLoads'), t('pdfLoadsValue', { people: w.count('pdfPeople_one', 'pdfPeople_other', p.parameters.loads.people), sources: heat.join(', ') || t('pdfNoHeatSources') })],
  ])

  if (m.openings.length > 0) {
    const unit = f.symbol.length
    sheet.table(
      [t('pdfColOpening'), t('pdfColWall'), t('pdfColFaces'), t('pdfColSize', { unit }), t('pdfColSill', { unit }), t('pdfColOpens'), t('pdfColData')],
      m.openings.map((o) => [
        [`${o.id} ${label('openingKind', o.kind)}`, o.insectScreen && t('pdfInsectScreen'), o.securityBars && t('pdfSecurityBars')].filter(Boolean).join(', '),
        o.wall,
        w.compass(wallAzimuth(o.wall, m.envelope.wallAAzimuthDeg)),
        w.size(o.widthM, o.heightM),
        f.num(f.toUser.length(o.sillHeightM), 2),
        w.percent(o.openableFraction),
        o.origin === 'advisor' ? t('pdfConfirmed') : t('pdfEstimated', { confidence: w.percent(o.confidence) }),
      ]),
      { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } },
    )
  }

  const origin = d.dataOrigin
  sheet.paragraph(
    t('pdfDataOrigin', {
      photos: w.count('pdfPhotos_one', 'pdfPhotos_other', d.photos.length),
      ai: w.count('pdfOpeningsAi_one', 'pdfOpeningsAi_other', origin.aiOpenings),
      advisor: w.count('pdfOpeningsAdvisor_one', 'pdfOpeningsAdvisor_other', origin.advisorOpenings),
      version: d.modelVersion.version,
    }),
    { size: 8.5, color: MUTED },
  )
  if (d.photos.length > 0) {
    const list = d.photos.map((photo) => (photo.shot ? t('pdfPhotoShot', { label: photo.label, shot: lowerFirst(label('shot', photo.shot)) }) : photo.label)).join(', ')
    sheet.paragraph(t('pdfPhotosUsed', { list }), { size: 8.5, color: MUTED })
  }
  if (origin.resolvedQuestions.length > 0) {
    sheet.paragraph(t('pdfConfirmedAssumptions'), { size: 9, bold: true })
    for (const q of origin.resolvedQuestions) {
      const question = q.message ? say(q.message) : q.text
      sheet.paragraph(`- ${q.answer ? t('pdfQuestionAnswer', { question, answer: q.answer }) : question}`, { size: 8.5 })
    }
  }
}

/** What the thermal camera saw, the hottest point first: each picture with its point and its reading. */
export function thermalSection(ctx: ReportContext, images: Record<string, string>) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const { doc } = sheet
  if (d.thermalPhotos.length === 0) return
  const heat = (tempC: number | null) => tempC ?? -1000
  const photos = [...d.thermalPhotos].sort((a, b) => heat(b.tempC) - heat(a.tempC))
  const columns = photos.length > 4 ? 3 : 2
  const gap = 5
  const width = (CONTENT_WIDTH - gap * (columns - 1)) / columns

  const cards = photos.map((photo) => {
    const data = images[photo.id]
    const size = data ? fitImage(doc, data, { width, height: width }) : null
    sheet.font(9)
    return { photo, data, size, place: sheet.lines(photo.place.trim() || t('pdfThermalUnnamed', { label: photo.label }), width) }
  })
  const rows = Array.from({ length: Math.ceil(cards.length / columns) }, (_, i) => {
    const row = cards.slice(i * columns, (i + 1) * columns)
    const frame = Math.max(...row.map((card) => card.size?.height ?? width * 0.5))
    return { row, frame, height: frame + 7 + Math.max(...row.map((card) => card.place.length)) * 3.8 + 3 }
  })

  sheet.heading(t('pdfThermalTitle'), 24 + rows[0].height)
  sheet.paragraph(wording(ctx).count('pdfThermalIntro_one', 'pdfThermalIntro_other', photos.length), { size: 8.5, color: MUTED })
  for (const { row, frame, height } of rows) {
    sheet.ensure(height)
    row.forEach(({ photo, data, size, place }, i) => {
      const x = MARGIN + i * (width + gap)
      if (data && size) {
        // Upright and wide pictures share rows: each stands on its caption.
        doc.addImage(data, size.format, x, sheet.y + frame - size.height, size.width, size.height, photo.id)
      } else {
        doc.setDrawColor(...RULE).setFillColor(...PAPER).setLineWidth(0.2).rect(x, sheet.y, width, frame, 'FD')
        sheet.font(8, MUTED)
        sheet.text(t('pdfThermalMissing'), x + width / 2, sheet.y + frame / 2 + 1, 'center')
      }
      const measured = photo.tempC !== null
      sheet.font(measured ? 11.5 : 8.5, measured ? SHORT : MUTED, measured)
      sheet.text(measured ? f.temp(photo.tempC) : t('pdfThermalNoReading'), x, sheet.y + frame + 5)
      sheet.font(9, INK)
      doc.text(place, x, sheet.y + frame + 9.4)
    })
    sheet.y += height
  }
  sheet.y += 2
}

export function climateSection(ctx: ReportContext) {
  const { d, sheet, design } = ctx
  const { t, f } = ctx.text
  const w = wording(ctx)
  sheet.heading(t('pdfClimateTitle'))
  sheet.table(
    [t('pdfColScenario'), t('pdfColWind'), t('pdfColWindFrom'), t('pdfColOutdoor'), t('pdfColRadiation')],
    d.project.scenarios.map((s) => [
      s.id === design?.id ? t('pdfDesignMark', { name: w.scenarioName(s) }) : w.scenarioName(s),
      f.wind(s.windKmh),
      w.compass(s.windDirectionDeg),
      f.temp(s.outdoorTempC),
      t('pdfRadiationValue', { value: f.num(s.solarRadiationWm2, 0) }),
    ]),
    { 1: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
  )
  if (peakAndAverage(d.project.scenarios)) sheet.paragraph(t('pdfClimatePeakNote'), { size: 8.5, color: MUTED })
  if (!design) return
  const partly = d.model.openings.filter((o) => (design.openingStates[o.id] ?? 1) < 1)
  if (partly.length > 0) {
    const list = partly.map((o) => t('pdfOpeningState', { id: o.id, state: w.percent(design.openingStates[o.id] ?? 1) })).join(', ')
    sheet.paragraph(t('pdfPartlyOpen', { list }), { size: 8.5, color: MUTED })
  }
}

export function resultsSection(ctx: ReportContext) {
  const { d, sheet, design } = ctx
  const { t, label, say, f } = ctx.text
  const w = wording(ctx)
  const sim = d.simulation
  const target = sim.targetAch
  const flow = (m3h: number | undefined) => (m3h === undefined ? '-' : f.num(f.toUser.flow(m3h), 0))

  sheet.heading(t('pdfResultsTitle'), 46)
  sheet.paragraph(t('pdfTargetLine', { target: f.num(target, 1), use: label('use', d.achRange.use), min: f.num(d.achRange.min, 0), max: f.num(d.achRange.max, 0) }))
  const unit = f.symbol.flow
  sheet.table(
    sim.proposed
      ? [t('pdfColScenario'), t('pdfColAchToday'), t('pdfColAchProposal'), t('pdfColFreshAir', { unit }), t('pdfColIndoorToday'), t('pdfColIndoorProposal'), t('pdfColTarget')]
      : [t('pdfColScenario'), t('pdfColAch'), t('pdfColFreshAir', { unit }), t('pdfColIndoor')],
    d.project.scenarios.map((s) => {
      const a = resultOf(sim.current, s.id)
      const b = resultOf(sim.proposed, s.id)
      return b
        ? [w.scenarioName(s), f.num(a?.ach, 1), f.num(b.ach, 1), flow(b.freshAirM3h), f.temp(a?.indoorTempC), f.temp(b.indoorTempC), b.ach >= target ? t('pdfMeets') : t('pdfMisses')]
        : [w.scenarioName(s), f.num(a?.ach, 1), flow(a?.freshAirM3h), f.temp(a?.indoorTempC)]
    }),
    { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } },
  )
  // The roof as a heat source: what a thermometer reads on top of it and right below, at the highest part.
  sheet.paragraph(t('pdfRoofTableTitle'), { size: 9.5, bold: true })
  sheet.table(
    sim.proposed
      ? [t('pdfColScenario'), t('pdfColRoofAboveToday'), t('pdfColRoofAboveProposal'), t('pdfColRoofBelowToday'), t('pdfColRoofBelowProposal')]
      : [t('pdfColScenario'), t('pdfColRoofAbove'), t('pdfColRoofBelow'), t('pdfColRoofHeat')],
    d.project.scenarios.map((s) => {
      const a = resultOf(sim.current, s.id)
      const b = resultOf(sim.proposed, s.id)
      return b
        ? [w.scenarioName(s), f.temp(a?.roof.outerSurfaceTempC), f.temp(b.roof.outerSurfaceTempC), f.temp(a?.roof.innerSurfaceTempC), f.temp(b.roof.innerSurfaceTempC)]
        : [w.scenarioName(s), f.temp(a?.roof.outerSurfaceTempC), f.temp(a?.roof.innerSurfaceTempC), f.num(a?.roof.heatFluxWm2, 0)]
    }),
    { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
  )
  const notes = new Set((sim.proposed ?? sim.current).flatMap((r) => (r.scenarioId === design?.id ? r.notices.map(say) : [])))
  for (const note of notes) sheet.paragraph(t('pdfEngineNote', { note }), { size: 8.5, color: MUTED })
}

/** Coefficients behind the design-scenario result, for whoever audits the study. */
export function basisSection(ctx: ReportContext) {
  const { d, sheet, design } = ctx
  const { t, f } = ctx.text
  const result = resultOf(d.simulation.proposed, design?.id) ?? resultOf(d.simulation.current, design?.id)
  if (!result || !design) return
  const a = result.assumptions
  sheet.heading(t('pdfBasisTitle'), 44)
  sheet.pairs([
    [t('pdfBasisRoofWind'), t('pdfBasisRoofWindValue', { roof: f.windMs(a.roofWindMs, 2), reference: f.wind(design.windKmh) })],
    [t('pdfBasisPressure'), t('pdfPa', { value: f.num(a.dynamicPressurePa, 2) })],
    [t('pdfBasisWallCp'), Object.entries(a.wallCp).map(([wall, cp]) => `${wall}: ${f.num(cp, 2)}`).join('  ')],
    [t('pdfBasisDensity'), t('pdfDensityValue', { outdoor: f.num(a.outdoorDensity, 3), indoor: f.num(a.indoorDensity, 3) })],
    [t('pdfBasisCd'), f.num(a.openingCd, 2)],
    [t('pdfBasisRoofU'), t('pdfUValue', { value: f.num(a.roofUValue, 2) })],
    [t('pdfBasisRoofAbsorbs'), t('pdfPercent', { value: f.num(result.roof.absorptance * 100, 0) })],
    [t('pdfBasisSolAir'), f.temp(a.solAirTempC)],
    [t('pdfBasisFloor'), f.temp(a.floorMassTempC)],
    [t('pdfBasisSolarGain'), t('pdfKw', { value: f.num(result.solarGainKw, 1) })],
    [t('pdfBasisInternalGain'), t('pdfKw', { value: f.num(result.internalGainKw, 1) })],
    [t('pdfBasisVolume'), f.volume(result.volumeM3)],
  ])
  sheet.paragraph(t('pdfBasisMethod'), { size: 8.5, color: MUTED })
}

export function warningsSection(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, say } = ctx.text
  sheet.heading(t('pdfWarningsTitle'), 26)
  for (const warning of d.warnings) sheet.paragraph(`- ${say(warning)}`, { size: 8.8 })
}

export function versionsSection(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  sheet.heading(t('pdfVersionsTitle'))
  sheet.pairs([
    [t('pdfVersionApp'), t('pdfVersionAppValue', { version: d.versions.app })],
    [t('pdfVersionEngine'), d.versions.engine],
    [t('pdfVersionModel'), t('pdfVersionModelValue', { version: d.modelVersion.version, versions: d.dataOrigin.modelVersions, date: formatDate(d.modelVersion.createdAt, f.locale) })],
    ...(d.proposal?.groups ?? [])
      .filter((g) => g.curveVersion)
      .map((g): [string, string] => [t('pdfVersionCurve', { name: g.name ?? g.modelId }), t('pdfVersionCurveValue', { version: g.curveVersion, factor: f.num(g.correctionFactor, 2) })]),
    [t('pdfVersionIssued'), t('pdfVersionIssuedValue', { date: formatDate(d.generatedAt, f.locale, true), author: d.author })],
  ])
}
