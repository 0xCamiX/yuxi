// Imperative confirmation: `if (await confirm({ title, description, destructive: true })) …`
// Destructive actions always confirm (error prevention); routine ones never do.

import { create } from 'zustand'
import { useT } from '@yuxi/ui/i18n'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'

export interface ConfirmOptions {
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
}

interface ConfirmState {
  request: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null
}

const useConfirm = create<ConfirmState>(() => ({ request: null }))

export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirm.getState().request?.resolve(false)
    useConfirm.setState({ request: { ...options, resolve } })
  })
}

/** Mounted once by the shell. */
export function ConfirmHost() {
  const request = useConfirm((s) => s.request)
  const t = useT('common')
  const settle = (ok: boolean) => {
    request?.resolve(ok)
    useConfirm.setState({ request: null })
  }
  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && settle(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          {request?.description && <AlertDialogDescription>{request.description}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => settle(false)}>{request?.cancelLabel ?? t('cancel')}</AlertDialogCancel>
          <AlertDialogAction variant={request?.destructive ? 'destructive' : 'default'} onClick={() => settle(true)}>
            {request?.confirmLabel ?? (request?.destructive ? t('delete') : t('confirm'))}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
