// The call log: one row per billed request, filterable by project and stage,
// exportable as CSV. Shown in batches so a long history stays responsive.

import { useMemo, useState } from 'react'
import { DownloadIcon, FilterXIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, Section, SelectField } from '@yuxi/ui/components/fields'
import { useLocale, useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import type { ApiUsage } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { downloadCsv, toCsv } from './csv'

/** Filter value that matches every project or stage. */
export const ALL = '*'
const BATCH = 200
const STAGES: ApiUsage['stage'][] = ['photo_analysis', 'fusion']

export function RecordsTable({ records, projects, project, onProject, projectName, modelName }: {
  records: ApiUsage[]
  /** Project ids that appear in the usage history, for the filter. */
  projects: string[]
  project: string
  onProject: (id: string) => void
  projectName: (id: string) => string
  modelName: (id: string) => string
}) {
  const t = useT('usage')
  const tc = useT('common')
  const f = useUnits()
  const locale = useLocale()
  const [stage, setStage] = useState<string>(ALL)
  const [visible, setVisible] = useState(BATCH)

  const filtered = useMemo(() => records.filter((r) => (project === ALL || r.projectId === project) && (stage === ALL || r.stage === stage)), [records, project, stage])
  const filtering = project !== ALL || stage !== ALL
  const clear = () => {
    onProject(ALL)
    setStage(ALL)
  }

  const exportCsv = () => {
    const header = [tc('date'), t('csvProjectId'), t('colProject'), t('colModel'), t('colStage'), t('colInput'), t('colOutput'), t('csvCost'), t('colRequest'), t('colNote')]
    const rows = filtered.map((r) => [r.date, r.projectId, projectName(r.projectId), r.model, t.dyn(`stage.${r.stage}`), r.inputTokens, r.outputTokens, Number(r.costUsd.toFixed(6)), r.requestId, r.note])
    downloadCsv(`yuxi-ai-usage-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(header, rows, locale))
  }

  return (
    <Section
      title={t('recordsTitle')}
      description={t('recordsHint')}
      flush
      className="overflow-hidden"
      actions={
        <Button variant="outline" size="sm" onClick={exportCsv} disabled={filtered.length === 0} data-testid="usage-export">
          <DownloadIcon />
          {t('exportCsv')}
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-2 border-t px-4 py-2.5">
        <SelectField
          size="sm"
          className="w-56"
          aria-label={t('filterProject')}
          value={project}
          options={[{ value: ALL, label: t('allProjects') }, ...projects.map((id) => ({ value: id, label: projectName(id) }))]}
          onChange={(id) => {
            onProject(id)
            setVisible(BATCH)
          }}
        />
        <SelectField
          size="sm"
          className="w-44"
          aria-label={t('filterStage')}
          value={stage}
          options={[{ value: ALL, label: t('allStages') }, ...STAGES.map((s) => ({ value: s as string, label: t.dyn(`stage.${s}`) }))]}
          onChange={(s) => {
            setStage(s)
            setVisible(BATCH)
          }}
        />
        {filtering && (
          <Button variant="ghost" size="sm" onClick={clear}>
            <FilterXIcon />
            {t('clearFilters')}
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{filtering ? t('recordsCountFiltered', { shown: f.num(filtered.length), total: f.num(records.length) }) : t.n('calls', records.length, { count: f.num(records.length) })}</span>
      </div>

      {filtered.length === 0 ? (
        <div className="border-t p-4">
          <EmptyState title={t('recordsNoMatch')} className="border-none py-6">
            <Button variant="outline" size="sm" onClick={clear}>
              {t('clearFilters')}
            </Button>
          </EmptyState>
        </div>
      ) : (
        // The table's own scroll container gets a height, so the header row stays in view.
        <div className="border-t [&_[data-slot=table-container]]:max-h-[32rem] [&_[data-slot=table-container]]:overflow-y-auto" data-testid="usage-records">
          <Table>
            <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card">
              <TableRow>
                <TableHead className="pl-4">{tc('date')}</TableHead>
                <TableHead>{t('colProject')}</TableHead>
                <TableHead>{t('colModel')}</TableHead>
                <TableHead>{t('colStage')}</TableHead>
                <TableHead className="text-right">{t('colInput')}</TableHead>
                <TableHead className="text-right">{t('colOutput')}</TableHead>
                <TableHead className="text-right">{t('colCost')}</TableHead>
                <TableHead>{t('colRequest')}</TableHead>
                <TableHead className="pr-4">{t('colNote')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.slice(0, visible).map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="pl-4 text-muted-foreground">{formatDate(r.date, locale, true)}</TableCell>
                  <TableCell className="max-w-56 truncate">{projectName(r.projectId)}</TableCell>
                  <TableCell title={r.model}>{modelName(r.model)}</TableCell>
                  <TableCell>{t.dyn(`stage.${r.stage}`)}</TableCell>
                  <TableCell className="text-right tabular-nums">{f.num(r.inputTokens)}</TableCell>
                  <TableCell className="text-right tabular-nums">{f.num(r.outputTokens)}</TableCell>
                  <TableCell className="text-right tabular-nums" title={t('costExact', { cost: f.num(r.costUsd, 4) })}>
                    {f.money(r.costUsd, 'USD')}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{r.requestId || tc('emptyValue')}</TableCell>
                  <TableCell className="pr-4 text-muted-foreground">{r.note}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {filtered.length > visible && (
        <div className="flex items-center gap-3 border-t px-4 py-2.5">
          <Button variant="outline" size="sm" onClick={() => setVisible((v) => v + BATCH)}>
            {t('showMore', { count: f.num(Math.min(BATCH, filtered.length - visible)) })}
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums">{t('showing', { shown: f.num(visible), total: f.num(filtered.length) })}</span>
        </div>
      )}
    </Section>
  )
}
