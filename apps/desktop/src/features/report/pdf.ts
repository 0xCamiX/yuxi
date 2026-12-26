// Client report as a PDF. The core gathers the content (`report_data`); this
// module only lays it out. It is generated directly, not through the print
// dialog, so it comes out the same on Windows and macOS.
//
// The report is white-labelled from `ReportData.branding` (logo, identity,
// accent colour, footer) and written in the language of the `ReportText` it
// receives, which may differ from the language of the UI.

import { peakAndAverage } from '@yuxi/ui/features/simulation/peak-and-average'
import { formatDate } from '@yuxi/ui/lib/format'
import { installedFanUnits } from '@yuxi/ui/lib/installed-fans'
import type { ReportData } from '@yuxi/ui/lib/types'
import { airSection, footprintSection } from './pdf-air'
import { INK, type Rgb } from './accent'
import { CONTENT_WIDTH, fitImage, GOOD, MARGIN, MUTED, PAGE_WIDTH, PAPER, RULE, Sheet, SHORT, type ReportText } from './pdf-kit'
import { phasesSection, proposalHasMeasures, proposalSection, quoteSection } from './pdf-proposal'
import { basisSection, buildingSection, climateSection, resultOf, resultsSection, thermalSection, versionsSection, warningsSection, wording, type ReportContext } from './pdf-sections'

export type { ReportText } from './pdf-kit'

/** Pictures of the report, as JPEG or PNG data URLs. */
export interface ReportImages {
  /** 3D captures of the design scenario. */
  before?: string
  after?: string
  /** Pictures of the thermal camera, by photo id. */
  thermal?: Record<string, string>
}

const isImage = (value: string | undefined): value is string => !!value && value.startsWith('data:image/')

/** Company identity above a band in the accent colour with the title of the study. */
function cover({ d, sheet, text }: ReportContext) {
  const { t, f } = text
  const { doc } = sheet
  const b = d.branding
  const p = d.project
  const contact = [b.taxId && t('pdfTaxId', { id: b.taxId }), b.phone, b.email, b.city, b.website].filter((line): line is string => !!line)
  const logo = b.logo ? fitImage(doc, b.logo, { width: 44, height: 18 }) : null
  const hasIdentity = !!logo || !!b.companyName || !!b.tagline || contact.length > 0
  const top = 10

  if (hasIdentity) {
    let x = MARGIN
    if (b.logo && logo) {
      doc.addImage(b.logo, logo.format, x, top + (18 - logo.height) / 2, logo.width, logo.height, 'logo', 'FAST')
      x += logo.width + 5
    }
    const room = PAGE_WIDTH - MARGIN - x - (contact.length > 0 ? 62 : 0)
    if (b.companyName) {
      sheet.font(14, INK, true)
      sheet.text(sheet.lines(b.companyName, room)[0] ?? '', x, top + (b.tagline ? 8 : 10.5))
    }
    if (b.tagline) {
      sheet.font(9, MUTED)
      sheet.text(sheet.lines(b.tagline, room)[0] ?? '', x, top + (b.companyName ? 13.5 : 10.5))
    }
    sheet.font(8, MUTED)
    contact.forEach((line, i) => sheet.text(line, PAGE_WIDTH - MARGIN, top + 3 + i * 3.6, 'right'))
  }

  const bandTop = hasIdentity ? 33 : 0
  const pad = hasIdentity ? 0 : 5
  doc.setFillColor(...sheet.accent).rect(0, bandTop, PAGE_WIDTH, 34 + pad, 'F')
  sheet.font(19, sheet.onAccent, true)
  sheet.text(t('pdfTitle'), MARGIN, bandTop + pad + 12.5)
  sheet.font(11.5, sheet.onAccent)
  sheet.text(sheet.lines(p.name, CONTENT_WIDTH)[0] ?? '', MARGIN, bandTop + pad + 20.5)
  sheet.font(9, sheet.onAccent)
  const meta = [p.client.name, [p.location.address, p.location.city].filter(Boolean).join(', '), formatDate(d.generatedAt, f.locale)].filter(Boolean).join('   |   ')
  sheet.text(sheet.lines(meta, CONTENT_WIDTH)[0] ?? '', MARGIN, bandTop + pad + 27.5)
  sheet.y = bandTop + pad + 34 + 8
}

