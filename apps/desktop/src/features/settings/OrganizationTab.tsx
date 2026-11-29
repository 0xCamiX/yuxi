// Organization and branding: the identity printed on every report (names,
// logo, accent colour, footer) and the currency of catalog prices.

import { useMemo, useState, type ReactNode } from 'react'
import { ImageIcon, UploadIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Input } from '@yuxi/ui/components/ui/input'
import { Field, FieldGrid, Notice, Section, SelectField, TextAreaField, TextField } from '@yuxi/ui/components/fields'
import { useLocale, useT } from '@yuxi/ui/i18n'
import type { Branding, Settings } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { pickImageDataUrl } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { ReportPreview } from './ReportPreview'
import { isCurrencyCode, isHexColor } from './state'

const COMMON_CURRENCIES = ['COP', 'USD', 'EUR', 'MXN', 'PEN', 'CLP', 'BRL', 'ARS']
const OTHER = 'other'
/** Above this size the logo makes every PDF noticeably heavier; the core rejects much larger ones. */
const LOGO_WARN_BYTES = 300 * 1024

/** Decoded size of a base64 data URL. */
function dataUrlBytes(url: string): number {
  const data = url.slice(url.indexOf(',') + 1)
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((data.length * 3) / 4) - padding)
}

/** Label, control and hint like `Field`, but not a `<label>`: it groups several controls. */
function Group({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: ReactNode; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {(error ?? hint) && <span className={error ? 'text-xs leading-snug text-destructive' : 'text-xs leading-snug text-muted-foreground'}>{error ?? hint}</span>}
    </div>
  )
}

