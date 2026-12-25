// Proposal pages of the client report: the turbines, where they go on the roof,
// the inlet check, the louvers and supply fans it adds, what it does with the
// fans already on site, the thermal paint and the quote in the organization's currency.

import { rowAxis, spacingOf } from '@yuxi/ui/lib/align'
import { existingRoofSpots, isOnRoof, roofPlanLines } from '@yuxi/ui/lib/geometry'
import { changedFans, fanPlace } from '@yuxi/ui/lib/installed-fans'
import type { ExistingVentilation, LaborQuote, ReportPhase, StageItem } from '@yuxi/ui/lib/types'
import { INK } from './accent'
import { CONTENT_WIDTH, MARGIN, MUTED, type Cell } from './pdf-kit'
import { resultOf, wording, type ReportContext } from './pdf-sections'

/** Turbines drawn on the plan: filled, or as rings (the ones a later phase adds). */
interface PlanDots {
  positions: [number, number][]
  hollow?: boolean
}

/** How far apart the turbines are: in the row, between rows and the closest pair. */
function spacingNote(ctx: ReportContext, positions: [number, number][]): string | null {
  const { t, f } = ctx.text
  const spacing = spacingOf(positions, rowAxis(ctx.d.model))
  if (spacing.closest === null) return null
  const range = ([a, b]: [number, number]) => (Math.abs(b - a) < 0.05 ? f.length(a, 1) : `${f.length(a, 1)} – ${f.length(b, 1)}`)
  return [
    spacing.inRow && t('pdfSpacingInRow', { value: range(spacing.inRow) }),
    spacing.betweenRows && t('pdfSpacingBetweenRows', { value: range(spacing.betweenRows) }),
    t('pdfSpacingClosest', { value: f.length(spacing.closest, 2) }),
  ]
    .filter(Boolean)
    .join('. ') + '.'
}

/** Roof seen from above with every turbine, wall A at the bottom. */
function roofPlan(ctx: ReportContext, dots: PlanDots[] = [{ positions: (ctx.d.proposal?.groups ?? []).flatMap((g) => g.positions) }], caption = ctx.text.t('pdfPlanCaption')) {
  const { d, sheet } = ctx
  const { doc } = sheet
  const m = d.model
  const { lengthM: L, widthM: W } = m.envelope
  const scale = Math.min((CONTENT_WIDTH - 70) / L, 62 / W)
  const [planW, planH] = [L * scale, W * scale]
  sheet.ensure(planH + 16)
  const [x0, y0] = [MARGIN + 6, sheet.y + 5]
  doc.setDrawColor(105, 116, 123).setLineWidth(0.4).setFillColor(255, 255, 255).rect(x0, y0, planW, planH, 'FD')

  // The ridge, and the hips of a roof in three or four slopes.
  doc.setLineDashPattern([1.2, 1], 0).setDrawColor(154, 165, 171)
  for (const [[x1, y1], [x2, y2]] of roofPlanLines(m)) doc.line(x0 + x1 * scale, y0 + (W - y1) * scale, x0 + x2 * scale, y0 + (W - y2) * scale)
  doc.setLineDashPattern([], 0)
  const radius = Math.max(0.9, 0.5 * scale)
  // What was already on the roof, where the advisor placed it.
  const existing = m.existingVentilation.filter((v) => isOnRoof(v) && (v.roofSpots?.length ?? 0) > 0).flatMap((v) => existingRoofSpots(m, v))
  doc.setFillColor(172, 180, 185)
  for (const [px, py] of existing) doc.circle(x0 + px * scale, y0 + (W - py) * scale, radius, 'F')
  doc.setFillColor(...sheet.accent).setDrawColor(...sheet.accent).setLineWidth(0.35)
  for (const set of dots) for (const [px, py] of set.positions) doc.circle(x0 + px * scale, y0 + (W - py) * scale, radius, set.hollow ? 'S' : 'F')

  sheet.font(8, INK, true)
  sheet.text('A', x0 + planW / 2, y0 + planH + 4, 'center')
  sheet.text('C', x0 + planW / 2, y0 - 1.5, 'center')
  sheet.text('B', x0 + planW + 2, y0 + planH / 2 + 1)
  sheet.text('D', x0 - 4.5, y0 + planH / 2 + 1)
  sheet.font(8.5, MUTED)
  const note = spacingNote(ctx, dots.flatMap((group) => group.positions))
  const captionLines = sheet.lines([caption, existing.length > 0 && ctx.text.t('pdfPlanExisting'), note].filter(Boolean).join('\n'), CONTENT_WIDTH - planW - 16)
  doc.text(captionLines, x0 + planW + 9, y0 + 4)
  // The caption may run longer than the plan: the next text starts below both.
  sheet.y = Math.max(y0 + planH + 9, y0 + 4 + captionLines.length * doc.getLineHeight() / doc.internal.scaleFactor + 4)
}