/** The peak of the day beside the average of the day and the night, when the study includes it: neither is taken for the other. */
function peakTable(ctx: ReportContext) {
  const { d, sheet } = ctx
  const { t, f } = ctx.text
  const both = peakAndAverage(d.project.scenarios)
  if (!both) return
  const proposal = d.simulation.proposed
  const row = (label: string, id: string) => {
    const today = resultOf(d.simulation.current, id)
    const cells = [label, f.temp(today?.outdoorTempC), f.temp(today?.indoorTempC)]
    return proposal ? [...cells, f.temp(resultOf(proposal, id)?.indoorTempC)] : cells
  }
  const head = [t('pdfPeakTitle'), t('pdfColOutdoor'), t('pdfColIndoorToday')]
  sheet.table(proposal ? [...head, t('pdfColIndoorProposal')] : head, [row(t('pdfPeak'), both.peak.id), row(t('pdfAverage'), both.average.id)], { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } })
  sheet.paragraph(t('pdfPeakNote'), { size: 8.5, color: MUTED })
}

/** The headline: air changes today and with the proposal in the design scenario, and the 3D captures. */
function summary(ctx: ReportContext, images: ReportImages) {
  const { d, sheet, design } = ctx
  const { t, f } = ctx.text
  const { doc } = sheet
  const w = wording(ctx)
  const target = d.simulation.targetAch
  const today = resultOf(d.simulation.current, design?.id)
  const proposed = resultOf(d.simulation.proposed, design?.id)

  if (design && today) {
    sheet.paragraph(t('pdfDesignResult', { scenario: w.scenarioName(design), wind: f.wind(design.windKmh), temp: f.temp(design.outdoorTempC) }), { color: MUTED })
    const verdict: Rgb = proposed ? (proposed.ach >= target ? GOOD : SHORT) : INK
    const boxes: [label: string, value: string, foot: string, color: Rgb][] = [
      [t('pdfBoxToday'), f.num(today.ach, 1), t('pdfBoxTarget', { target: f.num(target, 1) }), INK],
      [t('pdfBoxProposal'), proposed ? f.num(proposed.ach, 1) : t('pdfBoxNoProposal'), proposed ? (proposed.ach >= target ? t('pdfMeetsTarget') : t('pdfMissesTarget')) : '', verdict],
      [
        t('pdfBoxIndoor'),
        proposed ? t('pdfRange', { from: f.num(f.toUser.temp(today.indoorTempC), 1), to: f.temp(proposed.indoorTempC) }) : f.temp(today.indoorTempC),
        t('pdfBoxOutdoor', { temp: f.temp(today.outdoorTempC) }),
        INK,
      ],
    ]
    const width = (CONTENT_WIDTH - 8) / 3
    boxes.forEach(([label, value, foot, color], i) => {
      const x = MARGIN + i * (width + 4)
      doc.setDrawColor(...RULE).setFillColor(...PAPER).roundedRect(x, sheet.y, width, 22, 1.5, 1.5, 'FD')
      sheet.font(7.5, MUTED)
      sheet.text(label.toUpperCase(), x + 3, sheet.y + 5.5)
      sheet.font(15, color, true)
      sheet.text(value, x + 3, sheet.y + 13.5)
      sheet.font(8, MUTED)
      sheet.text(foot, x + 3, sheet.y + 19)
    })
    sheet.y += 28
    // The roof as a heat source: its two readings, today and with the proposal.
    const [above, below] = [f.temp(today.roof.outerSurfaceTempC), f.temp(today.roof.innerSurfaceTempC)]
    sheet.paragraph(
      proposed ? t('pdfRoofLineProposal', { above, below, aboveAfter: f.temp(proposed.roof.outerSurfaceTempC), belowAfter: f.temp(proposed.roof.innerSurfaceTempC) }) : t('pdfRoofLine', { above, below }),
      { size: 9, color: MUTED },
    )
    peakTable(ctx)
  }

  const coating = d.proposal?.coating
  if (d.proposal && proposalHasMeasures(ctx)) {
    const parts = d.proposal.groups.filter((g) => g.quantity > 0).map((g) => t('pdfUnits', { count: g.quantity, name: g.name ?? g.modelId }))
    const fans = d.proposal.supplyFans
    if (fans.length > 0) parts.push(t('pdfSupplyItem', { count: fans.length, flow: f.flow(fans.reduce((sum, fan) => sum + fan.flowM3h, 0)) }))
    if (coating) parts.push(t('pdfCoatingItem', { name: coating.name ?? coating.coatingId, area: f.area(coating.areaM2, 0) }))
    const onSite = installedFanUnits(d.model, d.proposal.installedFans)
    if (onSite.reversed > 0) parts.push(t('pdfInstalledReversedItem', { count: onSite.reversed }))
    if (onSite.suspended > 0) parts.push(t('pdfInstalledSuspendedItem', { count: onSite.suspended }))
    const list = parts.join(' + ')
    const louvers = d.proposal.inletLouvers.reduce((sum, louver) => sum + louver.widthM * louver.heightM, 0)
    const title = d.proposal.title.trim()
    // A client must not take a draft for the final choice.
    sheet.paragraph(t(d.proposal.status === 'final' ? 'pdfProposalFinal' : 'pdfProposalDraft', { id: d.proposal.id }), { size: 8.5, color: MUTED })
    if (title) sheet.paragraph(title, { size: 10.5, bold: true })
    sheet.paragraph(louvers > 0 ? t('pdfProposalWithLouvers', { list, area: f.area(louvers) }) : t('pdfProposalLine', { list }), { size: 10.5, bold: !title })
  }

  const shots = [isImage(images.before) && ([t('pdfToday'), images.before] as const), d.proposal && isImage(images.after) && ([t('pdfWithTurbines'), images.after] as const)].filter((shot): shot is readonly [string, string] => !!shot)
  if (shots.length > 0) {
    const width = shots.length === 2 ? (CONTENT_WIDTH - 5) / 2 : CONTENT_WIDTH
    const height = width * 0.62
    sheet.ensure(height + 14)
    shots.forEach(([label, data], i) => {
      const x = MARGIN + i * (width + 5)
      try {
        doc.addImage(data, data.startsWith('data:image/png') ? 'PNG' : 'JPEG', x, sheet.y, width, height)
      } catch {
        // A capture the PDF library cannot read leaves its frame empty instead of failing the report.
      }
      doc.setDrawColor(...RULE).setLineWidth(0.2).rect(x, sheet.y, width, height)
      sheet.font(9, INK, true)
      sheet.text(label, x, sheet.y + height + 4.5)
    })
    sheet.y += height + 8
    sheet.paragraph(t('pdfImagesCaption'), { size: 8, color: MUTED })
  }
}

