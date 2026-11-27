// The frame every page renders inside: session gate, sidebar, header with
// breadcrumb, status bar, command palette, shortcut help and toasts.
//
// Pages are separate documents (Astro), so the shell mounts once per page and
// restores what must feel continuous (theme, language, sidebar state) from
// localStorage before first paint.

import { useEffect, useState, type ReactNode } from 'react'
import { CircleHelpIcon, SearchIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { TooltipProvider } from '@yuxi/ui/components/ui/tooltip'
import { ErrorState, IconButton, Keys, LoadingState, Tip } from '@yuxi/ui/components/fields'
import { LOCALES, useT } from '@yuxi/ui/i18n'
import { hasRole } from '@yuxi/ui/lib/format'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Separator } from '@/components/ui/separator'
import { SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/sonner'
import { ApiError } from '@/lib/api'
import { notify } from '@/lib/notify'
import { isLeaving, navigate, routes, setNavigationGuard, type Section } from '@/lib/routes'
import { hasUnsavedForms, saveAll } from '@/lib/save-queue'
import { useShortcuts } from '@/lib/shortcuts'
import { hasChosenLocale, useSession } from '@/stores/session'
import { AppSidebar } from './AppSidebar'
import { CommandPalette } from './CommandPalette'
import { confirm, ConfirmHost } from './confirm'
import { LanguageGate } from './LanguageGate'
import { PreferencesDialog } from './PreferencesDialog'
import { ShortcutsDialog } from './ShortcutsDialog'
import { SignIn } from './SignIn'
import { StatusBar } from './StatusBar'
import { useShellUi } from './ui-store'

function readSidebarOpen(): boolean {
  try {
    return localStorage.getItem('yuxi.sidebar') !== 'collapsed'
  } catch {
    return true
  }
}

export function AppShell({ section, children }: { section: Section; children: ReactNode }) {
  const status = useSession((s) => s.status)
  const error = useSession((s) => s.error)
  const session = useSession((s) => s.info?.session ?? null)
  const load = useSession((s) => s.load)
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen)
  const t = useT('shell')

  // The very first launch asks for the language before the core is first called.
  const [askLocale, setAskLocale] = useState(() => !hasChosenLocale())
  useEffect(() => {
    if (!askLocale) load()
  }, [load, askLocale])

  // Follow the system theme live while the preference is "system".
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      if (usePreferences.getState().preferences.theme === 'system') useSession.getState().setLocalPreferences({})
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  let body: ReactNode
  if (askLocale) {
    body = (
      <LanguageGate
        onPick={(locale) => {
          useSession.getState().setLocalPreferences({ locale })
          setAskLocale(false)
        }}
      />
    )
  } else if (status === 'loading') body = <LoadingState className="h-svh" />
  else if (status === 'error') {
    const bridge = error instanceof ApiError && error.key === 'error.bridge_unreachable'
    body = (
      <div className="flex h-svh flex-col items-center justify-center gap-2">
        <h1 className="text-lg font-semibold">{t('startFailed')}</h1>
        <ErrorState error={error} onRetry={load} className="h-auto min-h-0" />
        <p className="max-w-md text-center text-xs text-muted-foreground">{bridge ? t('devBridgeHint') : t('retryStart')}</p>
      </div>
    )
  } else if (!session) body = <SignIn />
  else {
    body = (
      <SidebarProvider
        open={sidebarOpen}
        onOpenChange={(open) => {
          setSidebarOpen(open)
          try {
            localStorage.setItem('yuxi.sidebar', open ? 'expanded' : 'collapsed')
          } catch {}
        }}
        className="h-svh min-h-0 overflow-hidden"
      >
        <AppSidebar section={section} />
        <SidebarInset className="min-w-0 overflow-hidden">
          <Header />
          <div id="content" className="min-h-0 flex-1 overflow-hidden">
            {children}
          </div>
          <StatusBar />
        </SidebarInset>
        <GlobalShortcuts />
        <CommandPalette />
        <ShortcutsDialog />
        <PreferencesDialog />
        <ConfirmHost />
      </SidebarProvider>
    )
  }

  return (
    <TooltipProvider delayDuration={350}>
      {body}
      <Toaster position="bottom-right" closeButton />
    </TooltipProvider>
  )
}

