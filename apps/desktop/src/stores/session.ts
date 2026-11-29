// Session and static lists, and the signed-in user's preferences: loaded from
// the core and saved to it here, kept in `stores/preferences` for everything
// that draws. Every page loads this first.

import { create } from 'zustand'
import type { AppInfo, Lists, Preferences } from '@yuxi/ui/lib/types'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { call } from '@/lib/api'

/** False on the very first launch on this device: the shell then asks for the language before the core seeds its data. */
export function hasChosenLocale(): boolean {
  try {
    const saved = localStorage.getItem('yuxi.locale')
    return saved === 'en' || saved === 'es'
  } catch {
    return true
  }
}

const current = () => usePreferences.getState().preferences

/** Puts preferences in use, and mirrors them to the document and to localStorage (read by the layout before first paint). */
function applyPreferences(p: Preferences) {
  const dark = p.theme === 'dark' || (p.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.lang = p.locale
  try {
    localStorage.setItem('yuxi.theme', p.theme)
    localStorage.setItem('yuxi.locale', p.locale)
  } catch {}
  usePreferences.setState({ preferences: p })
}

interface SessionState {
  status: 'loading' | 'ready' | 'error'
  error: unknown
  info: AppInfo | null
  lists: Lists | null
  load: () => Promise<void>
  reloadInfo: () => Promise<void>
  login: (userId: string, pin?: string) => Promise<void>
  logout: () => Promise<void>
  savePreferences: (p: Preferences) => Promise<void>
  /** Language and theme on the sign-in screen, before there is a user to save them for. */
  setLocalPreferences: (p: Partial<Preferences>) => void
}

export const useSession = create<SessionState>((set) => ({
  status: 'loading',
  error: null,
  info: null,
  lists: null,

  load: async () => {
    try {
      const [info, lists] = await Promise.all([call('app_info', { locale: current().locale }), call('lists_get')])
      // Signed out, the device's own language and theme win over the core defaults.
      applyPreferences(info.session ? info.preferences : { ...info.preferences, locale: current().locale, theme: current().theme })
      set({ info, lists, status: 'ready', error: null })
    } catch (error) {
      set({ status: 'error', error })
    }
  },
  reloadInfo: async () => {
    const info = await call('app_info', { locale: current().locale })
    set({ info })
  },
  login: async (userId, pin) => {
    await call('session_login', { userId, pin: pin ?? null })
    const info = await call('app_info', { locale: current().locale })
    applyPreferences(info.preferences)
    set({ info })
  },
  logout: async () => {
    await call('session_logout')
    const info = await call('app_info', { locale: current().locale })
    set({ info })
  },
  savePreferences: async (p) => {
    // Applied at once: a second change made before the core answers must build on this one, not undo it.
    const previous = current()
    applyPreferences(p)
    try {
      const saved = await call('preferences_save', { preferences: p })
      if (current() !== p) return
      applyPreferences(saved)
    } catch (error) {
      if (current() === p) applyPreferences(previous)
      throw error
    }
  },
  setLocalPreferences: (p) => applyPreferences({ ...current(), ...p }),
}))