/** Whether the proposal has anything to show the client: turbines, supply fans, paint or fans on site that change. */
export function proposalHasMeasures(ctx: ReportContext): boolean {
  const proposal = ctx.d.proposal
  return !!proposal && (ctx.units > 0 || !!proposal.coating || proposal.supplyFans.length > 0 || (proposal.installedFans ?? []).length > 0)
}

export function proposalSection(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const w = wording(ctx)
  const proposal = d.proposal
  if (!proposal || !proposalHasMeasures(ctx)) return

  sheet.heading(t('pdfProposalTitle'), 42)
  if (ctx.units > 0) {
    sheet.table(
      [t('pdfColTurbine'), t('pdfColQuantity'), t('pdfColThroat'), t('pdfColNeck'), t('pdfColBase')],
      proposal.groups
        .filter((g) => g.quantity > 0)
        .map((g) => [
          g.curveProvisional ? t('pdfProvisionalCurve', { name: g.name ?? g.modelId }) : (g.name ?? g.modelId),
          f.num(g.quantity, 0),
          g.throatCm ? t('pdfCm', { value: f.num(g.throatCm, 0) }) : '-',
          f.length(g.neckHeightM),
          g.base ? [g.base.name, g.base.note].filter(Boolean).join('. ') : t('pdfNoBase'),
        ]),
      { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
    )
    roofPlan(ctx)
  }

  const coating = proposal.coating
  if (coating) {
    sheet.paragraph(t('pdfCoatingTitle'), { size: 9.5, bold: true })
    const test =
      coating.surfaceReductionC === null
        ? '-'
        : coating.testSite
          ? t('pdfFieldTestSite', { reduction: f.tempDelta(coating.surfaceReductionC, 0), site: coating.testSite })
          : t('pdfFieldTest', { reduction: f.tempDelta(coating.surfaceReductionC, 0) })
    sheet.table(
      [t('pdfColCoating'), t('pdfColCoatedArea'), t('pdfColCoverage'), t('pdfColFieldTest')],
      [[coating.name ?? coating.coatingId, f.area(coating.areaM2, 0), w.percent(coating.coverage), test]],
      { 1: { halign: 'right' }, 2: { halign: 'right' } },
    )
    sheet.paragraph(t('pdfCoatingNote'), { size: 8.5, color: MUTED })
  }

  const inlets = proposal.inlets
  if (inlets) {
    const summary = t('pdfInlets', { inlet: f.area(inlets.inletAreaM2, 2), ratio: f.num(inlets.ratio, 1), throat: f.area(inlets.throatAreaM2, 2), pass: w.percent(inlets.passThrough) })
    const verdict = { sufficient: t('pdfInletsSufficient'), louvers_added: t('pdfInletsLouversAdded', { area: f.area(inlets.louverAreaM2) }), restrictive: t('pdfInletsRestrictive') }[inlets.status]
    sheet.paragraph(`${summary} ${verdict}`)
  }
  if (proposal.inletLouvers.length > 0) {
    sheet.table(
      [t('pdfColLouver'), t('pdfColWall'), t('pdfColSize', { unit: f.symbol.length }), t('pdfColArea'), t('pdfColAboveFloor')],
      proposal.inletLouvers.map((louver) => [louver.id, louver.wall, w.size(louver.widthM, louver.heightM), f.area(louver.widthM * louver.heightM), f.length(louver.sillHeightM)]),
      { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
    )
    sheet.paragraph(t('pdfLouversNote'), { size: 8.5, color: MUTED })
  }
  if (proposal.supplyFans.length > 0) {
    sheet.table(
      [t('pdfColSupplyFan'), t('pdfColWall'), t('pdfColCentreHeight'), t('pdfColDiameter'), t('pdfColFlow', { unit: f.symbol.flow })],
      proposal.supplyFans.map((fan) => [fan.modelId && proposal.fanNames?.[fan.modelId] ? `${fan.id} · ${proposal.fanNames[fan.modelId]}` : fan.id, fan.wall, f.length(fan.heightM), t('pdfCm', { value: f.num(fan.diameterCm, 0) }), f.flow(fan.flowM3h)]),
      { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
    )
    sheet.paragraph(t('pdfSupplyNote'), { size: 8.5, color: MUTED })
  }
  installedFans(ctx)
  if (proposal.note.trim()) sheet.paragraph(proposal.note.trim())
}

/** The fans already on site that the proposal turns around or stops: what each does today and what it will do. */
function installedFans(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const changed = changedFans(d.model, d.proposal?.installedFans)
  if (changed.length === 0) return
  const place = (v: ExistingVentilation) => {
    const at = fanPlace(v)
    return at === null ? '-' : at === 'roof' ? t('pdfInstalledRoof') : at.wall
  }
  sheet.ensure(34)
  sheet.paragraph(t('pdfInstalledTitle'), { size: 9.5, bold: true })
  sheet.table(
    [t('pdfColInstalled'), t('pdfColQuantity'), t('pdfColWall'), t('pdfColFlow', { unit: f.symbol.flow }), t('pdfColToday'), t('pdfColWithProposal')],
    changed.map(([v, use]) => [
      v.description ? `${v.id} · ${v.description}` : v.id,
      f.num(v.quantity, 0),
      place(v),
      v.flowM3h ? f.num(f.toUser.flow(v.flowM3h * v.quantity), 0) : '-',
      t(v.kind === 'exhaust_fan' ? 'pdfInstalledTakesOut' : 'pdfInstalledBlowsIn'),
      { content: t(use === 'suspended' ? 'pdfInstalledSuspended' : 'pdfInstalledBlowsIn'), styles: { fontStyle: 'bold' } },
    ]),
    { 1: { halign: 'right' }, 3: { halign: 'right' } },
  )
  sheet.paragraph([changed.some(([, use]) => use === 'blows_in') && t('pdfInstalledReverseNote'), ctx.prices && t('pdfInstalledNotQuoted')].filter(Boolean).join(' '), { size: 8.5, color: MUTED })
}

/** What a stage installs, in words: "23 turbines + 2 supply fans + 1 louver + 2,133 m2 of paint". */
function stageContents(ctx: ReportContext, stage: ReportPhase): string {
  const { t, f } = ctx.text
  const w = wording(ctx)
  const { reversed, suspended } = stage.installedFans ?? { reversed: 0, suspended: 0 }
  const parts = [
    stage.turbines > 0 && w.count('pdfPhaseTurbines_one', 'pdfPhaseTurbines_other', stage.turbines),
    stage.supplyFans > 0 && w.count('pdfPhaseFans_one', 'pdfPhaseFans_other', stage.supplyFans),
    stage.louvers > 0 && w.count('pdfPhaseLouvers_one', 'pdfPhaseLouvers_other', stage.louvers),
    stage.coatingAreaM2 > 0 && t('pdfPhasePaint', { area: f.area(stage.coatingAreaM2, 0) }),
    reversed > 0 && w.count('pdfPhaseReversed_one', 'pdfPhaseReversed_other', reversed),
    suspended > 0 && w.count('pdfPhaseSuspended_one', 'pdfPhaseSuspended_other', suspended),
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' + ') : t('pdfPhaseNothing')
}

/** Phase 1, phase 2 and the complete proposal: what each installs, what it costs and how the building ends up. */
export function phasesSection(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const phases = d.phases
  if (!phases) return
  const money = (v: number | null) => (v === null ? t('pdfToBeDefined') : f.money(v, d.currency))
  const ach = (v: number) => t('pdfPhaseAch', { ach: f.num(v, 1) })

  sheet.heading(t('pdfPhasesTitle'), 60)
  sheet.paragraph(t('pdfPhasesIntro', { share: f.num(phases.share * 100, 0), focus: t(phases.focus === 'heat_sources' ? 'pdfPhasesFocusHeat' : phases.focus === 'half' ? 'pdfPhasesFocusHalf' : 'pdfPhasesFocusSpread') }))
  const today = resultOf(d.simulation.current, ctx.design?.id)
  // Phase 2 leaves the building as the complete proposal does: its row shows the building with both phases in.
  const row = (name: string, stage: ReportPhase | null, cost: string | null, after: ReportPhase | null = stage): Cell[] => {
    const design = after?.design
    const results: Cell[] = design
      ? [ach(design.ach), f.temp(design.indoorTempC), after.roofSurfaceTempC === null ? '-' : f.temp(after.roofSurfaceTempC)]
      : [{ content: t('pdfPhaseLikeComplete'), colSpan: 3, styles: { textColor: MUTED, fontStyle: 'italic' } }]
    const head: Cell[] = [{ content: name, styles: { fontStyle: 'bold' } }, stage ? stageContents(ctx, stage) : t('pdfPhaseNothing')]
    return [...head, ...(ctx.prices ? [cost ?? '-'] : []), ...results]
  }
  const body: Cell[][] = [
    [
      { content: t('pdfPhaseToday'), styles: { fontStyle: 'bold' } },
      t('pdfPhaseNothing'),
      ...(ctx.prices ? ['-'] : []),
      today ? ach(today.ach) : '-',
      today ? f.temp(today.indoorTempC) : '-',
      today ? f.temp(today.roof.outerSurfaceTempC) : '-',
    ],
    row(t('pdfPhaseFirst'), phases.first, money(phases.first.cost)),
    row(t('pdfPhaseSecond'), phases.second, money(phases.second.cost), phases.complete),
    row(t('pdfPhaseComplete'), phases.complete, money(phases.complete.cost)),
  ]
  const heads = [t('pdfColStage'), t('pdfColIncludes'), ...(ctx.prices ? [t('pdfColCost')] : []), t('pdfColAirChanges'), t('pdfColIndoor'), t('pdfColRoofTop')]
  sheet.table(heads, body, Object.fromEntries(heads.map((_, i) => [i, { halign: i < 2 ? 'left' : 'right' }])))
  sheet.paragraph(t(!ctx.prices ? 'pdfPhasesNoteNoPrices' : quotesLabor(phases.complete.labor) ? 'pdfPhasesNoteLabor' : 'pdfPhasesNote'), { size: 8.5, color: MUTED })
  if (phases.strayUnits > 0) sheet.paragraph(wording(ctx).count('pdfPhasesStray_one', 'pdfPhasesStray_other', phases.strayUnits), { size: 8.5, color: MUTED })
  phaseScenarios(ctx)
  stageDetails(ctx)
  phaseItems(ctx, t('pdfPhaseItemsFirst'), phases.first)
  phaseItems(ctx, t('pdfPhaseItemsSecond'), phases.second)
}

/**
 * Each stage on its own: phase 1, what phase 2 adds and the finished project,
 * with its plan and how much cooler the building gets than today in the
 * design scenario.
 */
function stageDetails(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const phases = d.phases
  if (!phases) return
  const today = resultOf(d.simulation.current, ctx.design?.id)
  const outcome = (stage: ReportPhase) => {
    const design = stage.design
    if (!design) return null
    const lines = [t('pdfStageAch', { after: f.num(design.ach, 1), today: today ? f.num(today.ach, 1) : '-' })]
    if (today) {
      const drop = today.indoorTempC - design.indoorTempC
      lines.push(t(drop > 0.05 ? 'pdfStageDrop' : 'pdfStageNoDrop', { after: f.temp(design.indoorTempC), today: f.temp(today.indoorTempC), drop: f.num(Math.abs(drop), 1) }))
      if (stage.roofSurfaceTempC !== null) {
        const roofDrop = today.roof.outerSurfaceTempC - stage.roofSurfaceTempC
        if (roofDrop > 0.05) lines.push(t('pdfStageRoofDrop', { after: f.temp(stage.roofSurfaceTempC), drop: f.num(roofDrop, 1) }))
      }
    }
    return lines.join(' ')
  }
  const stage = (title: string, contents: string, dots: PlanDots[], caption: string, result: string | null) => {
    sheet.ensure(70)
    sheet.paragraph(title, { size: 10.5, bold: true })
    sheet.paragraph(contents)
    if (dots.some((g) => g.positions.length > 0)) roofPlan(ctx, dots, caption)
    if (result) sheet.paragraph(result, { bold: true })
  }
  stage(t('pdfStageFirstTitle'), t('pdfStageInstalls', { what: stageContents(ctx, phases.first) }), [{ positions: phases.first.positions }], t('pdfStageFirstCaption'), outcome(phases.first))
  stage(
    t('pdfStageSecondTitle'),
    t('pdfStageAdds', { what: stageContents(ctx, phases.second) }),
    [{ positions: phases.first.positions }, { positions: phases.second.positions, hollow: true }],
    t('pdfPhasesPlanCaption'),
    outcome(phases.complete) && t('pdfStageWithBoth', { result: outcome(phases.complete) }),
  )
  stage(t('pdfStageCompleteTitle'), t('pdfStageInstalls', { what: stageContents(ctx, phases.complete) }), [{ positions: phases.complete.positions }], t('pdfStageCompleteCaption'), outcome(phases.complete))
}

/** Every scenario today, with phase 1 and with both phases: air changes, inside and the roof. */
function phaseScenarios(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const phases = d.phases
  const first = phases?.first.scenarios ?? []
  const complete = phases?.complete.scenarios ?? []
  if (!phases || first.length === 0 || complete.length === 0) return
  const w = wording(ctx)
  const scenarios = d.project.scenarios
  const today = (id: string) => d.simulation.current.find((r) => r.scenarioId === id)
  const of = (list: typeof first, id: string) => list.find((r) => r.scenarioId === id)
  const name = (id: string) => {
    const s = scenarios.find((x) => x.id === id)
    return s ? (s.id === ctx.design?.id ? t('pdfDesignMark', { name: w.scenarioName(s) }) : w.scenarioName(s)) : id
  }
  const right = { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } } as const
  sheet.ensure(40)
  sheet.paragraph(t('pdfPhaseScenariosTitle'), { size: 9.5, bold: true })
  sheet.table(
    [t('pdfColScenario'), t('pdfColAchToday'), t('pdfColAchFirst'), t('pdfColAchComplete'), t('pdfColIndoorToday'), t('pdfColIndoorFirst'), t('pdfColIndoorComplete')],
    complete.map((c) => {
      const a = today(c.scenarioId)
      const b = of(first, c.scenarioId)
      return [name(c.scenarioId), f.num(a?.ach, 1), f.num(b?.ach, 1), f.num(c.ach, 1), f.temp(a?.indoorTempC), f.temp(b?.indoorTempC), f.temp(c.indoorTempC)]
    }),
    right,
  )
  sheet.paragraph(t('pdfPhaseRoofTitle'), { size: 9.5, bold: true })
  sheet.table(
    [t('pdfColScenario'), t('pdfColRoofAboveToday'), t('pdfColRoofAboveFirst'), t('pdfColRoofAboveComplete'), t('pdfColRoofBelowToday'), t('pdfColRoofBelowFirst'), t('pdfColRoofBelowComplete')],
    complete.map((c) => {
      const a = today(c.scenarioId)
      const b = of(first, c.scenarioId)
      return [name(c.scenarioId), f.temp(a?.roof.outerSurfaceTempC), f.temp(b?.roofAboveC), f.temp(c.roofAboveC), f.temp(a?.roof.innerSurfaceTempC), f.temp(b?.roofBelowC), f.temp(c.roofBelowC)]
    }),
    right,
  )
  sheet.paragraph(t('pdfPhaseScenariosNote'), { size: 8.5, color: MUTED })
}

function itemName(ctx: ReportContext, item: StageItem): string {
  const { t } = ctx.text
  switch (item.kind) {
    case 'turbine':
      return item.name
    case 'base':
      return item.name || t('pdfBase')
    case 'supply_fan':
      return item.name || t('pdfPhaseItemFan')
    case 'louver':
      return t('pdfPhaseItemLouver')
    case 'coating':
      return t('pdfQuoteCoating', { name: item.name })
  }
}

/** Whether a quote has labour in it: ticked in the proposal and with some product that brings it. */
const quotesLabor = (labor: LaborQuote | null | undefined): labor is LaborQuote => (labor?.items.length ?? 0) > 0

/**
 * Closes a quote: without labour, its total; with it, the subtotal of the
 * equipment, the labour line by line, its subtotal and the sum of both.
 */
function closeQuote(ctx: ReportContext, rows: Cell[][], equipment: number | null, labor: LaborQuote | null | undefined, totals: { plain: string; labor: string }) {
  const { d } = ctx
  const { t, f } = ctx.text
  const money = (v: number | null) => (v === null ? t('pdfToBeDefined') : f.money(v, d.currency))
  const sumRow = (name: string, value: number | null, bold: boolean): Cell[] => [
    { content: name, colSpan: 3, styles: { fontStyle: bold ? 'bold' : 'normal' } },
    { content: money(value), styles: { fontStyle: bold ? 'bold' : 'normal', halign: 'right' } },
  ]
  if (!quotesLabor(labor)) return void rows.push(sumRow(totals.plain, equipment, true))
  rows.push(sumRow(t('pdfQuoteEquipment'), equipment, true))
  let work: number | null = 0
  for (const item of labor.items) {
    const subtotal = item.unitPrice === null ? null : item.unitPrice * item.quantity
    work = work === null || subtotal === null ? null : work + subtotal
    rows.push([t('pdfLaborOf', { name: itemName(ctx, item) }), item.kind === 'coating' ? f.area(item.quantity, 0) : f.num(item.quantity, 0), money(item.unitPrice), money(subtotal)])
  }
  rows.push(sumRow(t('pdfQuoteLabor'), work, true))
  rows.push(sumRow(totals.labor, equipment === null || work === null ? null : equipment + work, true))
}

/** Names what a quote with labour leaves out, so that the client does not take it for included. */
function laborNote(ctx: ReportContext, labor: LaborQuote | null | undefined) {
  if (!quotesLabor(labor) || labor.missing.length === 0) return
  const names = [...new Set(labor.missing.map((item) => (item.kind === 'coating' ? item.name : itemName(ctx, item))))]
  ctx.sheet.paragraph(ctx.text.t('pdfLaborMissing', { list: names.join(', ') }), { size: 8.5, color: MUTED })
}

/** Room (mm) for a quote with its title, so that its total does not end up alone on the next page. */
const quoteHeight = (rows: Cell[][]) => Math.min(rows.length * 6.7 + 26, 200)

/** What one phase installs, line by line, and its total at catalog prices. */
function phaseItems(ctx: ReportContext, title: string, stage: ReportPhase) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const items = stage.items ?? []
  if (items.length === 0) return
  const named = (item: StageItem) => itemName(ctx, item)
  // Without prices, only what is installed and how much.
  if (!ctx.prices) {
    const quantities: Cell[][] = items.map((item) => [named(item), item.kind === 'coating' ? f.area(item.quantity, 0) : f.num(item.quantity, 0)])
    sheet.ensure(30)
    sheet.paragraph(title, { size: 9.5, bold: true })
    sheet.table([t('pdfColItem'), t('pdfColQuantity')], quantities, { 1: { halign: 'right' } })
    return
  }
  const money = (v: number | null) => (v === null ? t('pdfToBeDefined') : f.money(v, d.currency))
  let total: number | null = 0
  const rows: Cell[][] = items.map((item) => {
    const quantity = item.kind === 'coating' ? f.area(item.quantity, 0) : f.num(item.quantity, 0)
    // Louvers are built on site: they carry no catalog price and stay out of the total.
    if (item.kind === 'louver') return [named(item), quantity, '-', '-']
    const subtotal = item.unitPrice === null ? null : item.unitPrice * item.quantity
    total = total === null || subtotal === null ? null : total + subtotal
    return [named(item), quantity, money(item.unitPrice), money(subtotal)]
  })
  closeQuote(ctx, rows, total, stage.labor, { plain: t('pdfPhaseItemsTotal', { currency: d.currency }), labor: t('pdfPhaseItemsTotalLabor', { currency: d.currency }) })
  sheet.ensure(quoteHeight(rows))
  sheet.paragraph(title, { size: 9.5, bold: true })
  sheet.table([t('pdfColItem'), t('pdfColQuantity'), t('pdfColUnitPrice'), t('pdfColSubtotal')], rows, { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } })
  laborNote(ctx, stage.labor)
}

