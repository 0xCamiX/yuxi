// Standard page layout: a title row with its primary actions, then scrolling
// content. Screens with their own layout (the project workspace) skip this and
// call `useChrome` themselves.

import type { ReactNode } from 'react'
import { cn } from 'cn'
import { ShieldAlertIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { EmptyState } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { hasRole } from '@yuxi/ui/lib/format'
import type { Role } from '@yuxi/ui/lib/types'
import { attempt } from '@/lib/notify'
import { useSession } from '@/stores/session'
import { useChrome, type Crumb } from './ui-store'

const WIDTH = { narrow: 'max-w-3xl', default: 'max-w-6xl', wide: 'max-w-[96rem]', full: 'max-w-none' }

export function Page({ title, description, actions, crumbs, width = 'default', toolbar, children }: {
  title: string
  description?: ReactNode
  /** Primary actions, right of the title. */
  actions?: ReactNode
  /** Breadcrumb before the title; the title itself is appended. */
  crumbs?: Crumb[]
  width?: keyof typeof WIDTH
  /** Filters or tabs, pinned under the title while the content scrolls. */
  toolbar?: ReactNode
  children: ReactNode
}) {
  useChrome([...(crumbs ?? []), { label: title }])
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="shrink-0 border-b">
        <div className={cn('mx-auto flex w-full flex-col gap-3 px-6 py-4', WIDTH[width])}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <h1 className="text-lg leading-tight font-semibold">{title}</h1>
              {description && <p className="max-w-3xl text-sm leading-snug text-muted-foreground">{description}</p>}
            </div>
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
          </div>
          {toolbar}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn('mx-auto flex w-full flex-col gap-4 px-6 py-5', WIDTH[width])}>{children}</div>
      </div>
    </div>
  )
}

/** Renders `children` only for users with at least `minimum`; otherwise explains why and offers to switch user. */
export function RequireRole({ minimum, children }: { minimum: Role; children: ReactNode }) {
  const t = useT('shell')
  const te = useT('enums')
  const role = useSession((s) => s.info?.session?.role)
  const logout = useSession((s) => s.logout)
  if (hasRole(role, minimum)) return <>{children}</>
  return (
    <div className="flex h-full items-center justify-center p-6">
      <EmptyState icon={ShieldAlertIcon} title={t('forbiddenTitle')} description={t('forbiddenText', { role: te.dyn(`roleArticle.${minimum}`) })} className="border-none">
        <Button variant="outline" onClick={() => attempt(logout)}>
          {t('switchUser')}
        </Button>
      </EmptyState>
    </div>
  )
}
