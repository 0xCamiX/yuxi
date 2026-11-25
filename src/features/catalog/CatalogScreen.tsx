// Catalog of turbine models and bases. Everyone reads it; engineers maintain
// curves and coefficients; prices, withdrawals and bases belong to the admin.

import { useEffect, useMemo, useRef, useState } from 'react'
import { LibraryIcon, PlusIcon, SearchIcon, SearchXIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EmptyState, ErrorState, Keys, LoadingState, Tip } from '@/components/fields'
import { AppShell, Page } from '@/components/shell'
import { useT } from '@/i18n'
import { hasRole } from '@/lib/format'
import { queryParam, setQueryParam } from '@/lib/routes'
import { useShortcuts } from '@/lib/shortcuts'
import type { TurbineBase, TurbineModel } from '@/lib/types'
import { useCatalog } from '@/stores/catalog'
import { useSession } from '@/stores/session'
import { BaseDialog, BasesTable, useCatalogCurrency } from './Bases'
import { HistoryTable } from './HistoryViews'
import { matches, newBase, newTurbine } from './model'
import { TurbineSheet } from './TurbineSheet'
import { TurbineTable } from './TurbineTable'

type CatalogTab = 'models' | 'bases' | 'history'
const TABS: CatalogTab[] = ['models', 'bases', 'history']

/** A record being edited. `key` remounts the editor so each opening starts from a clean draft. */
interface Editing<T> {
  record: T
  key: number
  open: boolean
}

