// Language, units and theme: what every text and number on screen is written
// with. Whoever hosts the UI decides them: the desktop app takes them from the
// core for the signed-in user, the page of a shared link from the study it shows.

import { create } from 'zustand'
import type { Locale, Preferences } from '@yuxi/ui/lib/types'

function browserLocale(): Locale {
  try {
    const saved = localStorage.getItem('yuxi.locale')
    if (saved === 'en' || saved === 'es') return saved
  } catch {}
  return typeof navigator !== 'undefined' && navigator.language.startsWith('es') ? 'es' : 'en'
}

function savedTheme(): Preferences['theme'] {
  try {
    const t = localStorage.getItem('yuxi.theme')
    if (t === 'light' || t === 'dark' || t === 'system') return t
  } catch {}
  return 'system'
}

interface PreferencesState {
  /** Until the host sets them: what this device last used, else the browser's language, in metric units. */
  preferences: Preferences
}

export const usePreferences = create<PreferencesState>(() => ({
  preferences: { locale: browserLocale(), units: { length: 'm', flow: 'm3h', temperature: 'c', wind: 'kmh' }, theme: savedTheme() },
}))