export function OrganizationTab({ settings, change }: { settings: Settings; change: (mutate: (draft: Settings) => void) => void }) {
  const t = useT('settings')
  const tc = useT('common')
  const f = useUnits()
  const locale = useLocale()
  const b = settings.branding
  const brand = (patch: Partial<Branding>) => change((d) => Object.assign(d.branding, patch))

  // --- Logo
  const logoKb = b.logo ? Math.round(dataUrlBytes(b.logo) / 1024) : 0
  const pickLogo = async () => {
    const url = await attempt(() => pickImageDataUrl())
    if (!url) return
    if (!/^data:image\/(png|jpeg);base64,/.test(url)) notify.error(t('logoInvalid'))
    else brand({ logo: url })
  }

  // --- Currency
  const [otherChosen, setOtherChosen] = useState(false)
  const showOther = otherChosen || !COMMON_CURRENCIES.includes(settings.currency)
  const currencyNames = useMemo(() => {
    try {
      return new Intl.DisplayNames(locale === 'es' ? 'es-CO' : 'en-US', { type: 'currency' })
    } catch {
      return null
    }
  }, [locale])
  const currencyLabel = (code: string) => {
    let name: string | undefined
    try {
      name = currencyNames?.of(code)
    } catch {
      name = undefined
    }
    return name && name !== code ? t('currencyOption', { code, name }) : code
  }
  const accentValid = isHexColor(b.accentColor)
  const currencyValid = isCurrencyCode(settings.currency)

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]" data-testid="settings-organization">
      <div className="flex min-w-0 flex-col gap-4">
        <Section title={t('companyTitle')} description={t('companyHint')}>
          <FieldGrid columns={3}>
            <Field label={t('companyName')} span={2}>
              <TextField value={b.companyName} onChange={(companyName) => brand({ companyName })} />
            </Field>
            <Field label={t('taxId')}>
              <TextField value={b.taxId} onChange={(taxId) => brand({ taxId })} />
            </Field>
            <Field label={t('phone')}>
              <TextField type="tel" value={b.phone} onChange={(phone) => brand({ phone })} />
            </Field>
            <Field label={t('email')}>
              <TextField type="email" value={b.email} onChange={(email) => brand({ email })} />
            </Field>
            <Field label={t('city')}>
              <TextField value={b.city} onChange={(city) => brand({ city })} />
            </Field>
            <Field label={t('website')}>
              <TextField value={b.website} onChange={(website) => brand({ website })} placeholder={t('websitePlaceholder')} />
            </Field>
            <Field label={t('tagline')} span={2} hint={t('taglineHint')}>
              <TextField value={b.tagline} onChange={(tagline) => brand({ tagline })} />
            </Field>
            <Field label={t('reportFooter')} span={3} hint={t('reportFooterHint')}>
              <TextAreaField value={b.reportFooter} onChange={(reportFooter) => brand({ reportFooter })} rows={2} />
            </Field>
          </FieldGrid>
        </Section>

        <Section title={t('lookTitle')} description={t('lookHint')}>
          <div className="grid gap-4 md:grid-cols-2">
            <Group label={t('logo')} hint={b.logo ? t('logoSize', { size: f.num(logoKb) }) : t('logoHint')}>
              <div className="flex items-center gap-3">
                {/* On white, as it will sit on the report. */}
                <div className="flex h-16 w-32 shrink-0 items-center justify-center rounded-lg border bg-white p-1.5">
                  {b.logo ? <img src={b.logo} alt={t('logoAlt')} className="max-h-full max-w-full object-contain" /> : <ImageIcon className="size-5 text-neutral-400" aria-hidden />}
                </div>
                <div className="flex flex-col items-start gap-1.5">
                  <Button variant="outline" size="sm" onClick={pickLogo} data-testid="settings-logo-upload">
                    <UploadIcon />
                    {b.logo ? t('logoReplace') : t('logoUpload')}
                  </Button>
                  {b.logo && (
                    <Button variant="ghost" size="sm" onClick={() => brand({ logo: null })}>
                      {tc('remove')}
                    </Button>
                  )}
                </div>
              </div>
            </Group>
            <Group label={t('accentColor')} hint={t('accentHint')} error={accentValid ? undefined : t('errorAccent')}>
              <div className="flex items-center gap-2">
                <Input type="color" aria-label={t('accentPicker')} value={accentValid ? b.accentColor.toLowerCase() : '#000000'} onChange={(e) => brand({ accentColor: e.target.value })} className="h-8 w-12 shrink-0 cursor-pointer p-1" />
                <TextField aria-label={t('accentHex')} value={b.accentColor} onChange={(accentColor) => brand({ accentColor: accentColor.trim() })} maxLength={7} className="w-28 font-mono" />
              </div>
            </Group>
          </div>
          {b.logo && dataUrlBytes(b.logo) > LOGO_WARN_BYTES && (
            <Notice tone="warning" className="mt-4">
              {t('logoLarge', { size: f.num(logoKb) })}
            </Notice>
          )}
        </Section>

        <Section title={t('currencyTitle')} description={t('currencyHint')}>
          <FieldGrid columns={3}>
            <Field label={t('currency')} span={2}>
              <SelectField
                value={showOther ? OTHER : settings.currency}
                options={[...COMMON_CURRENCIES.map((code) => ({ value: code, label: currencyLabel(code) })), { value: OTHER, label: t('currencyOther') }]}
                onChange={(code) => {
                  setOtherChosen(code === OTHER)
                  change((d) => {
                    d.currency = code === OTHER ? '' : code
                  })
                }}
              />
            </Field>
            {showOther && (
              <Field label={t('currencyCode')} error={currencyValid ? undefined : t('errorCurrency')} hint={currencyValid ? currencyLabel(settings.currency) : undefined}>
                <TextField
                  value={settings.currency}
                  maxLength={3}
                  className="font-mono uppercase"
                  placeholder={t('currencyCodePlaceholder')}
                  onChange={(text) =>
                    change((d) => {
                      d.currency = text
                        .toUpperCase()
                        .replace(/[^A-Z]/g, '')
                        .slice(0, 3)
                    })
                  }
                />
              </Field>
            )}
          </FieldGrid>
          {currencyValid && <p className="mt-3 text-xs leading-snug text-muted-foreground">{t('currencyExample', { sample: f.money(1250000, settings.currency) })}</p>}
        </Section>
      </div>

      <Section title={t('previewTitle')} description={t('previewSubtitle')} className="xl:sticky xl:top-5">
        <ReportPreview branding={b} />
      </Section>
    </div>
  )
}
