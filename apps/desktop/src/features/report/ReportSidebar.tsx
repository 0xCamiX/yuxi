// Side column of the report step: what the PDF will contain, the reports
// already generated for this project and the figures it is based on.

import { CheckIcon, MinusIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableRow } from '@yuxi/ui/components/ui/table'
import { Notice, Pill, Section } from '@yuxi/ui/components/fields'
import { useLocale, useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import type { ReportData, ReportRecord } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { call, openFile } from '@/lib/api'
import { attempt } from '@/lib/notify'

export function ReportContents({ data, prices = true }: { data: ReportData | null; prices?: boolean }) {
  const t = useT('report')
  const goTo = useWorkspaceNav((s) => s.goTo)
  const withProposal = !!data?.proposal
  const items: [included: boolean, text: string][] = [
    [true, t('contentBuilding')],
    [(data?.thermalPhotos.length ?? 0) > 0, t('contentThermal')],
    [!!data?.air, t('contentAir')],
    [true, t('contentResults')],
    [true, t('contentRoof')],
    [!!data?.air, t('contentFootprint')],
    [withProposal, t('contentComparison')],
    [withProposal && (data?.proposal?.groups.length ?? 0) > 0, t(prices ? 'contentTurbines' : 'contentTurbinesNoPrices')],
    [withProposal && (data?.proposal?.inletLouvers.length ?? 0) > 0, t('contentLouvers')],
    [withProposal && (data?.proposal?.supplyFans.length ?? 0) > 0, t('contentSupplyFans')],
    [withProposal && (data?.proposal?.installedFans?.length ?? 0) > 0, t('contentInstalledFans')],
    [!!data?.proposal?.coating, t('contentCoating')],
    [!!data?.phases, t('contentPhases')],
    [true, t('contentBasis')],
    [true, t('contentWarnings')],
  ]
  return (
    <Section title={t('contentsTitle')}>
      <ul className="flex flex-col gap-1.5 text-sm">
        {items.map(([included, text]) => (
          <li key={text} className={cn('flex items-start gap-2', !included && 'text-muted-foreground')}>
            {included ? <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" /> : <MinusIcon className="mt-0.5 size-4 shrink-0" />}
            {text}
          </li>
        ))}
      </ul>
      {data?.proposal &&
        (() => {
          const { id, status } = data.proposal
          const final = data.project.proposals.find((p) => p.status === 'final')
          return (
            <Notice
              tone={status === 'final' ? 'success' : 'warning'}
              className="mt-3"
              action={
                status === 'final' ? undefined : (
                  <Button size="sm" variant="outline" onClick={() => goTo('proposal')}>
                    {t('reviewProposals')}
                  </Button>
                )
              }
            >
              <span data-testid="report-proposal-status">{status === 'final' ? t('finalNotice', { id }) : final ? t('draftNoticeOther', { id, final: final.id }) : t('draftNotice', { id })}</span>
            </Notice>
          )
        })()}
      {data && !data.proposal && (
        <Notice
          tone="warning"
          className="mt-3"
          action={
            <Button size="sm" variant="outline" onClick={() => goTo('proposal')}>
              {t('defineProposal')}
            </Button>
          }
        >
          {t('onlyCurrent')}
        </Notice>
      )}
      {data && !data.branding.companyName && <p className="mt-3 text-xs leading-snug text-muted-foreground">{t('brandingHint')}</p>}
    </Section>
  )
}

export function ReportHistory({ projectId, reports }: { projectId: string; reports: ReportRecord[] }) {
  const t = useT('report')
  const tc = useT('common')
  const locale = useLocale()
  const open = (file: string) => attempt(async () => openFile((await call('report_path', { projectId, file })).path))
  return (
    <Section title={t('historyTitle')} flush={reports.length > 0}>
      {reports.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('historyEmpty')}</p>
      ) : (
        <Table data-testid="report-history">
          <TableBody>
            {reports.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="pl-4 whitespace-normal">
                  {formatDate(r.createdAt, locale, true)}
                  <span className="block text-xs text-muted-foreground">{t('historyMeta', { author: r.author, app: r.appVersion, engine: r.engineVersion })}</span>
                </TableCell>
                <TableCell className="pr-4 text-right">
                  <Button size="sm" variant="outline" onClick={() => open(r.file)}>
                    {tc('open')}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  )
}

export function ReportSummary({ data }: { data: ReportData }) {
  const t = useT('report')
  const f = useUnits()
  return (
    <Section title={t('summaryTitle')}>
      <div className="flex flex-wrap gap-1.5">
        <Pill>{t('summaryModel', { version: data.modelVersion.version })}</Pill>
        <Pill>{t.n('summaryPhotos', data.photos.length)}</Pill>
        <Pill>{f.volume(data.geometry.occupiedVolumeM3)}</Pill>
        <Pill>{t('summaryTarget', { target: f.num(data.simulation.targetAch, 1) })}</Pill>
      </div>
    </Section>
  )
}
