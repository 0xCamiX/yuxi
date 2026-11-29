// First launch on this device: the one screen shown before a language exists,
// so it speaks both. The choice matters on a new installation because the core
// seeds its catalog and sample data in the language of its first call.

import { Button } from '@yuxi/ui/components/ui/button'
import { LOCALE_NAMES, LOCALES, translate } from '@yuxi/ui/i18n'
import type { Locale } from '@yuxi/ui/lib/types'
import { Logo } from './Logo'

export function LanguageGate({ onPick }: { onPick: (locale: Locale) => void }) {
  return (
    <div className="flex h-svh items-center justify-center bg-muted/40 p-6" data-testid="language-gate">
      <div className="flex w-full max-w-md flex-col gap-5 rounded-2xl border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <Logo className="size-11 rounded-xl" />
          <h1 className="text-lg leading-tight font-semibold">
            {LOCALES.map((locale) => translate(locale, 'shell', 'welcomeTitle')).join(' · ')}
          </h1>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {LOCALES.map((locale, i) => (
            <Button key={locale} size="lg" variant={i === 0 ? 'default' : 'outline'} autoFocus={i === 0} lang={locale} onClick={() => onPick(locale)}>
              {LOCALE_NAMES[locale]}
            </Button>
          ))}
        </div>
        <div className="flex flex-col gap-2 border-t pt-4 text-xs leading-snug text-muted-foreground">
          {LOCALES.map((locale) => (
            <p key={locale} lang={locale}>
              {translate(locale, 'shell', 'welcomeHint')}
            </p>
          ))}
        </div>
      </div>
    </div>
  )
}
