// Sign-in: pick who is working; a PIN is asked only for users that have one.
// The language can be changed here, before there is a user to save it for.

import { useState } from 'react'
import { ArrowLeftIcon, ChevronRightIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, Notice, SelectField, Spinner, TextField } from '@yuxi/ui/components/fields'
import { LOCALE_NAMES, LOCALES, useMessage, useT } from '@yuxi/ui/i18n'
import type { User } from '@yuxi/ui/lib/types'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { useSession } from '@/stores/session'
import { Logo } from './Logo'

export function SignIn() {
  const t = useT('shell')
  const te = useT('enums')
  const say = useMessage()
  const users = useSession((s) => s.info?.users ?? [])
  const info = useSession((s) => s.info)
  const login = useSession((s) => s.login)
  const locale = usePreferences((s) => s.preferences.locale)
  const setLocalPreferences = useSession((s) => s.setLocalPreferences)
  const [picked, setPicked] = useState<User | null>(null)
  const [pin, setPin] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  const enter = async (user: User, withPin?: string) => {
    setBusy(true)
    setError(null)
    try {
      await login(user.id, withPin)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-svh items-center justify-center bg-muted/40 p-6">
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <Logo className="size-11 rounded-xl" />
          <div className="flex min-w-0 flex-col">
            <h1 className="text-lg leading-tight font-semibold">{t('appName')}</h1>
            <p className="text-xs text-muted-foreground">{t('signInSubtitle')}</p>
          </div>
        </div>

        {picked ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              enter(picked, pin)
            }}
          >
            <Field label={t('pinLabel', { name: picked.name })}>
              <TextField type="password" value={pin} onChange={setPin} autoFocus placeholder={t('pinPlaceholder')} />
            </Field>
            {error !== null && <Notice tone="danger">{say(error)}</Notice>}
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setPicked(null)
                  setPin('')
                  setError(null)
                }}
              >
                <ArrowLeftIcon />
                {t('chooseAnother')}
              </Button>
              <Button type="submit" disabled={busy || pin.length < 4}>
                {busy && <Spinner />}
                {t('signIn')}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">{t('signInTitle')}</h2>
            <ul className="flex flex-col gap-1.5">
              {users.map((user) => (
                <li key={user.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => (user.hasPin ? setPicked(user) : enter(user))}
                    className="flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors outline-none hover:bg-accent focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">{user.name.slice(0, 1).toUpperCase()}</span>
                    <span className="flex min-w-0 flex-1 flex-col leading-tight">
                      <span className="truncate text-sm font-medium">{user.name}</span>
                      <span className="text-xs text-muted-foreground">{te.dyn(`role.${user.role}`)}</span>
                    </span>
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
            {error !== null && <Notice tone="danger">{say(error)}</Notice>}
          </div>
        )}

        <div className="flex items-end justify-between gap-3 border-t pt-4">
          <Field label={t('language')} className="w-40">
            <SelectField size="sm" value={locale} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))} onChange={(l) => setLocalPreferences({ locale: l })} />
          </Field>
          {info && <span className="pb-1 text-xs text-muted-foreground">{t('statusApp', { version: info.appVersion })}</span>}
        </div>
      </div>
    </div>
  )
}
