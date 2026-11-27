// Units of measure. The core computes and stores in metric (m, m³/h, °C, km/h);
// this module converts only when showing a value or reading what the user typed.

import { useMemo } from 'react'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { formatNumber } from './format'
import type { Locale, UnitPrefs } from './types'

export const METRIC: UnitPrefs = { length: 'm', flow: 'm3h', temperature: 'c', wind: 'kmh' }
export const IMPERIAL: UnitPrefs = { length: 'ft', flow: 'cfm', temperature: 'f', wind: 'mph' }

const FEET_PER_METRE = 3.28084
const FLOW_FACTOR = { m3h: 1, cfm: 0.588578, ls: 1 / 3.6 }
const WIND_FACTOR = { kmh: 1, ms: 1 / 3.6, mph: 0.621371 }

/** Quoted without cents in practice, whatever ISO 4217 says. */
const WHOLE_UNIT_CURRENCIES = new Set(['COP', 'CLP', 'PYG', 'JPY', 'KRW', 'HUF', 'ARS'])

export type Quantity = 'length' | 'area' | 'volume' | 'flow' | 'temp' | 'wind'

export function sameUnits(a: UnitPrefs, b: UnitPrefs): boolean {
  return a.length === b.length && a.flow === b.flow && a.temperature === b.temperature && a.wind === b.wind
}

export function createFormatter(units: UnitPrefs, locale: Locale) {
  const k = units.length === 'ft' ? FEET_PER_METRE : 1
  const symbol: Record<Quantity, string> = {
    length: units.length,
    area: units.length === 'ft' ? 'ft²' : 'm²',
    volume: units.length === 'ft' ? 'ft³' : 'm³',
    flow: { m3h: 'm³/h', cfm: 'CFM', ls: 'L/s' }[units.flow],
    temp: units.temperature === 'f' ? '°F' : '°C',
    wind: { kmh: 'km/h', ms: 'm/s', mph: 'mph' }[units.wind],
  }
  /** Core (metric) value to the user's unit. */
  const toUser: Record<Quantity, (v: number) => number> = {
    length: (v) => v * k,
    area: (v) => v * k * k,
    volume: (v) => v * k * k * k,
    flow: (v) => v * FLOW_FACTOR[units.flow],
    temp: (v) => (units.temperature === 'f' ? (v * 9) / 5 + 32 : v),
    wind: (v) => v * WIND_FACTOR[units.wind],
  }
  /** What the user typed to the core (metric) value. */
  const toBase: Record<Quantity, (v: number) => number> = {
    length: (v) => v / k,
    area: (v) => v / (k * k),
    volume: (v) => v / (k * k * k),
    flow: (v) => v / FLOW_FACTOR[units.flow],
    temp: (v) => (units.temperature === 'f' ? ((v - 32) * 5) / 9 : v),
    wind: (v) => v / WIND_FACTOR[units.wind],
  }
  const num = (v: number | null | undefined, digits = 0) => formatNumber(v, digits, locale)
  const text = (q: Quantity, v: number | null | undefined, digits: number) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${num(toUser[q](v), digits)} ${symbol[q]}`)
  return {
    units,
    locale,
    symbol,
    toUser,
    toBase,
    /** Locale-aware plain number. */
    num,
    length: (m: number | null | undefined, digits = 2) => text('length', m, digits),
    area: (m2: number | null | undefined, digits = 1) => text('area', m2, digits),
    volume: (m3: number | null | undefined) => text('volume', m3, 0),
    flow: (m3h: number | null | undefined) => text('flow', m3h, 0),
    temp: (c: number | null | undefined, digits = 1) => text('temp', c, digits),
    wind: (kmh: number | null | undefined, digits = 1) => text('wind', kmh, digits),
    /** A temperature difference: scaled for °F, never shifted. */
    tempDelta: (dc: number | null | undefined, digits = 1) =>
      dc === null || dc === undefined ? '—' : `${num(units.temperature === 'f' ? (dc * 9) / 5 : dc, digits)} ${symbol.temp}`,
    /** Wind given in m/s (how the engine reports roof-height wind). */
    windMs: (ms: number | null | undefined, digits = 1) => text('wind', ms === null || ms === undefined ? ms : ms * 3.6, digits),
    /** Money in the organization's currency, or in USD for AI costs. */
    money: (v: number | null | undefined, currency: string) =>
      v === null || v === undefined ? '—' : new Intl.NumberFormat(locale === 'es' ? 'es-CO' : 'en-US', { style: 'currency', currency, maximumFractionDigits: WHOLE_UNIT_CURRENCIES.has(currency) ? 0 : 2 }).format(v),
  }
}

export type Formatter = ReturnType<typeof createFormatter>

export function useUnits(): Formatter {
  const units = usePreferences((s) => s.preferences.units)
  const locale = usePreferences((s) => s.preferences.locale)
  return useMemo(() => createFormatter(units, locale), [units, locale])
}
