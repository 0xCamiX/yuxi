// Organization-wide settings are edited as a draft and written only on an
// explicit Save, one section (tab) at a time: saving a tab sends that tab's
// part of the draft on top of the last saved copy, so half-edited values in
// another tab are never written by accident.

import { useCallback, useEffect, useState } from 'react'
import type { Settings } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { useSession } from '@/stores/session'

export type SettingsSection = 'organization' | 'ai' | 'climate' | 'sharing'

const SECTION_KEYS: Record<SettingsSection, (keyof Settings)[]> = {
  organization: ['branding', 'currency'],
  ai: ['ai'],
  climate: ['weather', 'map'],
  sharing: ['share'],
}

export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors'
/** Parameters for the messages that name the template placeholders literally (`{z}` would otherwise be read as a parameter). */
export const TILE_PARTS = { z: '{z}', x: '{x}', y: '{y}' }

export const isHexColor = (text: string): boolean => /^#[0-9a-fA-F]{6}$/.test(text)
export const isCurrencyCode = (text: string): boolean => /^[A-Z]{3}$/.test(text)
export const isHttpUrl = (text: string): boolean => /^https?:\/\/\S+$/.test(text.trim())
/** The sharing service: HTTPS and only the site; plain HTTP only on this machine (development). The core checks the same. */
export const isShareUrl = (text: string): boolean => /^(https:\/\/[^\s/?#@]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)\/*$/.test(text.trim())
export const isTileTemplate = (text: string): boolean => isHttpUrl(text) && ['{z}', '{x}', '{y}'].every((part) => text.includes(part))

export type SettingsProblem = 'errorAccent' | 'errorCurrency' | 'errorBudget' | 'errorManagedUrlRequired' | 'errorManagedUrl' | 'errorTileTemplate' | 'errorShareUrl'

/** First thing that would make the core reject the section, as a key of the `settings` dictionary. */
export function sectionProblem(section: SettingsSection, s: Settings): SettingsProblem | null {
  if (section === 'organization') {
    if (!isHexColor(s.branding.accentColor)) return 'errorAccent'
    if (!isCurrencyCode(s.currency)) return 'errorCurrency'
  } else if (section === 'ai') {
    if (!(s.ai.defaultBudgetUsd > 0)) return 'errorBudget'
    const url = s.ai.managedBaseUrl.trim()
    if (s.ai.mode === 'managed' && url === '') return 'errorManagedUrlRequired'
    if (url !== '' && !isHttpUrl(url)) return 'errorManagedUrl'
  } else if (section === 'sharing') {
    if (s.share.baseUrl.trim() !== '' && !isShareUrl(s.share.baseUrl)) return 'errorShareUrl'
  } else if (!isTileTemplate(s.map.tileUrlTemplate)) return 'errorTileTemplate'
  return null
}

function pick(from: Settings, keys: (keyof Settings)[]): Partial<Settings> {
  return Object.fromEntries(keys.map((key) => [key, from[key]]))
}

/** Trims what was typed, so stray spaces never reach a report or a URL. */
function tidy(s: Settings): Settings {
  const b = s.branding
  return {
    ...s,
    branding: { ...b, companyName: b.companyName.trim(), taxId: b.taxId.trim(), phone: b.phone.trim(), email: b.email.trim(), city: b.city.trim(), website: b.website.trim(), tagline: b.tagline.trim(), reportFooter: b.reportFooter.trim() },
    ai: { ...s.ai, managedBaseUrl: s.ai.managedBaseUrl.trim().replace(/\/+$/, '') },
    weather: { ...s.weather, openMeteoApiKey: s.weather.openMeteoApiKey.trim() },
    map: { tileUrlTemplate: s.map.tileUrlTemplate.trim(), attribution: s.map.attribution.trim() },
    share: { baseUrl: s.share.baseUrl.trim().replace(/\/+$/, '') },
  }
}

export interface SettingsDraft {
  /** Last copy confirmed by the core; `null` while loading. */
  saved: Settings | null
  draft: Settings | null
  error: unknown
  saving: boolean
  /** Grows whenever the draft is replaced from outside (load, discard), so forms can reset their local state. */
  revision: number
  reload: () => Promise<void>
  change: (mutate: (draft: Settings) => void) => void
  isDirty: (section: SettingsSection) => boolean
  save: (section: SettingsSection, success: string) => Promise<boolean>
  discard: (section: SettingsSection) => void
}

/** Loads the settings when `enabled` (admins only) and tracks the draft of each section. */
export function useSettingsDraft(enabled: boolean): SettingsDraft {
  const [saved, setSaved] = useState<Settings | null>(null)
  const [draft, setDraft] = useState<Settings | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  const [revision, setRevision] = useState(0)

  const reload = useCallback(async () => {
    try {
      const settings = await call('settings_get')
      setSaved(settings)
      setDraft(settings)
      setError(null)
      setRevision((r) => r + 1)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    if (enabled) reload()
  }, [enabled, reload])

  const change = useCallback((mutate: (draft: Settings) => void) => {
    setDraft((current) => {
      if (!current) return current
      const copy = structuredClone(current)
      mutate(copy)
      return copy
    })
  }, [])

  const isDirty = (section: SettingsSection) => !!saved && !!draft && SECTION_KEYS[section].some((key) => JSON.stringify(saved[key]) !== JSON.stringify(draft[key]))

  const save = async (section: SettingsSection, success: string) => {
    if (!saved || !draft || saving) return false
    const keys = SECTION_KEYS[section]
    setSaving(true)
    const result = await attempt(() => call('settings_save', { settings: { ...saved, ...pick(tidy(draft), keys) } }), { success })
    if (result) {
      setSaved(result)
      setDraft((current) => current && { ...current, ...pick(result, keys) })
      // The currency and the active AI mode are part of the session info other screens read.
      await useSession.getState().reloadInfo().catch(() => undefined)
    }
    setSaving(false)
    return result !== undefined
  }

  const discard = (section: SettingsSection) => {
    if (!saved) return
    setDraft((current) => current && { ...current, ...pick(saved, SECTION_KEYS[section]) })
    setRevision((r) => r + 1)
  }

  return { saved, draft, error, saving, revision, reload, change, isDirty, save, discard }
}
