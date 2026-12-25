// What the video says, worked out from the report's data: every sentence and
// figure holds for the project at hand. A closed building, one with openings,
// turbines, fans, louvers or only paint each get their own words.

import { changedFans, installedFanUnits } from '@yuxi/ui/lib/installed-fans'
import { fanWall } from '@yuxi/ui/lib/geometry'
import type { FlowField, Proposal, ReportData, SimResult, StageAir } from '@yuxi/ui/lib/types'
import type { ReportText } from '../pdf-kit'
import { CUE } from './timeline'

export type Tone = 'today' | 'proposal'
export interface Caption {
  span: readonly [number, number]
  tone: Tone
  tag: string
  text: string
}
/** A figure that grows with the video: `at(0)` to `at(1)`. */
export interface Figure {
  unit: string
  /** Worse than it should be. */
  poor: boolean
  at: (k: number) => string
}
export interface ResultRow {
  name: string
  before: string | null
  /** Today's figure is worse than it should be. */
  poor: boolean
  after: (k: number) => string
  tone: 'good' | 'cool' | 'plain'
}
/** Where the camera goes to show what is proposed. */
export type Tour = 'roof_and_wall' | 'roof' | 'wall' | 'around'

export interface Story {
  opening: { title: string; project: string; place: string }
  captions: Caption[]
  figures: Figure[]
  legend: { fresh: string; hot: string } | null
  results: { title: string; rows: ResultRow[]; verdict: string | null }
  note: string
  closing: { question: string; contact: string[] }
  tour: Tour
  /** The building as it is moves enough air to draw it; otherwise the warm air just rises and stays. */
  airToday: boolean
  /** Without machines giving off heat, a roof the sun heats is what warms the room. */
  heatFromRoof: boolean
  /** The turbines turn as with a stronger wind than the one of the figures. */
  spinFrom: SimResult | null
}

export interface StoryInput {
  data: ReportData
  proposal: Proposal
  fields: { before: FlowField | null; after: FlowField | null }
  text: ReportText
}

/** Fewer air changes per hour than this is a closed building: there is no air moving to show. */
const CLOSED_ACH = 0.1
/** A roof this much hotter than the air outside heats what is under it. */
const HOT_ROOF_C = 12
/** Changes smaller than these do not show in the figures. */
const [SAME_ACH, SAME_C] = [0.05, 0.05]
/** A way in or out that carries less than this share of the air is not named. */
const NAMED_SHARE = 0.2

/** Three significant figures: an approximate flow is read at a glance. */
const rounded = (v: number) => (v > 0 ? Number(v.toPrecision(3)) : 0)
const turning = (r: SimResult | undefined) => !!r && r.assumptions.turbineWindMs > 0 && Object.values(r.assumptions.spinFraction).some((s) => s > 0)

const inDesign = (data: ReportData, results: SimResult[] | null) => results?.find((r) => r.scenarioId === data.designScenarioId)
const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Whether the proposal renews more air or cools the building: what the video is there to show. */
export function improves(data: ReportData): boolean {
  const [before, after] = [inDesign(data, data.simulation.current), inDesign(data, data.simulation.proposed)]
  return !!before && !!after && (after.ach > before.ach + SAME_ACH || after.indoorTempC < before.indoorTempC - SAME_C)
}

