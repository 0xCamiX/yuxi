// A small mock of the report's first page, so the effect of the logo, the
// names and the accent colour is visible before generating a PDF. It is paper:
// white with dark ink in both themes, so it uses fixed neutrals instead of the
// app's surface tokens.

import { cn } from 'cn'
import { useLocale, useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import type { Branding } from '@yuxi/ui/lib/types'
import { isHexColor } from './state'

/** Whether dark ink reads better than white on `hex` (relative luminance, WCAG). */
function needsDarkInk(hex: string): boolean {
  const channel = (offset: number) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) > 0.45
}

export function ReportPreview({ branding }: { branding: Branding }) {
  const t = useT('settings')
  const locale = useLocale()
  const valid = isHexColor(branding.accentColor)
  // An invalid colour is flagged next to its field; the mock falls back to neutral ink meanwhile.
  const accent = valid ? branding.accentColor : undefined
  const darkInk = valid && needsDarkInk(branding.accentColor)
  const company = branding.companyName.trim()
  const contact = [company, branding.taxId.trim() && t('previewTaxId', { id: branding.taxId.trim() }), branding.phone.trim(), branding.email.trim(), branding.website.trim(), branding.city.trim()].filter(Boolean)
  const today = formatDate(new Date().toISOString().slice(0, 10), locale)

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-md border border-neutral-300 bg-white text-neutral-900 shadow-sm" data-testid="report-preview">
        <div className={cn('flex items-center gap-3 bg-neutral-700 px-4 py-3', darkInk ? 'text-neutral-900' : 'text-white')} style={{ backgroundColor: accent }}>
          {branding.logo && (
            <div className="flex h-11 w-20 shrink-0 items-center justify-center rounded-sm bg-white p-1">
              <img src={branding.logo} alt="" className="max-h-full max-w-full object-contain" />
            </div>
          )}
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-[11px] opacity-90">{company || t('previewCompany')}</span>
            <span className="truncate text-sm leading-tight font-semibold">{t('previewReportTitle')}</span>
            {branding.tagline.trim() && <span className="truncate text-[10px] opacity-90">{branding.tagline.trim()}</span>}
          </div>
        </div>
        <div className="flex flex-col gap-2 px-4 py-3">
          <span className="text-[10px] text-neutral-500">{t('previewProjectLine', { date: today })}</span>
          <span className="text-xs font-semibold" style={{ color: accent }}>
            {t('previewSection')}
          </span>
          <div className="grid grid-cols-3 gap-2">
            {[t('previewStatCurrent'), t('previewStatProposed'), t('previewStatTurbines')].map((label, i) => (
              <div key={label} className="flex flex-col gap-1 rounded-sm border border-neutral-200 border-t-2 px-2 py-1.5" style={{ borderTopColor: accent }}>
                <span className="truncate text-[8px] tracking-wide text-neutral-500 uppercase">{label}</span>
                <span className={cn('h-2 rounded-sm bg-neutral-300', ['w-8', 'w-10', 'w-5'][i])} />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-1.5 pt-1" aria-hidden>
            <span className="h-1.5 w-full rounded-sm bg-neutral-200" />
            <span className="h-1.5 w-11/12 rounded-sm bg-neutral-200" />
            <span className="h-1.5 w-2/3 rounded-sm bg-neutral-200" />
          </div>
        </div>
        <div className="flex items-end justify-between gap-3 border-t border-neutral-200 px-4 py-2 text-[9px] leading-snug text-neutral-500">
          <div className="flex min-w-0 flex-col">
            <span className="truncate">{contact.length > 0 ? contact.join(' · ') : t('previewNoContact')}</span>
            {branding.reportFooter.trim() && <span className="line-clamp-2">{branding.reportFooter.trim()}</span>}
          </div>
          <span className="shrink-0 tabular-nums">{t('previewPage')}</span>
        </div>
      </div>
      <p className="text-xs leading-snug text-muted-foreground">{t('previewHint')}</p>
    </div>
  )
}
