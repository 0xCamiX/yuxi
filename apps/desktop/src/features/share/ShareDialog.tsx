// Sharing a project with a link: what the link will show, the choices of the
// advisor (expiry, PIN, prices, the other proposals, the PDF) and the links
// already published, each of which can be copied, replaced with the project
// as it is now, or revoked.

import { useCallback, useEffect, useState } from 'react'
import { CopyIcon, ExternalLinkIcon, RefreshCwIcon, Share2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Input } from '@yuxi/ui/components/ui/input'
import { Field, FieldGrid, IconButton, LoadingState, Notice, Pill, SelectField, Spinner, SwitchField, TextField, Tip, type Tone } from '@yuxi/ui/components/fields'
import { LOCALE_NAMES, LOCALES, useLocale, useT } from '@yuxi/ui/i18n'
import { formatDate, hasRole } from '@yuxi/ui/lib/format'
import { reportHasPrices, type Locale, type ReportRecord, type ShareLink, type ShareOptions, type ShareStatus } from '@yuxi/ui/lib/types'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { confirm } from '@/components/shell'
import { call, openShareLink } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { navigate, routes } from '@/lib/routes'
import { useSession } from '@/stores/session'

const EXPIRY_DAYS = [7, 15, 30, 60, 90, 180]
const DEFAULT_EXPIRY_DAYS = 30
const STATUS_TONE: Record<ShareStatus, Tone> = { active: 'success', expired: 'warning', revoked: 'neutral' }
const isPin = (text: string) => /^\d{4,8}$/.test(text)

