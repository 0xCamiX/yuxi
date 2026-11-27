// Settings. Everyone gets their personal preferences and the About tab; the
// organization-wide tabs (branding, AI, climate and maps, users) are the
// admin's. Those write shared settings, so they save on an explicit Save, per
// tab, and show what is still unsaved.

import { useRef, useState, type ReactNode } from 'react'
import { Button } from '@yuxi/ui/components/ui/button'
import { ErrorState, LoadingState, Pill, Spinner, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { hasRole } from '@yuxi/ui/lib/format'
import type { Settings } from '@yuxi/ui/lib/types'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AppShell, Page } from '@/components/shell'
import { queryParam, setQueryParam } from '@/lib/routes'
import { useUnsavedChanges } from '@/lib/save-queue'
import { useShortcuts } from '@/lib/shortcuts'
import { useSession } from '@/stores/session'
import { AboutTab } from './AboutTab'
import { AiTab } from './AiTab'
import { ClimateMapsTab } from './ClimateMapsTab'
import { OrganizationTab } from './OrganizationTab'
import { PreferencesTab } from './PreferencesTab'
import { SharingTab } from './SharingTab'
import { TILE_PARTS, sectionProblem, useSettingsDraft, type SettingsSection } from './state'
import { UsersTab } from './UsersTab'

type TabId = 'preferences' | 'organization' | 'ai' | 'climate' | 'sharing' | 'users' | 'about'
const ALL_TABS: TabId[] = ['preferences', 'organization', 'ai', 'climate', 'sharing', 'users', 'about']
const EVERYONE: TabId[] = ['preferences', 'about']
/** Tabs that edit the shared `Settings` document. */
const SECTIONS: Partial<Record<TabId, SettingsSection>> = { organization: 'organization', ai: 'ai', climate: 'climate', sharing: 'sharing' }

function Content() {
  const t = useT('settings')
  const tc = useT('common')
  const isAdmin = hasRole(useSession((s) => s.info?.session?.role), 'admin')
  const tabs = isAdmin ? ALL_TABS : EVERYONE
  const [requested, setRequested] = useState(() => queryParam('tab') ?? 'preferences')
  // A tab the user may not see (or a stale link) falls back to the preferences.
  const tab = tabs.find((id) => id === requested) ?? 'preferences'
  const settings = useSettingsDraft(isAdmin)
  const { draft, saved } = settings

  const section = SECTIONS[tab]
  const dirty = section ? settings.isDirty(section) : false
  const problem = section && draft ? sectionProblem(section, draft) : null
  const anyDirty = (['organization', 'ai', 'climate'] as const).some((s) => settings.isDirty(s))

  const select = (next: string) => {
    setRequested(next)
    setQueryParam('tab', next)
  }
  const save = () => {
    if (section && dirty && !problem) settings.save(section, t('saved'))
  }

  // Ctrl/Cmd+S saves the open tab; leaving the page with unsaved settings asks first.
  useUnsavedChanges(anyDirty, save)

  const actions = useRef({ save, select })
  actions.current = { save, select }
  useShortcuts(
    [
      ...(section ? [{ id: 'settings-save', keys: 'mod+enter', group: 'general' as const, label: t('saveSettings'), palette: false, run: () => actions.current.save() }] : []),
      ...tabs.map((id) => ({ id: `settings-tab-${id}`, keys: '', group: 'navigation' as const, label: t('scOpenTab', { tab: t.dyn(`tab.${id}`) }), run: () => actions.current.select(id) })),
    ],
    [t, section, isAdmin],
  )

  const saveBar = section && draft && (
    <>
      {dirty && <Pill tone="warning">{tc('unsaved')}</Pill>}
      <Button variant="outline" disabled={!dirty || settings.saving} onClick={() => settings.discard(section)} data-testid="settings-discard">
        {t('discard')}
      </Button>
      <Tip label={t('saveSettings')} keys="mod+enter">
        <Button disabled={!dirty || problem !== null || settings.saving} onClick={save} data-testid="settings-save">
          {settings.saving && <Spinner />}
          {tc('save')}
        </Button>
      </Tip>
    </>
  )

  /** An admin tab's form, once the settings have arrived. */
  const whenLoaded = (render: (draft: Settings, saved: Settings) => ReactNode) =>
    draft && saved ? render(draft, saved) : settings.error ? <ErrorState error={settings.error} onRetry={settings.reload} /> : <LoadingState label={t('loading')} />

  return (
    <Tabs value={tab} onValueChange={select} className="h-full flex-col gap-0" data-testid="settings-screen">
      <Page
        title={t('title')}
        description={isAdmin ? t('description') : t('descriptionPersonal')}
        actions={saveBar}
        toolbar={
          <div className="overflow-x-auto">
            <TabsList>
              {tabs.map((id) => {
                const own = SECTIONS[id]
                return (
                  <TabsTrigger key={id} value={id} data-testid={`settings-tab-${id}`}>
                    {t.dyn(`tab.${id}`)}
                    {own && settings.isDirty(own) && <span className="size-1.5 rounded-full bg-warning" role="img" aria-label={tc('unsaved')} />}
                  </TabsTrigger>
                )
              })}
            </TabsList>
          </div>
        }
      >
        <TabsContent value="preferences">
          <PreferencesTab />
        </TabsContent>
        {isAdmin && (
          <>
            <TabsContent value="organization" className="flex flex-col gap-4">
              {dirty && problem && <ProblemLine text={t(problem, TILE_PARTS)} />}
              {whenLoaded((d) => (
                <OrganizationTab key={settings.revision} settings={d} change={settings.change} />
              ))}
            </TabsContent>
            <TabsContent value="ai" className="flex flex-col gap-4">
              {dirty && problem && <ProblemLine text={t(problem, TILE_PARTS)} />}
              {whenLoaded((d, s) => (
                <AiTab settings={d} saved={s} change={settings.change} />
              ))}
            </TabsContent>
            <TabsContent value="climate" className="flex flex-col gap-4">
              {dirty && problem && <ProblemLine text={t(problem, TILE_PARTS)} />}
              {whenLoaded((d) => (
                <ClimateMapsTab settings={d} change={settings.change} />
              ))}
            </TabsContent>
            <TabsContent value="sharing" className="flex flex-col gap-4">
              {dirty && problem && <ProblemLine text={t(problem, TILE_PARTS)} />}
              {whenLoaded((d, s) => (
                <SharingTab settings={d} saved={s} change={settings.change} />
              ))}
            </TabsContent>
            <TabsContent value="users">
              <UsersTab />
            </TabsContent>
          </>
        )}
        <TabsContent value="about">
          <AboutTab />
        </TabsContent>
      </Page>
    </Tabs>
  )
}

/** Why Save is disabled, for when the offending field is scrolled out of view. */
function ProblemLine({ text }: { text: string }) {
  return (
    <p role="alert" className="text-xs text-destructive">
      {text}
    </p>
  )
}

export default function SettingsScreen() {
  return (
    <AppShell section="settings">
      <Content />
    </AppShell>
  )
}