function Header() {
  const t = useT('shell')
  const crumbs = useShellUi((s) => s.crumbs)
  const set = useShellUi((s) => s.set)
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
      <Tip label={t('scToggleSidebar')} keys="mod+b" side="bottom">
        <SidebarTrigger aria-label={t('scToggleSidebar')} />
      </Tip>
      <Separator orientation="vertical" className="mr-1 h-4! self-center!" />
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="flex-nowrap">
          {crumbs.map((crumb, i) => {
            const last = i === crumbs.length - 1
            return (
              <span key={`${crumb.label}-${i}`} className="contents">
                <BreadcrumbItem className={last ? 'min-w-0' : 'shrink-0'}>
                  {last || !crumb.href ? (
                    <BreadcrumbPage className={last ? 'truncate font-medium' : 'text-muted-foreground'}>{crumb.label}</BreadcrumbPage>
                  ) : (
                    <BreadcrumbLink
                      href={crumb.href}
                      onClick={(e) => {
                        e.preventDefault()
                        navigate(crumb.href!)
                      }}
                    >
                      {crumb.label}
                    </BreadcrumbLink>
                  )}
                </BreadcrumbItem>
                {!last && <BreadcrumbSeparator />}
              </span>
            )
          })}
        </BreadcrumbList>
      </Breadcrumb>
      <Button variant="outline" size="sm" className="gap-2 text-muted-foreground" onClick={() => set({ palette: true })} aria-label={t('commandPalette')}>
        <SearchIcon />
        <span className="hidden md:inline">{t('searchButton')}</span>
        <Keys keys="mod+k" />
      </Button>
      <IconButton icon={CircleHelpIcon} label={t('shortcutsTitle')} keys="?" side="bottom" onClick={() => set({ shortcuts: true })} />
    </header>
  )
}

/** App-wide shortcuts. They also appear in the palette and in the help dialog. */
function GlobalShortcuts() {
  const t = useT('shell')
  const tc = useT('common')
  const role = useSession((s) => s.info?.session?.role)
  const { toggleSidebar } = useSidebar()

  // Leaving a form with unsaved changes asks first: in-app links through the guard, closing the window
  // through the browser's own prompt where the webview shows one.
  useEffect(() => {
    setNavigationGuard(async () => !hasUnsavedForms() || confirm({ title: t('leaveTitle'), description: t('leaveText'), confirmLabel: t('leaveConfirm'), destructive: true }))
    const warn = (e: BeforeUnloadEvent) => {
      if (hasUnsavedForms() && !isLeaving()) e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      setNavigationGuard(null)
      window.removeEventListener('beforeunload', warn)
    }
  }, [t])

  useShortcuts(
    [
      { id: 'palette', keys: 'mod+k', group: 'general', label: t('scCommandPalette'), palette: false, run: () => useShellUi.getState().set({ palette: !useShellUi.getState().palette }) },
      { id: 'shortcuts', keys: '?', group: 'general', label: t('scShortcuts'), run: () => useShellUi.getState().set({ shortcuts: true }) },
      { id: 'sidebar', keys: 'mod+b', group: 'general', label: t('scToggleSidebar'), passive: true, run: toggleSidebar },
      {
        id: 'save',
        keys: 'mod+s',
        group: 'general',
        label: t('scSaveNow'),
        run: () => {
          // Forms confirm (or explain what is wrong) themselves.
          saveAll().then((forms) => forms === 0 && notify.success(tc('savedNow')))
        },
      },
      { id: 'settings', keys: 'mod+,', group: 'general', label: t('scGoSettings'), palette: false, run: () => navigate(routes.settings()) },
      { id: 'preferences', keys: '', group: 'general', label: t('openPreferences'), palette: false, run: () => useShellUi.getState().set({ preferences: true }) },
      { id: 'go-projects', keys: 'g p', group: 'navigation', label: t('scGoProjects'), palette: false, run: () => navigate(routes.projects()) },
      { id: 'go-catalog', keys: 'g c', group: 'navigation', label: t('scGoCatalog'), palette: false, run: () => navigate(routes.catalog()) },
      ...(hasRole(role, 'engineer') ? [{ id: 'go-calibration', keys: 'g k', group: 'navigation' as const, label: t('scGoCalibration'), palette: false, run: () => navigate(routes.calibration()) }] : []),
      ...(hasRole(role, 'admin') ? [{ id: 'go-usage', keys: 'g u', group: 'navigation' as const, label: t('scGoUsage'), palette: false, run: () => navigate(routes.usage()) }] : []),
      { id: 'go-settings', keys: 'g s', group: 'navigation', label: t('scGoSettings'), palette: false, run: () => navigate(routes.settings()) },
    ],
    [t, tc, role, toggleSidebar],
  )
  return null
}

/** Cycles to the next UI language; used by the status bar and the palette. */
export function nextLocale(current: (typeof LOCALES)[number]) {
  return LOCALES[(LOCALES.indexOf(current) + 1) % LOCALES.length]
}