function Content() {
  const t = useT('catalog')
  const role = useSession((s) => s.info?.session?.role)
  const currency = useCatalogCurrency()
  const { catalog, history, error, load, reload } = useCatalog()
  const canEdit = hasRole(role, 'engineer')
  const isAdmin = hasRole(role, 'admin')

  const [tab, setTab] = useState<CatalogTab>(() => TABS.find((x) => x === queryParam('tab')) ?? 'models')
  const [query, setQuery] = useState('')
  const [turbine, setTurbine] = useState<Editing<TurbineModel> | null>(null)
  const [base, setBase] = useState<Editing<TurbineBase> | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const nextKey = useRef(0)

  useEffect(() => {
    load()
  }, [load])

  const turbines = useMemo(() => (catalog?.turbines ?? []).filter((m) => matches(query, m.name, m.material, m.id)), [catalog, query])
  const bases = useMemo(() => (catalog?.bases ?? []).filter((b) => matches(query, b.name, b.note)), [catalog, query])
  const names = useMemo(() => new Map([...(catalog?.turbines ?? []), ...(catalog?.bases ?? [])].map((x) => [x.id, x.name])), [catalog])

  const modalOpen = (turbine?.open ?? false) || (base?.open ?? false)
  const openTurbine = (record: TurbineModel) => setTurbine({ record, key: ++nextKey.current, open: true })
  const openBase = (record: TurbineBase) => setBase({ record, key: ++nextKey.current, open: true })
  const changeTab = (next: CatalogTab) => {
    setTab(next)
    setQueryParam('tab', next)
  }
  const createsBase = tab === 'bases' && isAdmin
  const create = () => {
    if (modalOpen) return
    if (createsBase) openBase(newBase())
    else if (canEdit) openTurbine(newTurbine(t('defaultMaterial')))
  }
  const focusSearch = () => {
    if (modalOpen) return
    if (tab === 'history') changeTab('models')
    // After the tab change has rendered the search box.
    requestAnimationFrame(() => searchRef.current?.focus())
  }

  const actions = useRef({ create, focusSearch })
  actions.current = { create, focusSearch }
  useShortcuts(
    [
      ...(canEdit ? [{ id: 'catalog-new', keys: 'n', group: 'general' as const, label: createsBase ? t('newBase') : t('newModel'), run: () => actions.current.create() }] : []),
      { id: 'catalog-search', keys: '/', group: 'general', label: t('scSearch'), palette: false, run: () => actions.current.focusSearch() },
      // Radix closes the panel on Escape itself; listed so the help dialog shows it.
      { id: 'catalog-close', keys: 'escape', group: 'general', label: t('scCloseDetail'), palette: false, passive: true, run: () => undefined },
    ],
    [t, canEdit, createsBase],
  )

  const newButton =
    createsBase || canEdit ? (
      <Tip label={createsBase ? t('newBase') : t('newModel')} keys="n">
        <Button onClick={create} data-testid={createsBase ? 'catalog-new-base' : 'catalog-new-model'}>
          <PlusIcon />
          {createsBase ? t('newBase') : t('newModel')}
        </Button>
      </Tip>
    ) : null

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <TabsList>
        <TabsTrigger value="models">
          {t('tabModels')}
          {catalog && <span className="text-xs text-muted-foreground tabular-nums">{catalog.turbines.length}</span>}
        </TabsTrigger>
        <TabsTrigger value="bases">
          {t('tabBases')}
          {catalog && <span className="text-xs text-muted-foreground tabular-nums">{catalog.bases.length}</span>}
        </TabsTrigger>
        <TabsTrigger value="history">{t('tabHistory')}</TabsTrigger>
      </TabsList>
      {tab !== 'history' && (
        <InputGroup className="w-full sm:w-72">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            type="search"
            value={query}
            placeholder={tab === 'bases' ? t('searchBases') : t('searchModels')}
            aria-label={tab === 'bases' ? t('searchBases') : t('searchModels')}
            autoComplete="off"
            data-testid="catalog-search"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              if (query) setQuery('')
              else e.currentTarget.blur()
            }}
          />
          {!query && (
            <InputGroupAddon align="inline-end">
              <Keys keys="/" />
            </InputGroupAddon>
          )}
        </InputGroup>
      )}
    </div>
  )

  const noMatches = (
    <EmptyState icon={SearchXIcon} title={t('noMatchesTitle', { query: query.trim() })} description={t('noMatchesText')}>
      <Button variant="outline" onClick={() => setQuery('')}>
        {t('clearSearch')}
      </Button>
    </EmptyState>
  )

  return (
    <Tabs value={tab} onValueChange={(v) => changeTab(v as CatalogTab)} className="h-full flex-col gap-0" data-testid="catalog-screen">
      <Page title={t('title')} description={t('description')} actions={newButton} toolbar={toolbar} width="wide">
        {!catalog && error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : !catalog ? (
          <LoadingState label={t('loading')} />
        ) : (
          <>
            <TabsContent value="models" className="flex flex-col gap-4">
              {catalog.turbines.length === 0 ? (
                <EmptyState icon={LibraryIcon} title={t('modelsEmptyTitle')} description={t('modelsEmptyText')}>
                  {canEdit && (
                    <Button onClick={create}>
                      <PlusIcon />
                      {t('newModel')}
                    </Button>
                  )}
                </EmptyState>
              ) : turbines.length === 0 ? (
                noMatches
              ) : (
                <TurbineTable turbines={turbines} currency={currency} selectedId={turbine?.open ? turbine.record.id : null} onOpen={openTurbine} />
              )}
              {!canEdit && <p className="text-xs text-muted-foreground">{t('readOnlyNote')}</p>}
            </TabsContent>
            <TabsContent value="bases" className="flex flex-col gap-4">
              <p className="text-sm leading-snug text-muted-foreground">{t('basesHint')}</p>
              {catalog.bases.length > 0 && bases.length === 0 ? (
                noMatches
              ) : (
                <BasesTable bases={bases} currency={currency} onEdit={isAdmin ? openBase : undefined}>
                  {isAdmin && (
                    <Button onClick={create}>
                      <PlusIcon />
                      {t('newBase')}
                    </Button>
                  )}
                </BasesTable>
              )}
              {!isAdmin && <p className="text-xs text-muted-foreground">{t('basesAdminOnly')}</p>}
            </TabsContent>
            <TabsContent value="history" className="flex flex-col gap-4">
              <p className="text-sm leading-snug text-muted-foreground">{t('historyHint')}</p>
              <HistoryTable changes={history} names={names} />
            </TabsContent>
          </>
        )}
      </Page>
      {turbine && <TurbineSheet key={turbine.key} initial={turbine.record} open={turbine.open} onClose={() => setTurbine((x) => x && { ...x, open: false })} />}
      {base && <BaseDialog key={base.key} initial={base.record} open={base.open} onClose={() => setBase((x) => x && { ...x, open: false })} />}
    </Tabs>
  )
}

export default function CatalogScreen() {
  return (
    <AppShell section="catalog">
      <Content />
    </AppShell>
  )
}
