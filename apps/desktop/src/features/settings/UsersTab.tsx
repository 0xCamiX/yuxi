// Users: who signs in on this installation and with which role.

import { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from 'cn'
import { PencilIcon, UserPlusIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { ErrorState, IconButton, LoadingState, Pill, Section, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { User } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { useShortcuts } from '@/lib/shortcuts'
import { useSession } from '@/stores/session'
import { UserDialog } from './UserDialog'

const blankUser = (): User => ({ id: '', name: '', role: 'advisor', active: true, hasPin: false })

export function UsersTab() {
  const t = useT('settings')
  const tc = useT('common')
  const te = useT('enums')
  const me = useSession((s) => s.info?.session)
  const [users, setUsers] = useState<User[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [editing, setEditing] = useState<{ user: User; key: number; open: boolean } | null>(null)
  const nextKey = useRef(0)

  const load = useCallback(async () => {
    try {
      setUsers(await call('users_list'))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])

  const activeAdmins = users?.filter((u) => u.active && u.role === 'admin').length ?? 0
  const open = (user: User) => {
    if (!editing?.open) setEditing({ user, key: ++nextKey.current, open: true })
  }

  const actions = useRef({ open })
  actions.current = { open }
  useShortcuts([{ id: 'settings-new-user', keys: 'n', group: 'general', label: t('newUser'), run: () => actions.current.open(blankUser()) }], [t])

  return (
    <Section
      title={t('usersTitle')}
      description={t('usersHint')}
      flush
      className="overflow-hidden"
      actions={
        <Tip label={t('newUser')} keys="n">
          <Button size="sm" onClick={() => open(blankUser())} data-testid="user-new">
            <UserPlusIcon />
            {t('newUser')}
          </Button>
        </Tip>
      }
    >
      <div className="border-t" data-testid="settings-users">
        {!users && error ? (
          <ErrorState error={error} onRetry={load} />
        ) : !users ? (
          <LoadingState label={t('usersLoading')} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{tc('name')}</TableHead>
                <TableHead>{t('role')}</TableHead>
                <TableHead>{t('pin')}</TableHead>
                <TableHead>{tc('status')}</TableHead>
                <TableHead className="w-10 pr-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id} className={cn(!u.active && 'text-muted-foreground')}>
                  <TableCell className="pl-4 font-medium">
                    {u.name}
                    {u.id === me?.id && <span className="font-normal text-muted-foreground"> {t('you')}</span>}
                  </TableCell>
                  <TableCell>{te.dyn(`role.${u.role}`)}</TableCell>
                  <TableCell>{u.hasPin ? t('pinSet') : <span className="text-muted-foreground">{t('pinNone')}</span>}</TableCell>
                  <TableCell>
                    <Pill tone={u.active ? 'success' : 'neutral'}>{u.active ? tc('active') : tc('inactive')}</Pill>
                  </TableCell>
                  <TableCell className="pr-4">
                    <IconButton icon={PencilIcon} label={t('editUserNamed', { name: u.name })} onClick={() => open(u)} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      {editing && (
        <UserDialog
          key={editing.key}
          initial={editing.user}
          isSelf={editing.user.id !== '' && editing.user.id === me?.id}
          isLastAdmin={editing.user.id !== '' && editing.user.active && editing.user.role === 'admin' && activeAdmins <= 1}
          open={editing.open}
          onClose={() => setEditing((e) => e && { ...e, open: false })}
          onDone={async () => {
            await attempt(() => useSession.getState().reloadInfo())
            await load()
          }}
        />
      )}
    </Section>
  )
}
