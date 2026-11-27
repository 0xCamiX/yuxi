// Session, static lists and per-user preferences. Every page loads this first.

import { create } from 'zustand'
import { call } from '@/lib/api'
import type { AppInfo, Lists, Locale, Preferences } from '@/lib/types'

function browserLocale(): Locale {
  try {
    const saved = localStorage.getItem('yuxi.locale')
    if (saved === 'en' || saved === 'es') return saved
  } catch {}
  return typeof navigator !== 'undefined' && navigator.language.startsWith('es') ? 'es' : 'en'
}

/** False on the very first launch on this device: the shell then asks for the language before the core seeds its data. */
export function hasChosenLocale(): boolean {
  try {
    const saved = localStorage.getItem('yuxi.locale')
    return saved === 'en' || saved === 'es'
  } catch {
    return true
  }
}

function savedTheme(): Preferences['theme'] {
  try {
    const t = localStorage.getItem('yuxi.theme')
    if (t === 'light' || t === 'dark' || t === 'system') return t
  } catch {}
  return 'system'
}

/** Mirrors preferences to the document and to localStorage (read by the layout before first paint). */
function applyPreferences(p: Preferences) {
  const dark = p.theme === 'dark' || (p.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.lang = p.locale
  try {
    localStorage.setItem('yuxi.theme', p.theme)
    localStorage.setItem('yuxi.locale', p.locale)
  } catch {}
}

interface SessionState {
  status: 'loading' | 'ready' | 'error'
  error: unknown
  info: AppInfo | null
  lists: Lists | null
  preferences: Preferences
  load: () => Promise<void>
  reloadInfo: () => Promise<void>
  login: (userId: string, pin?: string) => Promise<void>
  logout: () => Promise<void>
  savePreferences: (p: Preferences) => Promise<void>
  /** Language and theme on the sign-in screen, before there is a user to save them for. */
  setLocalPreferences: (p: Partial<Preferences>) => void
}

export const useSession = create<SessionState>((set, get) => ({
  status: 'loading',
  error: null,
  info: null,
  lists: null,
  preferences: { locale: browserLocale(), units: { length: 'm', flow: 'm3h', temperature: 'c', wind: 'kmh' }, theme: savedTheme() },

  load: async () => {
    try {
      const [info, lists] = await Promise.all([call('app_info', { locale: get().preferences.locale }), call('lists_get')])
      // Signed out, the device's own language and theme win over the core defaults.
      const preferences = info.session ? info.preferences : { ...info.preferences, locale: get().preferences.locale, theme: get().preferences.theme }
      applyPreferences(preferences)
      set({ info, lists, preferences, status: 'ready', error: null })
    } catch (error) {
      set({ status: 'error', error })
    }
  },
  reloadInfo: async () => {
    const info = await call('app_info', { locale: get().preferences.locale })
    set({ info })
  },
  login: async (userId, pin) => {
    await call('session_login', { userId, pin: pin ?? null })
    const info = await call('app_info', { locale: get().preferences.locale })
    applyPreferences(info.preferences)
    set({ info, preferences: info.preferences })
  },
  logout: async () => {
    await call('session_logout')
    const info = await call('app_info', { locale: get().preferences.locale })
    set({ info })
  },
  savePreferences: async (p) => {
    // Applied at once: a second change made before the core answers must build on this one, not undo it.
    const previous = get().preferences
    applyPreferences(p)
    set({ preferences: p })
    try {
      const saved = await call('preferences_save', { preferences: p })
      if (get().preferences !== p) return
      applyPreferences(saved)
      set({ preferences: saved })
    } catch (error) {
      if (get().preferences === p) {
        applyPreferences(previous)
        set({ preferences: previous })
      }
      throw error
    }
  },
  setLocalPreferences: (p) => {
    const preferences = { ...get().preferences, ...p }
    applyPreferences(preferences)
    set({ preferences })
  },
}))
