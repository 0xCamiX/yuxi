// Internationalization. UI strings live in typed dictionaries (one module per
// feature under ./locales); messages produced by the core live in flat JSON
// catalogs (./messages) and carry raw parameters that are formatted here in
// the user's language and units.

import { useMemo } from 'react'
import { ApiError } from '@/lib/api'
import type { Locale, Message } from '@/lib/types'
import { createFormatter, type Formatter } from '@/lib/units'
import { useSession } from '@/stores/session'
import en from './locales/en'
import es from './locales/es'
import enMessages from './messages/en.json'
import esMessages from './messages/es.json'

export type Dictionary = typeof en
export type Namespace = keyof Dictionary
type Params = Record<string, string | number | null | undefined>

const dictionaries: Record<Locale, Dictionary> = { en, es }
const catalogs: Record<Locale, Record<string, string>> = { en: enMessages, es: esMessages }

export const LOCALES: Locale[] = ['en', 'es']
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', es: 'Español' }

function interpolate(template: string, params?: Params): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
}

export function translate<N extends Namespace>(locale: Locale, namespace: N, key: keyof Dictionary[N] & string, params?: Params): string {
  const table = dictionaries[locale][namespace] as Record<string, string>
  const fallback = dictionaries.en[namespace] as Record<string, string>
  return interpolate(table[key] ?? fallback[key] ?? key, params)
}

export interface Translator<N extends Namespace> {
  (key: keyof Dictionary[N] & string, params?: Params): string
  /** Plural form: looks up `${key}_one` or `${key}_other` and passes `count`. */
  n: (key: string, count: number, params?: Params) => string
  /** Looks up a key built at runtime (enum values); returns the key itself when missing. */
  dyn: (key: string, params?: Params) => string
  locale: Locale
}

export function useLocale(): Locale {
  return useSession((s) => s.preferences.locale)
}

/** `const t = useT('photos')` then `t('importButton')`. */
export function useT<N extends Namespace>(namespace: N): Translator<N> {
  const locale = useLocale()
  return useMemo(() => {
    const dyn = (key: string, params?: Params) => translate(locale, namespace, key as keyof Dictionary[N] & string, params)
    const t = ((key, params) => translate(locale, namespace, key, params)) as Translator<N>
    t.dyn = dyn
    t.n = (key, count, params) => dyn(`${key}_${count === 1 ? 'one' : 'other'}`, { count, ...params })
    t.locale = locale
    return t
  }, [locale, namespace])
}

function formatParam(value: string | number | boolean | null | undefined, format: string | undefined, f: Formatter): string {
  if (value === null || value === undefined) return ''
  if (typeof value !== 'number') return String(value)
  switch (format) {
    case 'num0': return f.num(value, 0)
    case 'num1': return f.num(value, 1)
    case 'num2': return f.num(value, 2)
    case 'pct': return `${f.num(value * 100, 0)} %`
    case 'length_m': return f.length(value)
    case 'area_m2': return f.area(value)
    case 'volume_m3': return f.volume(value)
    case 'flow_m3h': return f.flow(value)
    case 'temp_c': return f.temp(value)
    case 'temp_delta_c': return f.tempDelta(value)
    case 'speed_ms': return f.windMs(value)
    case 'speed_kmh': return f.wind(value)
    case 'usd': return `US$${f.num(value, 2)}`
    // No format: counts, years and ids print as plain integers, without thousands separators.
    default: return Number.isInteger(value) ? String(value) : f.num(value, 2)
  }
}

/** Renders a core message in the given language and units. */
export function renderMessage(message: Message, locale: Locale, f: Formatter): string {
  const template = catalogs[locale][message.key] ?? catalogs.en[message.key]
  if (!template) return 'message' in message && typeof message.message === 'string' ? message.message : message.key
  return template.replace(/\{(\w+)(?::(\w+))?\}/g, (_, name: string, format?: string) => formatParam(message.params?.[name], format, f))
}

/** `const say = useMessage()` then `say(finding.message)` or `say(error)`. */
export function useMessage(): (message: Message | ApiError | Error | unknown) => string {
  const locale = useLocale()
  const units = useSession((s) => s.preferences.units)
  return useMemo(() => {
    const f = createFormatter(units, locale)
    return (message) => {
      if (message && typeof message === 'object' && 'key' in message) return renderMessage(message as Message, locale, f)
      return message instanceof Error ? message.message : String(message)
    }
  }, [locale, units])
}

/** Renders a message outside React (toasts fired from stores). */
export function sayNow(message: Message | unknown): string {
  const { preferences } = useSession.getState()
  if (message && typeof message === 'object' && 'key' in message) return renderMessage(message as Message, preferences.locale, createFormatter(preferences.units, preferences.locale))
  return message instanceof Error ? message.message : String(message)
}