/** Lays out the report and returns the PDF as base64. */
export function generatePdf(d: ReportData, images: ReportImages, text: ReportText, prices = true): string {
  const sheet = new Sheet(d.branding.accentColor)
  const scenarios = d.project.scenarios
  const ctx: ReportContext = {
    d,
    sheet,
    text,
    design: scenarios.find((s) => s.id === d.designScenarioId) ?? scenarios[0],
    units: d.proposal?.groups.reduce((sum, g) => sum + g.quantity, 0) ?? 0,
    prices,
  }

  cover(ctx)
  summary(ctx, images)
  buildingSection(ctx)
  thermalSection(ctx, images.thermal ?? {})
  climateSection(ctx)
  airSection(ctx)
  resultsSection(ctx)
  footprintSection(ctx)
  proposalSection(ctx)
  phasesSection(ctx)
  quoteSection(ctx)
  basisSection(ctx)
  warningsSection(ctx)
  versionsSection(ctx)

  const { t } = text
  sheet.finish({
    company: d.branding.companyName,
    project: d.project.name,
    logo: d.branding.logo,
    footer: d.branding.reportFooter,
    credits: t('pdfCredits', { app: d.versions.app, engine: d.versions.engine, author: d.author }),
    page: (page, pages) => t('pdfPage', { page, pages }),
  })
  return sheet.base64()
}
