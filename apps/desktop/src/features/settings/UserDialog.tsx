// Add or edit a user: name, role, sign-in PIN and whether they appear on the
// sign-in screen. The UI blocks what the core would refuse (leaving the
// installation without an active administrator) and says why.

import { useState } from 'react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, Notice, SelectField, Spinner, SwitchField, TextField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { isMac } from '@yuxi/ui/lib/keys'
import type { Role, User } from '@yuxi/ui/lib/types'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { confirm } from '@/components/shell'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'

const ROLES: Role[] = ['advisor', 'engineer', 'admin']

export function UserDialog({ initial, isSelf, isLastAdmin, open, onClose, onDone }: {
  initial: User
  /** The signed-in admin is editing their own user. */
  isSelf: boolean
  /** The only active administrator: cannot be demoted or deactivated. */
  isLastAdmin: boolean
  open: boolean
  onClose: () => void
  /** Runs after every save attempt: the session and the sign-in list may have changed even if it failed. */
  onDone: (saved: boolean) => Promise<void>
}) {
  const t = useT('settings')
  const tc = useT('common')
  const te = useT('enums')
  const [user, setUser] = useState(initial)
  const [pin, setPin] = useState('')
  const [removePin, setRemovePin] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<User>) => setUser((u) => ({ ...u, ...patch }))

  const isNew = user.id === ''
  const pinValid = removePin || pin === '' || /^\d{4,}$/.test(pin)
  const ready = user.name.trim() !== '' && pinValid

  const save = async () => {
    if (!ready || busy) return
    if (isSelf && (user.role !== 'admin' || !user.active)) {
      if (!(await confirm({ title: t('selfDemoteTitle'), description: t('selfDemoteText'), confirmLabel: tc('confirm'), destructive: true }))) return
    }
    setBusy(true)
    // `pin` omitted keeps the current one; empty removes it; digits set it.
    const saved = await attempt(() => call('user_save', { user: { id: user.id, name: user.name.trim(), role: user.role, active: user.active }, ...(removePin ? { pin: '' } : pin !== '' ? { pin } : {}) }), { success: isNew ? t('userCreated') : t('userSaved') })
    await onDone(saved !== undefined)
    setBusy(false)
    if (saved) onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        data-testid="user-dialog"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (isMac ? e.metaKey : e.ctrlKey)) {
            e.preventDefault()
            save()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{isNew ? t('newUser') : t('editUser')}</DialogTitle>
          <DialogDescription>{t('userDialogHint')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Field label={tc('name')}>
            <TextField value={user.name} onChange={(name) => set({ name })} autoFocus={isNew} />
          </Field>
          <Field label={t('role')} hint={isLastAdmin ? t('lastAdminHint') : t('roleHint')}>
            <SelectField value={user.role} disabled={isLastAdmin} options={ROLES.map((role) => ({ value: role, label: te.dyn(`role.${role}`) }))} onChange={(role) => set({ role })} />
          </Field>
          <Field label={user.hasPin ? t('pinNew') : t('pin')} hint={user.hasPin ? t('pinKeepHint') : t('pinHint')} error={pinValid ? undefined : t('pinInvalid')}>
            <TextField type="password" value={pin} onChange={setPin} disabled={removePin} />
          </Field>
          {user.hasPin && (
            <SwitchField
              checked={removePin}
              label={t('pinRemove')}
              description={t('pinRemoveHint')}
              onChange={(on) => {
                setRemovePin(on)
                if (on) setPin('')
              }}
            />
          )}
          <SwitchField
            checked={user.active}
            onChange={(active) => set({ active })}
            label={t('userActive')}
            description={isSelf ? t('selfDeactivateHint') : isLastAdmin ? t('lastAdminHint') : t('userActiveHint')}
            disabled={isSelf || isLastAdmin}
          />
          {isSelf && !isLastAdmin && user.role !== 'admin' && <Notice tone="warning">{t('selfDemoteText')}</Notice>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Tip label={tc('save')} keys="mod+enter">
            <Button onClick={save} disabled={busy || !ready} data-testid="user-save">
              {busy && <Spinner />}
              {tc('save')}
            </Button>
          </Tip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
