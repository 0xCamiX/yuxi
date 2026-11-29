// Projects: the list every session starts from. Search, sort, open, and the
// three ways to get a project: new, sample, or imported from a `.yuxi` file.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FolderKanbanIcon, PlusIcon, SearchIcon, SparklesIcon, UploadIcon, XIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@yuxi/ui/components/ui/input-group'
import { EmptyState, ErrorState, Keys, LoadingState, Spinner, Tip } from '@yuxi/ui/components/fields'
import { useMessage, useT } from '@yuxi/ui/i18n'
import type { Commands } from '@yuxi/ui/lib/commands'
import { hasRole } from '@yuxi/ui/lib/format'
import type { ProjectSummary } from '@yuxi/ui/lib/types'
import { AppShell, Page, confirm, useShellUi } from '@/components/shell'
import { ApiError, call, pickProjectFile } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { navigate, routes } from '@/lib/routes'
import { useShortcuts } from '@/lib/shortcuts'
import { useSession } from '@/stores/session'
import { exportProject } from './export'
import { NewProjectDialog } from './NewProjectDialog'
import { ProjectsTable } from './ProjectsTable'

/** Lower case without accents, so "bogota" finds "Bogotá". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

function Projects() {
  const t = useT('projects')
  const te = useT('enums')
  const say = useMessage()
  const isAdmin = useSession((s) => hasRole(s.info?.session?.role, 'admin'))
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState<'sample' | 'import' | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      setProjects(await call('projects_list'))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])

  const open = (id: string) => navigate(routes.project(id))

  const createSample = async () => {
    if (busy) return
    setBusy('sample')
    const bundle = await attempt(() => call('project_create_sample'))
    setBusy(null)
    if (bundle) open(bundle.project.id)
  }

  const importProject = async () => {
    if (busy) return
    const path = await attempt(() => pickProjectFile(t('importPickTitle')))
    if (!path) return
    setBusy('import')
    try {
      let imported: Commands['project_import']['result']
      try {
        imported = await call('project_import', { path })
      } catch (e) {
        // The core asks before overwriting a project that is already here.
        if (!(e instanceof ApiError && e.key === 'project.import.exists')) throw e
        const replace = await confirm({ title: t('importExistsTitle'), description: `${say(e)} ${t('importExistsText')}`, confirmLabel: t('importReplace'), destructive: true })
        if (!replace) return
        imported = await call('project_import', { path, replace: true })
      }
      // An archive from another version opens, but its results must be recomputed: say so before leaving the list.
      if (imported.exportedWithVersion) {
        const go = await confirm({
          title: t('importedVersionTitle', { name: imported.name }),
          description: t('importedVersionText', { version: imported.exportedWithVersion }),
          confirmLabel: t('openProject'),
          cancelLabel: t('stayHere'),
        })
        if (!go) {
          notify.success(t('imported', { name: imported.name }))
          useShellUi.getState().loadRecent()
          await load()
          return
        }
      }
      await open(imported.id)
    } catch (e) {
      notify.error(e)
    } finally {
      setBusy(null)
    }
  }

  const exportOne = async (p: ProjectSummary) => {
    const path = await attempt(() => exportProject(p, { title: t('exportTitle'), fallbackName: t('exportFallbackName') }))
    if (path) notify.success(t('exported'), path)
  }

  const deleteOne = async (p: ProjectSummary) => {
    if (!(await confirm({ title: t('deleteTitle', { name: p.name }), description: t('deleteText'), destructive: true }))) return
    const done = await attempt(() => call('project_delete', { id: p.id }).then(() => true), { success: t('deleted') })
    if (!done) return
    useShellUi.getState().loadRecent()
    await load()
  }

  // The latest handlers, for shortcuts registered once per language.
  const actions = useRef({ importProject })
  actions.current = { importProject }
  useShortcuts(
    [
      { id: 'project-new', keys: 'mod+n', group: 'project', label: t('scNew'), run: () => setCreating(true) },
      { id: 'project-new', keys: 'n', group: 'project', label: t('scNew'), run: () => setCreating(true) },
      { id: 'project-search', keys: '/', group: 'project', label: t('scSearch'), run: () => searchRef.current?.focus() },
      { id: 'project-import', keys: 'mod+i', group: 'project', label: t('scImport'), run: () => actions.current.importProject() },
    ],
    [t],
  )

  const visible = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean)
    if (!projects || words.length === 0) return projects ?? []
    return projects.filter((p) => {
      const haystack = fold([p.name, p.client, p.city, te.dyn(`use.${p.use}`), te.dyn(`status.${p.status}`)].join(' '))
      return words.every((w) => haystack.includes(w))
    })
  }, [projects, query, te])

  const newButton = (
    <Tip label={t('scNew')} keys="n">
      <Button onClick={() => setCreating(true)} data-testid="project-new">
        <PlusIcon />
        {t('newProject')}
      </Button>
    </Tip>
  )
  const sampleButton = (
    <Tip label={t('sampleHint')}>
      <Button variant="outline" onClick={createSample} disabled={busy !== null} data-testid="project-sample">
        {busy === 'sample' ? <Spinner /> : <SparklesIcon />}
        {t('sampleProject')}
      </Button>
    </Tip>
  )
  const importButton = (
    <Tip label={t('importHint')} keys="mod+i">
      <Button variant="outline" onClick={importProject} disabled={busy !== null} data-testid="project-import">
        {busy === 'import' ? <Spinner /> : <UploadIcon />}
        {t('importProject')}
      </Button>
    </Tip>
  )

  const hasProjects = !!projects && projects.length > 0
  let body: ReactNode
  if (error) body = <ErrorState error={error} onRetry={load} />
  else if (!projects) body = <LoadingState />
  else if (projects.length === 0) {
    body = (
      <EmptyState icon={FolderKanbanIcon} title={t('emptyTitle')} description={t('emptyText')} className="py-16">
        {newButton}
        {sampleButton}
        {importButton}
      </EmptyState>
    )
  } else if (visible.length === 0) {
    body = (
      <EmptyState icon={SearchIcon} title={t('noMatchesTitle', { query: query.trim() })} description={t('noMatchesText')}>
        <Button variant="outline" onClick={() => setQuery('')}>
          {t('clearSearch')}
        </Button>
      </EmptyState>
    )
  } else {
    body = <ProjectsTable projects={visible} showSpend={isAdmin} canDelete={isAdmin} onOpen={(p) => open(p.id)} onExport={exportOne} onDelete={deleteOne} />
  }

  return (
    <Page
      title={t('title')}
      description={t('description')}
      width="wide"
      actions={
        hasProjects && (
          <>
            {sampleButton}
            {importButton}
            {newButton}
          </>
        )
      }
      toolbar={
        hasProjects && (
          <div className="flex flex-wrap items-center gap-3">
            <InputGroup className="max-w-sm">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                ref={searchRef}
                type="text"
                role="searchbox"
                value={query}
                placeholder={t('searchPlaceholder')}
                aria-label={t('searchLabel')}
                autoComplete="off"
                data-testid="project-search"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return
                  setQuery('')
                  e.currentTarget.blur()
                }}
              />
              <InputGroupAddon align="inline-end">
                {query ? (
                  <InputGroupButton size="icon-xs" aria-label={t('clearSearch')} onClick={() => setQuery('')}>
                    <XIcon />
                  </InputGroupButton>
                ) : (
                  <Keys keys="/" />
                )}
              </InputGroupAddon>
            </InputGroup>
            <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
              {query.trim() ? t('countFiltered', { shown: visible.length, total: projects.length }) : t.n('count', projects.length)}
            </span>
          </div>
        )
      }
    >
      <div data-testid="projects-screen" className="contents">
        {body}
      </div>
      <NewProjectDialog open={creating} onOpenChange={setCreating} onCreated={open} />
    </Page>
  )
}

export default function ProjectsScreen() {
  return (
    <AppShell section="projects">
      <Projects />
    </AppShell>
  )
}