export function quoteSection(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const proposal = d.proposal
  if (!proposal || !proposalHasMeasures(ctx) || !ctx.prices) return
  const money = (v: number | null) => (v === null ? t('pdfToBeDefined') : f.money(v, d.currency))

  const rows: Cell[][] = []
  let total: number | null = 0
  for (const group of proposal.groups.filter((g) => g.quantity > 0)) {
    const items: [string, number | null][] = [
      [group.name ?? group.modelId, group.price],
      [group.base?.name ?? t('pdfBase'), group.base?.price ?? null],
    ]
    for (const [name, price] of items) {
      rows.push([name, f.num(group.quantity, 0), money(price), money(price === null ? null : price * group.quantity)])
      total = total === null || price === null ? null : total + price * group.quantity
    }
  }
  if (proposal.coating) {
    const { name, coatingId, areaM2, pricePerM2 } = proposal.coating
    rows.push([t('pdfQuoteCoating', { name: name ?? coatingId }), f.area(areaM2, 0), money(pricePerM2), money(pricePerM2 === null ? null : pricePerM2 * areaM2)])
    total = total === null || pricePerM2 === null ? null : total + pricePerM2 * areaM2
  }
  // One row per kind of supply fan: the same catalog model, or the same flow and quoted price.
  const kinds = new Map<string, { name: string; price: number | null; count: number }>()
  for (const fan of proposal.supplyFans) {
    const modelName = fan.modelId ? proposal.fanNames?.[fan.modelId] : undefined
    const key = modelName ? `model|${fan.modelId}` : `${fan.flowM3h}|${fan.price}`
    kinds.set(key, { name: modelName ?? t('pdfQuoteSupplyFan', { flow: f.flow(fan.flowM3h) }), price: fan.price, count: (kinds.get(key)?.count ?? 0) + 1 })
  }
  for (const { name, price, count } of kinds.values()) {
    rows.push([name, f.num(count, 0), money(price), money(price === null ? null : price * count)])
    total = total === null || price === null ? null : total + price * count
  }
  closeQuote(ctx, rows, total, proposal.labor, { plain: t('pdfQuoteTotal', { currency: d.currency }), labor: t('pdfQuoteTotalLabor', { currency: d.currency }) })
  sheet.heading(t('pdfQuoteTitle'), quoteHeight(rows))
  sheet.table([t('pdfColItem'), t('pdfColQuantity'), t('pdfColUnitPrice'), t('pdfColSubtotal')], rows, { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } })
  laborNote(ctx, proposal.labor)
}
