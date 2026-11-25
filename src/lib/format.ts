// Locale-aware formatting helpers that do not depend on units.

import type { Locale, Role, WallId } from './types'

const TAG: Record<Locale, string> = { en: 'en-US', es: 'es-CO' }

export function formatNumber(v: number | null | undefined, digits: number, locale: Locale): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  return v.toLocaleString(TAG[locale], { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function formatDate(iso: string | null | undefined, locale: Locale, withTime = false): string {
  if (!iso) return '—'
  // A bare `2026-11-09` is a calendar day: parsed as UTC it would show the day before in the Americas.
  const dayOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  const d = dayOnly ? new Date(Number(dayOnly[1]), Number(dayOnly[2]) - 1, Number(dayOnly[3])) : new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(TAG[locale], withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' })
}

export function monthName(month: number, locale: Locale): string {
  return new Date(2024, month - 1, 1).toLocaleString(TAG[locale], { month: 'long' })
}

const COMPASS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const
export type CompassPoint = (typeof COMPASS)[number]

/** Nearest of the eight compass points to a bearing in degrees. Translate with `enums` keys `compass.<point>`. */
export function compassPoint(bearingDeg: number): CompassPoint {
  return COMPASS[Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8]
}

/** Bearing each wall faces, given wall A's. */
export function wallAzimuth(wall: WallId, wallAAzimuthDeg: number): number {
  const offset = { A: 0, B: -90, C: 180, D: 90 }[wall]
  return (((wallAAzimuthDeg + offset) % 360) + 360) % 360
}

const ROLE_ORDER: Role[] = ['advisor', 'engineer', 'admin']

/** Whether `role` is at least `minimum`. The core enforces this too; the UI only hides what would fail. */
export function hasRole(role: Role | undefined, minimum: Role): boolean {
  return !!role && ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(minimum)
}

/** Parses "4.6097, -74.0817", "4.6097 -74.0817" or a Google Maps link into coordinates. */
export function parseCoordinates(text: string): { lat: number; lon: number } | null {
  const candidates = [
    /@(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/, // maps URL: .../@4.6097,-74.0817,17z
    /[?&](?:q|ll|query)=(-?\d{1,2}(?:\.\d+)?)(?:,|%2C)\s*(-?\d{1,3}(?:\.\d+)?)/i,
    /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/, // maps place URL
    /^\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$/,
  ]
  for (const pattern of candidates) {
    const m = pattern.exec(text)
    if (!m) continue
    const [lat, lon] = [Number(m[1].replace(',', '.')), Number(m[2].replace(',', '.'))]
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon }
  }
  return null
}
