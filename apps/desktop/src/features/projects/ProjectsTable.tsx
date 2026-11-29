// The project list: sortable columns, a link per row for the keyboard and a
// menu with the actions that do not need the project open.

import { useMemo, useState } from 'react'
import { cn } from 'cn'
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon, DownloadIcon, EllipsisIcon, FolderOpenIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { Pill } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import type { ProjectSummary } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { routes } from '@/lib/routes'
import { STATUS_ORDER, STATUS_TONE } from './status'

type SortKey = 'name' | 'client' | 'city' | 'use' | 'status' | 'photos' | 'updatedAt' | 'spentUsd'
interface Sort {
  key: SortKey
  descending: boolean
}

/** Columns that read better with the largest or newest value first. */
const DESCENDING_FIRST: SortKey[] = ['photos', 'updatedAt', 'spentUsd']

export function ProjectsTable({ projects, showSpend, canDelete, onOpen, onExport, onDelete }: {
  projects: ProjectSummary[]
  /** AI spend is an administrator's concern. */
  showSpend: boolean
  canDelete: boolean
  onOpen: (project: ProjectSummary) => void
  onExport: (project: ProjectSummary) => void
  onDelete: (project: ProjectSummary) => void
}) {
  const t = useT('projects')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const dash = <span className="text-muted-foreground">{tc('emptyValue')}</span>
  const [sort, setSort] = useState<Sort>({ key: 'updatedAt', descending: true })

  const sorted = useMemo(() => {
    const text = (a: string, b: string) => a.localeCompare(b, t.locale, { sensitivity: 'base', numeric: true })
    const compare: Record<SortKey, (a: ProjectSummary, b: ProjectSummary) => number> = {
      name: (a, b) => text(a.name, b.name),
      client: (a, b) => text(a.client, b.client),
      city: (a, b) => text(a.city, b.city),
      use: (a, b) => text(te.dyn(`use.${a.use}`), te.dyn(`use.${b.use}`)),
      status: (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status),
      photos: (a, b) => a.photos - b.photos,
      updatedAt: (a, b) => a.updatedAt.localeCompare(b.updatedAt),
      spentUsd: (a, b) => a.spentUsd - b.spentUsd,
    }
    const direction = sort.descending ? -1 : 1
    return [...projects].sort((a, b) => direction * compare[sort.key](a, b) || text(a.name, b.name))
  }, [projects, sort, t.locale, te])

  const toggle = (key: SortKey) => setSort((s) => (s.key === key ? { key, descending: !s.descending } : { key, descending: DESCENDING_FIRST.includes(key) }))

  const head = (key: SortKey, label: string, numeric = false) => {
    const active = sort.key === key
    const Icon = !active ? ChevronsUpDownIcon : sort.descending ? ArrowDownIcon : ArrowUpIcon
    return (
      <TableHead aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : 'none'} className={cn('sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_var(--border)]', numeric && 'text-right')}>
        <button
          type="button"
          title={t('sortBy', { column: label })}
          onClick={() => toggle(key)}
          className={cn('-mx-1 inline-flex items-center gap-1 rounded-sm px-1 py-0.5 text-xs font-medium outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50', active ? 'text-foreground' : 'text-muted-foreground', numeric && 'flex-row-reverse')}
        >
          {label}
          <Icon className={cn('size-3', !active && 'opacity-50')} />
        </button>
      </TableHead>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card [&>[data-slot=table-container]]:max-h-[calc(100svh-15rem)] [&>[data-slot=table-container]]:overflow-y-auto" data-testid="projects-table">
      <Table>
        <TableHeader>
          <TableRow className="border-0 hover:bg-transparent">
            {head('name', t('colName'))}
            {head('client', t('colClient'))}
            {head('city', t('colCity'))}
            {head('use', t('colUse'))}
            {head('status', t('colStatus'))}
            {head('photos', t('colPhotos'), true)}
            {showSpend && head('spentUsd', t('colSpend'), true)}
            {head('updatedAt', t('colUpdated'))}
            <TableHead className="sticky top-0 z-10 w-10 bg-card shadow-[inset_0_-1px_0_var(--border)]" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((p) => (
            <TableRow key={p.id} className="cursor-pointer" onClick={() => onOpen(p)} data-testid="project-row">
              <TableCell className="max-w-72 pl-3">
                <a
                  href={routes.project(p.id)}
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    onOpen(p)
                  }}
                  className="block truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {p.name}
                </a>
              </TableCell>
              <TableCell className="max-w-56 truncate">{p.client || dash}</TableCell>
              <TableCell className="max-w-40 truncate">{p.city || dash}</TableCell>
              <TableCell className="max-w-56 truncate text-muted-foreground">{te.dyn(`use.${p.use}`)}</TableCell>
              <TableCell>
                <Pill tone={STATUS_TONE[p.status]}>{te.dyn(`status.${p.status}`)}</Pill>
              </TableCell>
              <TableCell className="text-right tabular-nums">{p.photos > 0 ? f.num(p.photos) : dash}</TableCell>
              {showSpend && <TableCell className="text-right tabular-nums">{p.spentUsd > 0 ? f.money(p.spentUsd, 'USD') : dash}</TableCell>}
              <TableCell className="text-muted-foreground tabular-nums">{formatDate(p.updatedAt, t.locale, true)}</TableCell>
              <TableCell className="pr-2 text-right" onClick={(e) => e.stopPropagation()}>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={t('rowActions', { name: p.name })}>
                      <EllipsisIcon />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuItem onSelect={() => onOpen(p)}>
                      <FolderOpenIcon />
                      {t('open')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => onExport(p)}>
                      <DownloadIcon />
                      {t('exportFile')}
                    </DropdownMenuItem>
                    {canDelete && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onSelect={() => onDelete(p)}>
                          <Trash2Icon />
                          {t('deleteProject')}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
