// AI usage: tokens and cost of every call to Claude, by month and by project.
// Only the admin sees the organization's total spend. Costs are always in US
// dollars, the currency the API is billed in.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { cn } from 'cn'
import { ReceiptTextIcon, RefreshCwIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, ErrorState, LoadingState, Notice, Section, Spinner, Stat } from '@yuxi/ui/components/fields'
import { useLocale, useMessage, useT } from '@yuxi/ui/i18n'
import { monthName } from '@yuxi/ui/lib/format'
import type { UsageSummary } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { AppShell, Page, RequireRole } from '@/components/shell'
import { call } from '@/lib/api'
import { navigate, routes } from '@/lib/routes'
import { useShortcuts } from '@/lib/shortcuts'
import { useSession } from '@/stores/session'
import { MonthChart } from './MonthChart'
import { ALL, RecordsTable } from './RecordsTable'

function currentMonth(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function Content() {
  const t = useT('usage')
  const say = useMessage()
  const f = useUnits()
  const locale = useLocale()
  const aiModels = useSession((s) => s.lists?.aiModels)
  const credentialReady = useSession((s) => s.info?.aiCredential.configured ?? false)
  const [data, setData] = useState<UsageSummary | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [project, setProject] = useState(ALL)
  const recordsRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await call('usage_get', {}))
      setError(null)
    } catch (e) {
      setError(e)
    }
    setLoading(false)
  }, [])
  useEffect(() => {
    load()
  }, [load])

  useShortcuts([{ id: 'usage-refresh', keys: '', group: 'general', label: t('refresh'), run: () => void load() }], [t, load])

  /** `2026-11` -> `November 2026`. */
  const monthLabel = useCallback(
    (key: string) => {
      const [year, month] = key.split('-')
      const index = Number(month)
      return index >= 1 && index <= 12 ? t('monthYear', { month: monthName(index, locale), year }) : key
    },
    [t, locale],
  )

  // Totals come from the monthly summary, which covers the whole history; the call log is capped.
  const summary = useMemo(() => {
    if (!data) return null
    const months = [...data.byMonth].sort((a, b) => b.month.localeCompare(a.month))
    const sum = (pick: (m: (typeof months)[number]) => number) => months.reduce((s, m) => s + pick(m), 0)
    const names = new Map(data.byProject.map((p) => [p.projectId, p.name]))
    return {
      months,
      thisMonth: months.find((m) => m.month === currentMonth()),
      first: months.at(-1)?.month ?? null,
      cost: sum((m) => m.costUsd),
      calls: sum((m) => m.calls),
      input: sum((m) => m.inputTokens),
      output: sum((m) => m.outputTokens),
      projects: [...data.byProject].sort((a, b) => b.costUsd - a.costUsd),
      names,
    }
  }, [data])

  const projectName = useCallback((id: string) => summary?.names.get(id) ?? t('deletedProjectId', { id: id.slice(0, 8) }), [summary, t])
  const modelName = useCallback((id: string) => aiModels?.find((m) => m.id === id)?.name ?? id, [aiModels])
  const calls = (n: number) => t.n('calls', n, { count: f.num(n) })
  const showProject = (id: string) => {
    setProject(id)
    recordsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <Page
      title={t('title')}
      description={t('description')}
      width="wide"
      actions={
        <Button variant="outline" onClick={load} disabled={loading} data-testid="usage-refresh">
          {loading ? <Spinner /> : <RefreshCwIcon />}
          {t('refresh')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4" data-testid="usage-screen">
        {!data && error ? (
          <ErrorState error={error} onRetry={load} />
        ) : !data || !summary ? (
          <LoadingState label={t('loading')} />
        ) : summary.calls === 0 && data.records.length === 0 ? (
          <EmptyState icon={ReceiptTextIcon} title={t('emptyTitle')} description={credentialReady ? t('emptyText') : t('emptyTextNoCredential')}>
            {!credentialReady && (
              <Button variant="outline" onClick={() => navigate(routes.settings('ai'))}>
                {t('configureAi')}
              </Button>
            )}
          </EmptyState>
        ) : (
          // While refreshing, the previous figures stay in place, dimmed.
          <div className={cn('flex flex-col gap-4 transition-opacity', loading && 'opacity-60')}>
            {error !== null && <Notice tone="danger">{say(error)}</Notice>}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label={t('statThisMonth')} value={f.money(summary.thisMonth?.costUsd ?? 0, 'USD')} hint={`${monthLabel(currentMonth())} · ${calls(summary.thisMonth?.calls ?? 0)}`} />
              <Stat label={t('statTotal')} value={f.money(summary.cost, 'USD')} hint={summary.first ? t('statSince', { month: monthLabel(summary.first) }) : undefined} />
              <Stat label={t('statCalls')} value={f.num(summary.calls)} hint={summary.calls > 0 ? t('statPerCall', { cost: f.money(summary.cost / summary.calls, 'USD') }) : undefined} />
              <Stat label={t('statTokens')} value={f.num(summary.input + summary.output)} hint={t('statTokensSplit', { input: f.num(summary.input), output: f.num(summary.output) })} />
            </div>

            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <Section title={t('byMonth')} description={summary.months.length > 12 ? t('byMonthHint') : undefined} flush className="overflow-hidden">
                <div className="px-4 pb-3">
                  <MonthChart months={summary.months} label={monthLabel} />
                </div>
                <div className="border-t">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-4">{t('colMonth')}</TableHead>
                        <TableHead className="text-right">{t('colCalls')}</TableHead>
                        <TableHead className="text-right">{t('colInputTokens')}</TableHead>
                        <TableHead className="text-right">{t('colOutputTokens')}</TableHead>
                        <TableHead className="pr-4 text-right">{t('colCost')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {summary.months.map((m) => (
                        <TableRow key={m.month}>
                          <TableCell className="pl-4">{monthLabel(m.month)}</TableCell>
                          <TableCell className="text-right tabular-nums">{f.num(m.calls)}</TableCell>
                          <TableCell className="text-right tabular-nums">{f.num(m.inputTokens)}</TableCell>
                          <TableCell className="text-right tabular-nums">{f.num(m.outputTokens)}</TableCell>
                          <TableCell className="pr-4 text-right font-medium tabular-nums">{f.money(m.costUsd, 'USD')}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </Section>

              <Section title={t('byProject')} description={t('byProjectHint')} flush className="overflow-hidden">
                <div className="border-t">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-4">{t('colProject')}</TableHead>
                        <TableHead className="text-right">{t('colCalls')}</TableHead>
                        <TableHead className="pr-4 text-right">{t('colCost')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {summary.projects.map((p) => (
                        <TableRow key={p.projectId} data-state={p.projectId === project ? 'selected' : undefined}>
                          <TableCell className="max-w-64 pl-4">
                            <button type="button" title={t('showProjectCalls')} className="block max-w-full truncate rounded-sm text-left outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50" onClick={() => showProject(p.projectId)}>
                              {p.name ?? <span className="text-muted-foreground italic">{t('deletedProject')}</span>}
                            </button>
                            {p.name === null && <div className="truncate font-mono text-xs text-muted-foreground">{p.projectId}</div>}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{f.num(p.calls)}</TableCell>
                          <TableCell className="pr-4 text-right font-medium tabular-nums">{f.money(p.costUsd, 'USD')}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </Section>
            </div>

            {summary.calls > data.records.length && <Notice tone="neutral">{t('recordsCapped', { shown: f.num(data.records.length), total: f.num(summary.calls) })}</Notice>}
            <div ref={recordsRef} className="scroll-mt-4">
              <RecordsTable records={data.records} projects={summary.projects.map((p) => p.projectId)} project={project} onProject={setProject} projectName={projectName} modelName={modelName} />
            </div>
            <p className="text-xs leading-snug text-muted-foreground">{t('footnote')}</p>
          </div>
        )}
      </div>
    </Page>
  )
}

export default function UsageScreen() {
  return (
    <AppShell section="usage">
      <RequireRole minimum="admin">
        <Content />
      </RequireRole>
    </AppShell>
  )
}
