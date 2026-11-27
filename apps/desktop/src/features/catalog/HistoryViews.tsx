// The catalog's audit trail: a table for the whole catalog and a compact list
// for one record inside its detail panel.

import { HistoryIcon } from 'lucide-react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, Pill } from '@yuxi/ui/components/fields'
import { useLocale, useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import type { CatalogChange } from '@yuxi/ui/lib/types'
import { useChangeDescriber, type ChangeSummary } from './history'

function ChangeDetail({ summary }: { summary: ChangeSummary }) {
  const t = useT('catalog')
  if (summary.createdName !== null) return <span>{summary.createdName ? t('historyCreated', { name: summary.createdName }) : t('historyCreatedUnnamed')}</span>
  if (summary.lines.length === 0) return <span className="text-muted-foreground">{t('historyNoDetail')}</span>
  return (
    <>
      {summary.lines.map((line, i) => (
        <div key={i}>
          <span className="text-muted-foreground">{line.label}:</span> {line.before} <span aria-hidden>→</span>
          <span className="sr-only">{t('historyChangedTo')}</span> {line.after}
        </div>
      ))}
    </>
  )
}

function ActionPill({ change }: { change: CatalogChange }) {
  const t = useT('catalog')
  return <Pill tone={change.action === 'created' ? 'success' : 'neutral'}>{t.dyn(`action.${change.action}`)}</Pill>
}

/** Every change, newest first. `names` resolves a record id to its current name. */
export function HistoryTable({ changes, names }: { changes: CatalogChange[]; names: Map<string, string> }) {
  const t = useT('catalog')
  const tc = useT('common')
  const locale = useLocale()
  const describe = useChangeDescriber()
  if (changes.length === 0) return <EmptyState icon={HistoryIcon} title={t('historyEmptyTitle')} description={t('historyEmptyText')} />
  return (
    <div className="rounded-xl border bg-card" data-testid="catalog-history">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{tc('date')}</TableHead>
            <TableHead>{t('historyUser')}</TableHead>
            <TableHead>{t('historyRecord')}</TableHead>
            <TableHead>{t('historyAction')}</TableHead>
            <TableHead className="pr-4">{t('historyWhat')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {changes.map((change) => (
            <TableRow key={change.id} className="align-top">
              <TableCell className="pl-4 align-top text-muted-foreground">{formatDate(change.date, locale, true)}</TableCell>
              <TableCell className="align-top">{change.user}</TableCell>
              <TableCell className="align-top">
                <div>{names.get(change.entityId) ?? (typeof change.after?.name === 'string' ? change.after.name : change.entityId)}</div>
                <div className="text-xs text-muted-foreground">{t.dyn(`entity.${change.entity}`)}</div>
              </TableCell>
              <TableCell className="align-top">
                <ActionPill change={change} />
              </TableCell>
              <TableCell className="min-w-64 pr-4 align-top whitespace-normal">
                <ChangeDetail summary={describe(change)} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

/** The changes of one record, for its detail panel. */
export function HistoryList({ changes }: { changes: CatalogChange[] }) {
  const t = useT('catalog')
  const locale = useLocale()
  const describe = useChangeDescriber()
  if (changes.length === 0) return <EmptyState icon={HistoryIcon} title={t('historyRecordEmptyTitle')} description={t('historyRecordEmptyText')} />
  return (
    <ol className="flex flex-col divide-y rounded-lg border">
      {changes.map((change) => (
        <li key={change.id} className="flex flex-col gap-1 px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {formatDate(change.date, locale, true)} · {change.user}
            </span>
            <ActionPill change={change} />
          </div>
          <div className="text-sm leading-snug">
            <ChangeDetail summary={describe(change)} />
          </div>
        </li>
      ))}
    </ol>
  )
}
