// Status bar: system status always visible (is my work saved?) and the
// preferences that change how every number reads (units, language, theme).

import { useSyncExternalStore } from 'react'
import { CheckIcon, CircleDotIcon, LanguagesIcon, MoonIcon, PencilLineIcon, RulerIcon, SunIcon } from 'lucide-react'
import { Spinner, Tip } from '@yuxi/ui/components/fields'
import { LOCALE_NAMES, useT } from '@yuxi/ui/i18n'
import { useUnits } from '@yuxi/ui/lib/units'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { attempt } from '@/lib/notify'
import { saveState, subscribeSaveState } from '@/lib/save-queue'
import { useSession } from '@/stores/session'
import { nextLocale } from './AppShell'
import { useShellUi } from './ui-store'

const ITEM = 'flex h-full items-center gap-1.5 px-2 outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent'

export function StatusBar() {
  const t = useT('shell')
  const tc = useT('common')
  const f = useUnits()
  const state = useSyncExternalStore(subscribeSaveState, saveState, saveState)
  const info = useSession((s) => s.info)
  const preferences = usePreferences((s) => s.preferences)
  const savePreferences = useSession((s) => s.savePreferences)
  const set = useShellUi((s) => s.set)
  const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  const other = nextLocale(preferences.locale)

  return (
    <footer className="flex h-7 shrink-0 items-stretch justify-between gap-2 border-t bg-muted/40 text-xs text-muted-foreground">
      <div className="flex min-w-0 items-stretch">
        <span className="flex shrink-0 items-center gap-1.5 px-3 whitespace-nowrap" role="status" aria-live="polite" data-save-state={state}>
          {state === 'saving' ? <Spinner className="size-3" /> : state === 'unsaved' ? <PencilLineIcon className="size-3 text-warning" /> : <CheckIcon className="size-3 text-success" />}
          {state === 'saving' ? tc('saving') : state === 'unsaved' ? tc('unsaved') : tc('saved')}
        </span>
        <span className="hidden min-w-0 items-center gap-1.5 truncate px-2 lg:flex">
          <CircleDotIcon className="size-3 shrink-0" />
          <span className="truncate" title={t('statusOffline')}>{t('statusOffline')}</span>
        </span>
      </div>
      <div className="flex shrink-0 items-stretch">
        <Tip label={t('unitsTitle')}>
          <button type="button" className={ITEM} onClick={() => set({ preferences: true })}>
            <RulerIcon className="size-3" />
            {[f.symbol.length, f.symbol.flow, f.symbol.temp, f.symbol.wind].join(' · ')}
          </button>
        </Tip>
        <Tip label={t('languageUse', { language: LOCALE_NAMES[other] })}>
          <button type="button" className={ITEM} onClick={() => attempt(() => savePreferences({ ...preferences, locale: other }))}>
            <LanguagesIcon className="size-3" />
            {preferences.locale.toUpperCase()}
          </button>
        </Tip>
        <Tip label={t('scToggleTheme')}>
          <button type="button" className={ITEM} aria-label={t('scToggleTheme')} onClick={() => attempt(() => savePreferences({ ...preferences, theme: dark ? 'light' : 'dark' }))}>
            {dark ? <SunIcon className="size-3" /> : <MoonIcon className="size-3" />}
          </button>
        </Tip>
        {info && <span className="hidden items-center px-3 tabular-nums sm:flex">{t('statusEngine', { version: info.engineVersion })}</span>}
      </div>
    </footer>
  )
}
