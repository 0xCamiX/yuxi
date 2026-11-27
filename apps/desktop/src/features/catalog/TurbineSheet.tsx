// Detail panel of one turbine model: datasheet, flow curve, coefficients, the
// bases that fit it and its change history. Everyone can read it; engineers
// edit the technical data and only an admin changes the price or withdraws the
// product (the core checks each permission again).
//
// Saving is explicit: every save is validated and written to the catalog's
// audit trail, and a half-typed curve must never reach a simulation.

import { useMemo, useRef, useState } from 'react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Pill, Spinner, Tip } from '@yuxi/ui/components/fields'
import { useLocale, useT } from '@yuxi/ui/i18n'
import { formatDate, hasRole } from '@yuxi/ui/lib/format'
import type { TurbineModel } from '@yuxi/ui/lib/types'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { confirm } from '@/components/shell'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { useUnsavedChanges } from '@/lib/save-queue'
import { useShortcuts } from '@/lib/shortcuts'
import { useCatalog } from '@/stores/catalog'
import { useSession } from '@/stores/session'
import { useCatalogCurrency } from './Bases'
import { HistoryList } from './HistoryViews'
import { hasDuplicateWind, sortCurve } from './model'
import { CurveTab, DatasheetTab, FittingBases, ParametersTab, type TabProps } from './TurbineForm'

type SheetTab = 'datasheet' | 'curve' | 'parameters' | 'bases' | 'history'

export function TurbineSheet({ initial, open, onClose }: { initial: TurbineModel; open: boolean; onClose: () => void }) {
  const t = useT('catalog')
  const tc = useT('common')
  const locale = useLocale()
  const role = useSession((s) => s.info?.session?.role)
  const currency = useCatalogCurrency()
  const bases = useCatalog((s) => s.catalog?.bases)
  const history = useCatalog((s) => s.history)
  const reload = useCatalog((s) => s.reload)
  const canEdit = hasRole(role, 'engineer')
  const isAdmin = hasRole(role, 'admin')

  const [original, setOriginal] = useState(initial)
  const [draft, setDraft] = useState(initial)
  const [tab, setTab] = useState<SheetTab>('datasheet')
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<TurbineModel>) => setDraft((d) => ({ ...d, ...patch }))

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(original), [draft, original])
  const isNew = draft.id === ''
  const nameMissing = draft.name.trim() === ''
  const problem = nameMissing ? t('errorNameRequired') : draft.curve.length < 2 ? t('curveNeedsTwo') : hasDuplicateWind(draft.curve) ? t('errorDuplicateWind') : null
  const ownHistory = useMemo(() => history.filter((c) => c.entity === 'turbine' && c.entityId === draft.id), [history, draft.id])

  const save = async () => {
    if (!canEdit || !dirty || problem || busy) return
    setBusy(true)
    const turbine: TurbineModel = { ...draft, name: draft.name.trim(), material: draft.material.trim(), curve: sortCurve(draft.curve) }
    const saved = await attempt(() => call('turbine_save', { turbine }), { success: t('modelSaved') })
    if (saved) {
      setOriginal(saved)
      setDraft(saved)
      await reload()
    }
    setBusy(false)
  }

  // Ctrl/Cmd+S saves the datasheet; leaving the page with unsaved changes asks first.
  useUnsavedChanges(canEdit && dirty, save)

  const requestClose = async () => {
    if (busy) return
    if (dirty && !(await confirm({ title: t('discardTitle'), description: t('discardText'), confirmLabel: t('discard'), destructive: true }))) return
    onClose()
  }

  // The shortcut is registered once; it always runs the latest closure.
  const actions = useRef({ save })
  actions.current = { save }
  useShortcuts(
    open && canEdit ? [{ id: 'catalog-save-model', keys: 'mod+enter', group: 'general', label: t('scSaveModel'), palette: false, run: () => actions.current.save() }] : [],
    [open, canEdit, t],
  )

  const tabProps: TabProps = { draft, set, canEdit, isAdmin, currency }
  return (
    <Sheet open={open} onOpenChange={(next) => !next && requestClose()}>
      <SheetContent data-testid="turbine-sheet" className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="gap-1.5 border-b pr-12">
          <SheetTitle className="flex flex-wrap items-center gap-2">
            {draft.name.trim() || t('newModel')}
            {draft.curveProvisional && <Pill tone="warning">{t('provisional')}</Pill>}
            {!draft.active && <Pill>{t('withdrawn')}</Pill>}
          </SheetTitle>
          <SheetDescription>{isNew ? t('newModelHint') : t('curveVersionLine', { version: original.curveVersion || '—', date: formatDate(original.curveDate, locale) })}</SheetDescription>
        </SheetHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as SheetTab)} className="min-h-0 flex-1 flex-col gap-0">
          <div className="shrink-0 overflow-x-auto border-b px-4 py-2">
            <TabsList className="w-full min-w-fit">
              <TabsTrigger value="datasheet">{t('tabDatasheet')}</TabsTrigger>
              <TabsTrigger value="curve">{t('tabCurve')}</TabsTrigger>
              <TabsTrigger value="parameters">{t('tabParameters')}</TabsTrigger>
              <TabsTrigger value="bases">{t('tabBases')}</TabsTrigger>
              <TabsTrigger value="history" disabled={isNew}>
                {t('tabHistory')}
              </TabsTrigger>
            </TabsList>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <TabsContent value="datasheet">
              <DatasheetTab {...tabProps} nameMissing={nameMissing && (dirty || !isNew)} />
            </TabsContent>
            <TabsContent value="curve">
              <CurveTab {...tabProps} />
            </TabsContent>
            <TabsContent value="parameters">
              <ParametersTab {...tabProps} />
            </TabsContent>
            <TabsContent value="bases">
              <FittingBases bases={bases ?? []} throatCm={draft.throatCm} currency={currency} />
            </TabsContent>
            <TabsContent value="history">
              <HistoryList changes={ownHistory} />
            </TabsContent>
          </div>
        </Tabs>

        <SheetFooter className="flex-row flex-wrap items-center justify-end gap-2 border-t">
          <div className="mr-auto min-w-0 text-xs leading-snug" aria-live="polite">
            {!canEdit ? (
              <span className="text-muted-foreground">{t('readOnlyNote')}</span>
            ) : dirty && problem ? (
              <span className="text-destructive">{problem}</span>
            ) : dirty ? (
              <Pill tone="warning">{tc('unsaved')}</Pill>
            ) : null}
          </div>
          <Button variant="outline" onClick={requestClose} disabled={busy}>
            {tc('close')}
          </Button>
          {canEdit && (
            <Tip label={t('scSaveModel')} keys="mod+enter">
              <Button onClick={save} disabled={busy || !dirty || problem !== null} data-testid="turbine-save">
                {busy && <Spinner />}
                {tc('save')}
              </Button>
            </Tip>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