export function ShareDialog({ open, onOpenChange, projectId, proposal, proposals, reports, capture }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  /** The proposal the link will show (the open one), or null for the building as it is today. */
  proposal: { id: string; title: string } | null
  /** How many proposals the project has: with two or more they can be compared in the link. */
  proposals: number
  reports: ReportRecord[]
  /** JPEG data URL of the 3D view, for the preview of the link; undefined when it cannot be captured. */
  capture: () => string | undefined
}) {
  const t = useT('share')
  const tc = useT('common')
  const locale = useLocale()
  const isAdmin = hasRole(useSession((s) => s.info?.session?.role), 'admin')
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [links, setLinks] = useState<ShareLink[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [days, setDays] = useState(DEFAULT_EXPIRY_DAYS)
  const [pin, setPin] = useState('')
  const [pageLocale, setPageLocale] = useState<Locale>(locale)
  const [includePrices, setIncludePrices] = useState(false)
  const [includeOptions, setIncludeOptions] = useState(proposals > 1)
  const [includeReport, setIncludeReport] = useState(reports.length > 0)

  const reload = useCallback(async () => {
    const [status, list] = await Promise.all([attempt(() => call('share_status')), attempt(() => call('shares_list', { projectId }))])
    setConfigured(status?.configured ?? false)
    setLinks(list ?? [])
  }, [projectId])
  useEffect(() => {
    if (!open) return
    setLinks(null)
    setConfigured(null)
    setPin('')
    reload()
  }, [open, reload])

  const pinProblem = pin !== '' && !isPin(pin)
  const options = (): ShareOptions => ({
    expiresInDays: days,
    pin: pin === '' ? null : pin,
    includePrices,
    includeOptions: includeOptions && proposals > 1,
    includeReport: includeReport && !!lastReport,
    locale: pageLocale,
  })
  const copy = async (url: string, message: string, hint?: string) => {
    try {
      await navigator.clipboard.writeText(url)
      notify.success(message, hint)
    } catch {
      // No clipboard access: the address is on screen to be copied by hand.
      notify.success(message)
    }
  }

  const publish = async () => {
    if (busy || pinProblem) return
    setBusy('publish')
    const link = await attempt(() => call('share_publish', { projectId, options: options(), previewJpeg: capture() ?? null }))
    if (link) {
      await copy(link.url, t('published'), t('publishedHint'))
      await reload()
    }
    setBusy(null)
  }
  const update = async (link: ShareLink) => {
    if (busy || pinProblem) return
    setBusy(link.id)
    if (await attempt(() => call('share_update', { shareId: link.id, options: options(), previewJpeg: capture() ?? null }), { success: t('updated') })) await reload()
    setBusy(null)
  }
  const revoke = async (link: ShareLink) => {
    if (busy) return
    if (!(await confirm({ title: t('revokeTitle'), description: t('revokeText'), confirmLabel: t('revokeConfirm'), destructive: true }))) return
    setBusy(link.id)
    if (await attempt(() => call('share_revoke', { id: link.id }), { success: t('revoked') })) await reload()
    setBusy(null)
  }

  // The PDF attached shows prices as the page does: the last report made that way.
  const lastReport = reports.find((r) => reportHasPrices(r) === includePrices)
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="share-dialog">
        <DialogHeader>
          <DialogTitle>{t('dialogTitle')}</DialogTitle>
          <DialogDescription>{t('dialogText')}</DialogDescription>
        </DialogHeader>

        {configured === null ? (
          <LoadingState label={t('linksLoading')} />
        ) : !configured ? (
          <Notice
            tone="warning"
            title={t('notConfiguredTitle')}
            action={
              isAdmin ? (
                <Button variant="outline" size="sm" onClick={() => navigate(routes.settings('sharing'))} data-testid="share-open-settings">
                  {t('openSettings')}
                </Button>
              ) : undefined
            }
          >
            {t('notConfigured')}
          </Notice>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5 rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
              <span className="text-xs font-medium text-muted-foreground">{t('whatIsShared')}</span>
              <span className="font-medium" data-testid="share-what">
                {proposal ? t('sharedProposal', proposal) : t('sharedNoProposal')}
              </span>
              <span className="text-xs leading-snug text-muted-foreground">{t('sharedPrivacy')}</span>
            </div>

            <FieldGrid columns={3}>
              <Field label={t('expiry')}>
                <SelectField value={days} options={EXPIRY_DAYS.map((d) => ({ value: d, label: t.n('expiryDays', d) }))} onChange={setDays} />
              </Field>
              <Field label={t('language')}>
                <SelectField value={pageLocale} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))} onChange={setPageLocale} />
              </Field>
              <Field label={t('pin')} error={pinProblem ? t('pinInvalid') : undefined}>
                <TextField value={pin} onChange={(v) => setPin(v.replace(/\D/g, '').slice(0, 8))} placeholder={t('pinPlaceholder')} inputMode="numeric" data-testid="share-pin-field" />
              </Field>
            </FieldGrid>
            {pin !== '' && !pinProblem && <p className="-mt-3 text-xs leading-snug text-muted-foreground">{t('pinHint')}</p>}

            <div className="flex flex-col gap-3">
              <SwitchField checked={includePrices} onChange={setIncludePrices} label={t('includePrices')} description={t('includePricesHint')} />
              <SwitchField checked={includeOptions && proposals > 1} onChange={setIncludeOptions} disabled={proposals < 2} label={t('includeOptions')} description={proposals > 1 ? t('includeOptionsHint') : t('includeOptionsNone')} />
              <SwitchField
                checked={includeReport && !!lastReport}
                onChange={setIncludeReport}
                disabled={!lastReport}
                label={t('includeReport')}
                description={lastReport ? t(includePrices ? 'includeReportHint' : 'includeReportHintNoPrices', { date: formatDate(lastReport.createdAt, locale, true) }) : reports.length > 0 && !includePrices ? t('includeReportNoneNoPrices') : t('includeReportNone')}
              />
            </div>

            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{t('linksTitle')}</h3>
              {links === null ? (
                <LoadingState label={t('linksLoading')} />
              ) : links.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('linksEmpty')}</p>
              ) : (
                <ul className="flex flex-col gap-2" data-testid="share-links">
                  {links.map((link) => {
                    const live = link.status === 'active'
                    return (
                      <li key={link.id} className="flex flex-col gap-2 rounded-lg border bg-card p-3" data-testid="share-link" data-status={link.status}>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                          <Pill tone={STATUS_TONE[link.status]}>{t(link.status === 'active' ? 'statusActive' : link.status === 'expired' ? 'statusExpired' : 'statusRevoked')}</Pill>
                          <span className="font-medium">{link.proposalId ? t('linkProposal', { id: link.proposalId }) : t('linkToday')}</span>
                          {link.hasPin && <Pill>{t('linkWithPin')}</Pill>}
                          <span className="text-xs text-muted-foreground">{t('linkMeta', { author: link.createdBy, date: formatDate(link.updatedAt, locale, true) })}</span>
                        </div>
                        {link.status !== 'revoked' && (
                          <div className="flex items-center gap-1">
                            <Input readOnly value={link.url} aria-label={t('copy')} className="h-8 flex-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} data-testid="share-link-url" />
                            <IconButton icon={CopyIcon} label={t('copy')} onClick={() => void copy(link.url, t('copied'))} data-testid="share-link-copy" />
                            <IconButton icon={ExternalLinkIcon} label={t('open')} onClick={() => void attempt(() => openShareLink(link.url))} />
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs leading-snug text-muted-foreground" data-testid="share-link-activity">
                            {[
                              link.status === 'revoked' ? null : t(link.status === 'expired' ? 'linkExpired' : 'linkExpires', { date: formatDate(link.expiresAt, locale) }),
                              link.views === null ? null : link.views === 0 ? t('linkNeverViewed') : t.n('linkViews', link.views),
                              link.views && link.lastViewedAt ? t('linkLastViewed', { date: formatDate(link.lastViewedAt, locale, true) }) : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          {link.status !== 'revoked' && (
                            <div className="flex items-center gap-1.5">
                              <Tip label={t('updateHint')}>
                                <Button variant="outline" size="sm" disabled={busy !== null || pinProblem || !live} onClick={() => void update(link)} data-testid="share-link-update">
                                  {busy === link.id ? <Spinner /> : <RefreshCwIcon />}
                                  {t('update')}
                                </Button>
                              </Tip>
                              <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={busy !== null} onClick={() => void revoke(link)} data-testid="share-link-revoke">
                                {t('revoke')}
                              </Button>
                            </div>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy !== null}>
            {tc('close')}
          </Button>
          {configured && (
            <Button onClick={() => void publish()} disabled={busy !== null || pinProblem} data-testid="share-publish">
              {busy === 'publish' ? <Spinner /> : <Share2Icon />}
              {busy === 'publish' ? t('publishing') : t('publish')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
