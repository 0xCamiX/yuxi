// Blank catalog records and small pure helpers shared by the catalog screens.

import type { CurvePoint, RoofMaterial, TurbineBase, TurbineModel } from '@yuxi/ui/lib/types'
import type { Formatter } from '@yuxi/ui/lib/units'

export const ROOF_MATERIALS: RoofMaterial[] = ['fiber_cement', 'metal', 'pvc', 'insulated_panel', 'polycarbonate', 'clay_tile', 'concrete_slab']

/** Ranges `turbine_save` accepts. The fields clamp to them, so a save cannot fail on a coefficient. */
export const THROAT_CD_RANGE = [0.2, 1] as const
export const FACTOR_RANGE = [0.2, 3] as const

/** Local calendar day as `yyyy-mm-dd`. */
export function today(): string {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export function newTurbine(material: string): TurbineModel {
  return {
    id: '',
    name: '',
    nominalDiameterIn: 24,
    throatCm: 42,
    material,
    curve: [
      { windKmh: 0, flowM3h: 0 },
      { windKmh: 10, flowM3h: 0 },
    ],
    curveProvisional: true,
    curveSource: '',
    curveVersion: '1',
    curveDate: today(),
    throatCd: 0.6,
    startupWindMs: 2,
    correctionFactor: 1,
    price: null,
    active: true,
  }
}

export function newBase(): TurbineBase {
  return { id: '', name: '', roofMaterials: [], throatCm: null, price: null, note: '', active: true }
}

export const sortCurve = (curve: CurvePoint[]): CurvePoint[] => [...curve].sort((a, b) => a.windKmh - b.windKmh)
export const isSorted = (curve: CurvePoint[]): boolean => curve.every((p, i) => i === 0 || curve[i - 1].windKmh <= p.windKmh)
export const hasDuplicateWind = (curve: CurvePoint[]): boolean => new Set(curve.map((p) => p.windKmh)).size !== curve.length
export const maxFlow = (curve: CurvePoint[]): number => Math.max(0, ...curve.map((p) => p.flowM3h))

/** The rule the core uses to pick a base: its throat within half a centimetre, or an adjustable base. */
export const baseFits = (base: TurbineBase, throatCm: number): boolean => base.throatCm === null || Math.abs(base.throatCm - throatCm) < 0.5

/** Locale-aware number with up to `max` decimals and no trailing zeros. */
export function flexNum(f: Formatter, v: number | null | undefined, max = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return f.num(v)
  let digits = 0
  while (digits < max && Number(v.toFixed(digits)) !== Number(v.toFixed(max))) digits++
  return f.num(v, digits)
}

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

/** Case- and accent-insensitive "contains" over several texts, for the search box. */
export function matches(query: string, ...texts: string[]): boolean {
  const q = fold(query.trim())
  return q === '' || texts.some((text) => fold(text).includes(q))
}
