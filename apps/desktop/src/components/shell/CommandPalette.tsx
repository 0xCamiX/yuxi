// Command palette (Ctrl/Cmd+K): every destination and every action of the
// current screen, searchable. It is fed by the same registry as the shortcut
// help, so an action added to a screen appears here without extra wiring.

import { useEffect, useState } from 'react'
import { FolderOpenIcon, GaugeIcon, FolderKanbanIcon, KeyboardIcon, LanguagesIcon, LibraryIcon, LogOutIcon, MoonIcon, ReceiptTextIcon, RulerIcon, Settings2Icon, SlidersHorizontalIcon, SunIcon, SunMoonIcon, ZapIcon } from 'lucide-react'
import { Keys } from '@yuxi/ui/components/fields'
import { LOCALE_NAMES, translate, useT } from '@yuxi/ui/i18n'
import { hasRole } from '@yuxi/ui/lib/format'
import { IMPERIAL, METRIC } from '@yuxi/ui/lib/units'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from '@/components/ui/command'
import { attempt, notify } from '@/lib/notify'
import { navigate, routes } from '@/lib/routes'
import { useActiveShortcuts } from '@/lib/shortcuts'
import { useSession } from '@/stores/session'
import { nextLocale } from './AppShell'
import { useShellUi } from './ui-store'

