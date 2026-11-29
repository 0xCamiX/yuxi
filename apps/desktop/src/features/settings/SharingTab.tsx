// Sharing: the address of the service that hosts the links for clients, and
// the organization's key. The address is part of the settings (saved with the
// tab); the key lives in the OS keychain and is saved on its own, after it is
// tried against the service.

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, Notice, Pill, Section, Spinner, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Settings } from '@yuxi/ui/lib/types'
import { confirm } from '@/components/shell'
import { call } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { isShareUrl } from './state'

export function SharingTab({ settings, saved, change }: { settings: Settings; saved: Settings; change: (mutate: (draft: Settings) => void) => void }) {
  const t = useT('share')
  const ts = useT('settings')
  const [status, setStatus] = useState<{ configured: boolean; keySuffix: string | null } | null>(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState<'save' | 'test' | 'delete' | null>(null)
  const url = settings.share.baseUrl
  // The key is tried against the address the core has: the saved one.
  const urlSaved = saved.share.baseUrl.trim() !== '' && saved.share.baseUrl === settings.share.baseUrl
  const typed = value.trim()
  const locked = busy !== null || !urlSaved

  const reload = useCallback(async () => setStatus((await attempt(() => call('share_status'))) ?? null), [])
  useEffect(() => {
    reload()
  }, [reload, saved.share.baseUrl])

  const save = async () => {
    if (typed === '' || locked) return
    setBusy('save')
    const result = await attempt(() => call('share_credential_save', { credential: typed }))
    if (result) {
      // Cleared at once: the key is never shown again.
      setValue('')
      notify.success(t('keySaved', { organization: result.organization }))
    }
    await reload()
    setBusy(null)
  }
  const test = async () => {
    setBusy('test')
    const result = await attempt(() => call('share_credential_test'))
    if (result) notify.success(t('keyTested', { organization: result.organization }))
    setBusy(null)
  }
  const remove = async () => {
    if (!(await confirm({ title: t('keyDelete'), description: t('keyHint'), destructive: true }))) return
    setBusy('delete')
    await attempt(() => call('share_credential_delete'), { success: t('keyDeleted') })
    await reload()
    setBusy(null)
  }

  return (
    <div className="flex flex-col gap-4" data-testid="settings-sharing">
      <Section title={t('settingsTitle')} description={t('settingsHint')}>
        <Field label={t('serviceUrl')} hint={t('serviceUrlHint')} error={url.trim() === '' || isShareUrl(url) ? undefined : ts('errorShareUrl')} className="max-w-xl">
          <TextField value={url} placeholder={t('serviceUrlPlaceholder')} className="font-mono text-xs" onChange={(baseUrl) => change((d) => void (d.share.baseUrl = baseUrl))} data-testid="share-service-url" />
        </Field>
      </Section>

      <Section
        title={t('keyTitle')}
        description={t('keyHint')}
        actions={status?.keySuffix ? <Pill tone="success">{t('keyConfigured', { suffix: status.keySuffix })}</Pill> : <Pill tone="warning">{t('keyMissing')}</Pill>}
      >
        <div className="flex flex-col gap-3">
          {!urlSaved && <Notice tone="warning">{t('keyNeedsUrl')}</Notice>}
          <Field label={t('keyTitle')} className="max-w-xl">
            <TextField type="password" value={value} onChange={setValue} disabled={locked} placeholder={t('keyPlaceholder')} onEnter={save} data-testid="share-key" />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={save} disabled={locked || typed === ''} data-testid="share-key-save">
              {busy === 'save' && <Spinner />}
              {t('keySave')}
            </Button>
            <Button variant="outline" onClick={test} disabled={locked || !status?.configured} data-testid="share-key-test">
              {busy === 'test' && <Spinner />}
              {t('keyTest')}
            </Button>
            <Button variant="destructive" onClick={remove} disabled={busy !== null || !status?.keySuffix}>
              {t('keyDelete')}
            </Button>
          </div>
        </div>
      </Section>
    </div>
  )
}