export function tellStory({ data, proposal, fields, text: { t, f, label } }: StoryInput): Story {
  const { model, project, branding, simulation, designScenarioId } = data
  const [before, after] = [inDesign(data, simulation.current), inDesign(data, simulation.proposed)]
  const scenario = project.scenarios.find((s) => s.id === designScenarioId)
  if (!before || !after || !scenario) throw new Error('the proposal has no results in the design scenario')

  const warehouse = project.use === 'warehouse'
  const count = (key: 'filmTurbines' | 'filmFans' | 'filmLouvers' | 'filmReversed' | 'filmOnlyReversed', n: number) => t(`${key}_${n === 1 ? 'one' : 'other'}`, { count: f.num(n) })
  const list = (items: string[]) => new Intl.ListFormat(f.locale === 'es' ? 'es-CO' : 'en-US', { type: 'conjunction' }).format(items)
  const ach = (v: number) => f.num(v, v < 0.05 ? 0 : 1)

  // ---- The building as it is ----
  const closed = before.ach < CLOSED_ACH
  const airToday = !closed && (fields.before?.sources.length ?? 0) > 0
  const warm = before.indoorTempC > before.outdoorTempC + 0.5
  const target = simulation.targetAch
  const heatFromRoof = warm && !before.heatSources.some((h) => (h.powerKw ?? 0) > 0) && before.roof.outerSurfaceTempC > before.outdoorTempC + HOT_ROOF_C
  const outside =
    closed ? t(warm ? (warehouse ? 'filmClosedWarehouse' : 'filmClosed') : warehouse ? 'filmNoAirWarehouse' : 'filmNoAir')
    : before.ach < target ? t(warehouse ? 'filmShortWarehouse' : 'filmShort')
    : t(warehouse ? 'filmOpenWarehouse' : 'filmOpen')
  const inside = before.ach >= target ? t('filmAirToday') : !warm ? t('filmNoNewAir') : heatFromRoof ? t('filmRoofHeat') : t(closed ? 'filmHeatStays' : 'filmTooLittle')

  // ---- What is proposed ----
  const turbines = proposal.groups.reduce((n, g) => n + g.quantity, 0)
  const reversed = changedFans(model, proposal.installedFans).some(([v, use]) => use === 'blows_in' && fanWall(v)) ? installedFanUnits(model, proposal.installedFans).reversed : 0
  const onRoof = [turbines > 0 && count('filmTurbines', turbines), proposal.roofCoating && t('filmCoating')].filter((x) => x !== false && x !== null)
  // On a party wall nothing can be installed: the scene does not draw it either.
  const [fans, louvers] = [proposal.supplyFans, proposal.inletLouvers].map((items) => items.filter((i) => !model.walls[i.wall].partyWall).length)
  const inWalls = [
    fans > 0 && count('filmFans', fans),
    louvers > 0 && count('filmLouvers', louvers),
    reversed > 0 && count('filmReversed', reversed),
  ].filter((x) => x !== false)
  const tour: Tour = onRoof.length > 0 ? (inWalls.length > 0 ? 'roof_and_wall' : 'roof') : inWalls.length > 0 ? 'wall' : 'around'
  const oneWall = fans + louvers + reversed === 1
  const roof = capitalized(t('filmOnRoof', { list: list(onRoof) }))
  const proposed: [first: string, second: string | null] =
    tour === 'roof_and_wall' ? [roof, t(oneWall ? 'filmAndInWall' : 'filmAndInWalls', { list: list(inWalls) })]
    : tour === 'roof' ? [roof, t(turbines > 0 ? 'filmNoElectricity' : 'filmCoatingEffect')]
    : tour === 'wall' ? [fans + louvers === 0 ? count('filmOnlyReversed', reversed) : t(oneWall ? 'filmInWall' : 'filmInWalls', { list: list(inWalls) }), t('filmWallsEffect')]
    : [t('filmFansOnSite'), null]

  // ---- How the air moves with it ----
  const air = data.air?.proposed ?? null
  const ways = (total: number, items: [flow: number, name: string][]) => items.filter(([flow]) => flow > total * NAMED_SHARE).map(([, name]) => name)
  const waysIn = (a: StageAir) => ways(a.supplyInM3h + a.openingsInM3h, [[a.supplyInM3h, t(fans === 0 ? 'filmOutFans' : fans === 1 ? 'filmInFan' : 'filmInFans')], [a.openingsInM3h, t('filmInOpenings')]])
  const waysOut = (a: StageAir) => ways(a.extractorsOutM3h + a.openingsOutM3h + a.exhaustOutM3h, [[a.extractorsOutM3h, t('filmOutRoof')], [a.openingsOutM3h, t('filmOutOpenings')], [a.exhaustOutM3h, t('filmOutFans')]])
  const flows = after.ach >= CLOSED_ACH && (fields.after?.sources.length ?? 0) > 0
  const [into, out] = air && flows ? [waysIn(air), waysOut(air)] : [[], []]

  const captions: Caption[] = [
    { span: CUE.todayOutside, tone: 'today', tag: t('filmTagToday'), text: outside },
    { span: CUE.todayInside, tone: 'today', tag: t('filmTagToday'), text: inside },
    { span: proposed[1] ? CUE.proposal : [CUE.proposal[0], CUE.proposalMore[1]], tone: 'proposal', tag: t('filmTagProposal'), text: proposed[0] },
    ...(proposed[1] ? [{ span: CUE.proposalMore, tone: 'proposal' as const, tag: t('filmTagProposal'), text: proposed[1] }] : []),
    ...(into.length > 0 && out.length > 0
      ? [
          { span: CUE.airIn, tone: 'proposal' as const, tag: t('filmTagWith'), text: t('filmFreshIn', { list: list(into) }) },
          { span: CUE.airOut, tone: 'proposal' as const, tag: t('filmTagWith'), text: t(after.indoorTempC > after.outdoorTempC + 0.5 ? 'filmHotOut' : 'filmUsedOut', { list: list(out) }) },
        ]
      : [{ span: [CUE.airIn[0], CUE.airOut[1]] as const, tone: 'proposal' as const, tag: t('filmTagWith'), text: t(warehouse ? 'filmAfterWarehouse' : 'filmAfter') }]),
  ]

  // ---- Figures ----
  const between = (a: number, b: number, k: number) => a + (b - a) * k
  const newAir = rounded(f.toUser.flow(after.freshAirM3h))
  const better = after.ach > before.ach + SAME_ACH
  const cooler = after.indoorTempC < before.indoorTempC - SAME_C
  // The wind of the figures may not reach the turbines' start-up speed: they are then drawn turning as in the windiest scenario, and the video says so.
  const windiest = [...(simulation.proposed ?? [])].filter(turning).sort((a, b) => b.assumptions.turbineWindMs - a.assumptions.turbineWindMs)[0]
  const spinFrom = turning(after) ? after : (windiest ?? null)
  const scenarioName = scenario.name.trim() || label('scenario', scenario.kind)

  const contact = [branding.phone.trim() && t('filmPhone', { phone: branding.phone.trim() }), branding.website.trim() || branding.email.trim()].filter(Boolean)
  return {
    opening: { title: t('filmTitle'), project: project.name, place: project.location.city.trim() },
    captions,
    figures: [
      { unit: t('filmUnitAch'), poor: before.ach < target, at: () => ach(before.ach) },
      { unit: t('filmUnitIndoor', { outdoor: f.temp(before.outdoorTempC) }), poor: warm, at: (k) => f.temp(between(before.outdoorTempC, before.indoorTempC, k)) },
    ],
    legend: flows ? { fresh: t('filmFresh'), hot: t('filmHot') } : null,
    results: {
      title: t('filmResult'),
      rows: [
        { name: t('filmRowAch'), before: ach(before.ach), poor: before.ach < target, after: (k) => ach(between(before.ach, after.ach, k)), tone: better ? 'good' : 'plain' },
        { name: t('filmRowTemp'), before: f.temp(before.indoorTempC), poor: warm, after: (k) => f.temp(between(before.indoorTempC, after.indoorTempC, k)), tone: cooler ? 'cool' : 'plain' },
        { name: t('filmRowAir'), before: null, poor: false, after: (k) => `${f.num(k < 1 ? rounded(newAir * k) : newAir)} ${f.symbol.flow}`, tone: better ? 'good' : 'plain' },
      ],
      verdict: after.ach >= target ? t('filmMeets', { target: f.num(target, Number.isInteger(target) ? 0 : 1) }) : null,
    },
    note: [t('filmNote', { scenario: scenarioName }), turbines > 0 && spinFrom && spinFrom !== after && t('filmNoteSpin')].filter(Boolean).join(' '),
    closing: { question: t(warehouse ? 'filmTalkWarehouse' : 'filmTalk'), contact: contact as string[] },
    tour,
    airToday,
    heatFromRoof,
    spinFrom,
  }
}
