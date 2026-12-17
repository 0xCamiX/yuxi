// Proposal pages of the client report: the turbines, where they go on the roof,
// the inlet check, the louvers and supply fans it adds, the thermal paint and
// the quote in the organization's currency.

import { spanAndRidge } from '@yuxi/ui/lib/geometry'
import { CONTENT_WIDTH, INK, MARGIN, MUTED, type Cell } from './pdf-kit'
import { wording, type ReportContext } from './pdf-sections'

/** Roof seen from above with every turbine, wall A at the bottom. */
function roofPlan(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t } = ctx.text
  const { doc } = sheet
  const m = d.model
  const { lengthM: L, widthM: W } = m.envelope
  const scale = Math.min((CONTENT_WIDTH - 70) / L, 62 / W)
  const [planW, planH] = [L * scale, W * scale]
  sheet.ensure(planH + 16)
  const [x0, y0] = [MARGIN + 6, sheet.y + 5]
  doc.setDrawColor(105, 116, 123).setLineWidth(0.4).setFillColor(255, 255, 255).rect(x0, y0, planW, planH, 'FD')

  const [span] = spanAndRidge(m)
  const ridge = m.roof.shape === 'mono_pitch' ? span : m.roof.shape === 'flat' ? null : span / 2
  if (ridge !== null) {
    doc.setLineDashPattern([1.2, 1], 0).setDrawColor(154, 165, 171)
    if (m.roof.ridgeAxis === 'length') doc.line(x0, y0 + (W - ridge) * scale, x0 + planW, y0 + (W - ridge) * scale)
    else doc.line(x0 + ridge * scale, y0, x0 + ridge * scale, y0 + planH)
    doc.setLineDashPattern([], 0)
  }
  doc.setFillColor(...sheet.accent)
  for (const group of d.proposal?.groups ?? []) for (const [px, py] of group.positions) doc.circle(x0 + px * scale, y0 + (W - py) * scale, Math.max(0.9, 0.5 * scale), 'F')

  sheet.font(8, INK, true)
  sheet.text('A', x0 + planW / 2, y0 + planH + 4, 'center')
  sheet.text('C', x0 + planW / 2, y0 - 1.5, 'center')
  sheet.text('B', x0 + planW + 2, y0 + planH / 2 + 1)
  sheet.text('D', x0 - 4.5, y0 + planH / 2 + 1)
  sheet.font(8.5, MUTED)
  doc.text(sheet.lines(t('pdfPlanCaption'), CONTENT_WIDTH - planW - 16), x0 + planW + 9, y0 + 4)
  sheet.y = y0 + planH + 9
}

/** Whether the proposal has anything to show the client: turbines, supply fans or paint. */
export function proposalHasMeasures(ctx: ReportContext): boolean {
  const proposal = ctx.d.proposal
  return !!proposal && (ctx.units > 0 || !!proposal.coating || proposal.supplyFans.length > 0)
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
  if (proposal.note.trim()) sheet.paragraph(proposal.note.trim())
}

export function quoteSection(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const proposal = d.proposal
  if (!proposal || !proposalHasMeasures(ctx)) return
  const money = (v: number | null) => (v === null ? t('pdfToBeDefined') : f.money(v, d.currency))

  sheet.heading(t('pdfQuoteTitle'))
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
  rows.push([
    { content: t('pdfQuoteTotal', { currency: d.currency }), colSpan: 3, styles: { fontStyle: 'bold' } },
    { content: money(total), styles: { fontStyle: 'bold', halign: 'right' } },
  ])
  sheet.table([t('pdfColItem'), t('pdfColQuantity'), t('pdfColUnitPrice'), t('pdfColSubtotal')], rows, { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } })
}
