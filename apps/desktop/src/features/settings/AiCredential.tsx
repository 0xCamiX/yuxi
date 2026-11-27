// The credential of the active AI mode: the organization's Claude API key
// (`byok`) or the vendor's licence token (`managed`). It lives in the OS
// keychain; the UI only ever sees whether it exists and how it ends.

import { useState } from 'react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, Notice, Pill, Section, Spinner, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { confirm } from '@/components/shell'
import { call } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { useSession } from '@/stores/session'

/** `modeUnsaved`: the mode was changed in the form but not saved, so the core still works with the previous one. */
export function AiCredential({ modeUnsaved }: { modeUnsaved: boolean }) {
  const t = useT('settings')
  const te = useT('enums')
  const credential = useSession((s) => s.info?.aiCredential)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState<'save' | 'test' | 'delete' | null>(null)
  const mode = credential?.mode ?? 'byok'
  const configured = credential?.configured ?? false
  const typed = value.trim()
  const locked = busy !== null || modeUnsaved
  const reloadInfo = () => attempt(() => useSession.getState().reloadInfo())

  const save = async (skipTest: boolean) => {
    if (typed === '' || locked) return
    setBusy('save')
    const saved = await attempt(() => call('ai_credential_save', { credential: typed, skipTest }))
    if (saved) {
      // The field is cleared at once: the credential is never shown again.
      setValue('')
      notify.success(saved.modelName ? t('credentialSavedTested', { model: saved.modelName }) : t('credentialSaved'))
    }
    await reloadInfo()
    setBusy(null)
  }

  const test = async () => {
    setBusy('test')
    const result = await attempt(() => call('ai_credential_test'))
    if (result) notify.success(t('credentialTestOk', { model: result.modelName }))
    setBusy(null)
  }

  const remove = async () => {
    if (!(await confirm({ title: t('credentialDeleteTitle'), description: t('credentialDeleteText'), destructive: true }))) return
    setBusy('delete')
    await attempt(() => call('ai_credential_delete'), { success: t('credentialDeleted') })
    await reloadInfo()
    setBusy(null)
  }

  return (
    <Section
      title={t('credentialTitle')}
      description={t('credentialFor', { mode: te.dyn(`aiMode.${mode}`) })}
      actions={
        configured ? (
          <Pill tone="success" title={t('credentialSuffixHint')}>
            {credential?.suffix ? t('credentialConfiguredSuffix', { suffix: credential.suffix }) : t('credentialConfigured')}
          </Pill>
        ) : (
          <Pill tone="warning">{t('credentialMissing')}</Pill>
        )
      }
    >
      <div className="flex flex-col gap-3" data-testid="ai-credential">
        <p className="text-sm leading-snug text-muted-foreground">{mode === 'byok' ? t('credentialByokText') : t('credentialManagedText')}</p>
        {modeUnsaved && <Notice tone="warning">{t('credentialModeUnsaved')}</Notice>}
        <Field label={configured ? t('credentialReplace') : mode === 'byok' ? t('credentialKeyLabel') : t('credentialTokenLabel')} hint={t('credentialTestHint')} className="max-w-xl">
          <TextField type="password" value={value} onChange={setValue} disabled={locked} placeholder={mode === 'byok' ? t('credentialKeyPlaceholder') : undefined} onEnter={() => save(false)} />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => save(false)} disabled={locked || typed === ''} data-testid="ai-credential-save">
            {busy === 'save' && <Spinner />}
            {t('credentialSaveTest')}
          </Button>
          <Button variant="ghost" onClick={() => save(true)} disabled={locked || typed === ''} title={t('credentialSaveOnlyHint')}>
            {t('credentialSaveOnly')}
          </Button>
          <Button variant="outline" onClick={test} disabled={locked || !configured} data-testid="ai-credential-test">
            {busy === 'test' && <Spinner />}
            {t('credentialTest')}
          </Button>
          <Button variant="destructive" onClick={remove} disabled={locked || !configured} data-testid="ai-credential-delete">
            {t('credentialDelete')}
          </Button>
        </div>
      </div>
    </Section>
  )
}