export function CommandPalette() {
  const t = useT('shell')
  const open = useShellUi((s) => s.palette)
  const set = useShellUi((s) => s.set)
  const recent = useShellUi((s) => s.recent)
  const shortcuts = useActiveShortcuts()
  const role = useSession((s) => s.info?.session?.role)
  const preferences = usePreferences((s) => s.preferences)
  const savePreferences = useSession((s) => s.savePreferences)
  const logout = useSession((s) => s.logout)

  // Every opening starts from an empty query, even when reopened before the closing animation ends.
  const [search, setSearch] = useState('')
  useEffect(() => {
    if (open) setSearch('')
  }, [open])

  /** Closes first, so focus returns to the page before the action runs. */
  const run = (action: () => void) => () => {
    set({ palette: false })
    window.setTimeout(action, 0)
  }
  const go = (href: string) => run(() => navigate(href))
  const prefer = (patch: Partial<typeof preferences>) =>
    run(async () => {
      const saved = await attempt(() => savePreferences({ ...preferences, ...patch }).then(() => true))
      // Confirm in the language that is now active, which may be the one just chosen.
      if (saved) notify.success(translate(usePreferences.getState().preferences.locale, 'shell', 'preferencesSaved'))
    })

  // Screen actions: the newest registration of each id wins, as in the dispatcher.
  const actions = [...new Map(shortcuts.filter((s) => s.palette !== false).map((s) => [s.id, s])).values()]
  const other = nextLocale(preferences.locale)

  return (
    <CommandDialog open={open} onOpenChange={(palette) => set({ palette })} title={t('commandPalette')} description={t('commandPlaceholder')}>
      <Command>
        <CommandInput placeholder={t('commandPlaceholder')} value={search} onValueChange={setSearch} />
        <CommandList className="max-h-[min(24rem,60vh)]">
          <CommandEmpty>{t('commandEmpty')}</CommandEmpty>

          {actions.length > 0 && (
            <CommandGroup heading={t('commandGroupActions')}>
              {actions.map((s) => (
                <CommandItem key={s.id} value={`action ${s.label}`} onSelect={run(s.run)}>
                  <ZapIcon />
                  {s.label}
                  {s.keys && (
                    <CommandShortcut className="tracking-normal">
                      <Keys keys={s.keys} />
                    </CommandShortcut>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          <CommandGroup heading={t('commandGroupNavigation')}>
            <CommandItem value={`go ${t('navProjects')}`} onSelect={go(routes.projects())}>
              <FolderKanbanIcon />
              {t('navProjects')}
              <CommandShortcut className="tracking-normal">
                <Keys keys="g p" />
              </CommandShortcut>
            </CommandItem>
            <CommandItem value={`go ${t('navCatalog')}`} onSelect={go(routes.catalog())}>
              <LibraryIcon />
              {t('navCatalog')}
              <CommandShortcut className="tracking-normal">
                <Keys keys="g c" />
              </CommandShortcut>
            </CommandItem>
            {hasRole(role, 'engineer') && (
              <CommandItem value={`go ${t('navCalibration')}`} onSelect={go(routes.calibration())}>
                <GaugeIcon />
                {t('navCalibration')}
                <CommandShortcut className="tracking-normal">
                  <Keys keys="g k" />
                </CommandShortcut>
              </CommandItem>
            )}
            {hasRole(role, 'admin') && (
              <CommandItem value={`go ${t('navUsage')}`} onSelect={go(routes.usage())}>
                <ReceiptTextIcon />
                {t('navUsage')}
                <CommandShortcut className="tracking-normal">
                  <Keys keys="g u" />
                </CommandShortcut>
              </CommandItem>
            )}
            <CommandItem value={`go ${t('navSettings')}`} onSelect={go(routes.settings())}>
              <Settings2Icon />
              {t('navSettings')}
              <CommandShortcut className="tracking-normal">
                <Keys keys="mod+," />
              </CommandShortcut>
            </CommandItem>
          </CommandGroup>

          {recent.length > 0 && (
            <CommandGroup heading={t('commandGroupProjects')}>
              {recent.map((p) => (
                <CommandItem key={p.id} value={`project ${p.name} ${p.client} ${p.city} ${p.id}`} onSelect={go(routes.project(p.id))}>
                  <FolderOpenIcon />
                  <span className="truncate">{p.name}</span>
                  {(p.client || p.city) && <span className="truncate text-xs text-muted-foreground">{[p.client, p.city].filter(Boolean).join(' · ')}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          <CommandSeparator />
          <CommandGroup heading={t('commandGroupPreferences')}>
            <CommandItem value={`preferences ${t('languageUse', { language: LOCALE_NAMES[other] })} language idioma`} onSelect={prefer({ locale: other })}>
              <LanguagesIcon />
              {t('languageUse', { language: LOCALE_NAMES[other] })}
            </CommandItem>
            {preferences.theme !== 'light' && (
              <CommandItem value={`preferences ${t('themeUse', { theme: t('themeLight') })}`} onSelect={prefer({ theme: 'light' })}>
                <SunIcon />
                {t('themeUse', { theme: t('themeLight') })}
              </CommandItem>
            )}
            {preferences.theme !== 'dark' && (
              <CommandItem value={`preferences ${t('themeUse', { theme: t('themeDark') })}`} onSelect={prefer({ theme: 'dark' })}>
                <MoonIcon />
                {t('themeUse', { theme: t('themeDark') })}
              </CommandItem>
            )}
            {preferences.theme !== 'system' && (
              <CommandItem value={`preferences ${t('themeUse', { theme: t('themeSystem') })}`} onSelect={prefer({ theme: 'system' })}>
                <SunMoonIcon />
                {t('themeUse', { theme: t('themeSystem') })}
              </CommandItem>
            )}
            <CommandItem value={`preferences ${t('useMetric')}`} onSelect={prefer({ units: METRIC })}>
              <RulerIcon />
              {t('useMetric')}
              <span className="text-xs text-muted-foreground">{t('unitsMetricDetail')}</span>
            </CommandItem>
            <CommandItem value={`preferences ${t('useImperial')}`} onSelect={prefer({ units: IMPERIAL })}>
              <RulerIcon />
              {t('useImperial')}
              <span className="text-xs text-muted-foreground">{t('unitsImperialDetail')}</span>
            </CommandItem>
            <CommandItem value={`preferences ${t('openPreferences')}`} onSelect={run(() => set({ preferences: true }))}>
              <SlidersHorizontalIcon />
              {t('openPreferences')}
            </CommandItem>
            <CommandItem value={`preferences ${t('shortcutsTitle')}`} onSelect={run(() => set({ shortcuts: true }))}>
              <KeyboardIcon />
              {t('shortcutsTitle')}
              <CommandShortcut className="tracking-normal">
                <Keys keys="?" />
              </CommandShortcut>
            </CommandItem>
            <CommandItem value={`preferences ${t('switchUser')}`} onSelect={run(() => attempt(logout))}>
              <LogOutIcon />
              {t('switchUser')}
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
