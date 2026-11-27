// Primary navigation. Collapses to icons (Ctrl/Cmd+B); every entry shows its
// shortcut in a tooltip, so the keyboard is learned in context.

import { useEffect } from 'react'
import { ChevronsUpDownIcon, FolderKanbanIcon, FolderOpenIcon, GaugeIcon, KeyboardIcon, LibraryIcon, LogOutIcon, ReceiptTextIcon, Settings2Icon, SlidersHorizontalIcon, type LucideIcon } from 'lucide-react'
import { Keys } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { hasRole } from '@yuxi/ui/lib/format'
import type { Role } from '@yuxi/ui/lib/types'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarRail } from '@/components/ui/sidebar'
import { attempt } from '@/lib/notify'
import { navigate, queryParam, routes, type Section } from '@/lib/routes'
import { useSession } from '@/stores/session'
import { Logo } from './Logo'
import { useShellUi } from './ui-store'

interface NavItem {
  section: Section
  label: string
  icon: LucideIcon
  href: string
  keys: string
  minimum: Role
}

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={{
          children: (
            <>
              {item.label} <Keys keys={item.keys} />
            </>
          ),
        }}
      >
        <a
          href={item.href}
          aria-current={active ? 'page' : undefined}
          onClick={(e) => {
            e.preventDefault()
            navigate(item.href)
          }}
        >
          <item.icon />
          <span>{item.label}</span>
        </a>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

export function AppSidebar({ section }: { section: Section }) {
  const t = useT('shell')
  const te = useT('enums')
  const user = useSession((s) => s.info?.session)
  const logout = useSession((s) => s.logout)
  const recent = useShellUi((s) => s.recent)
  const loadRecent = useShellUi((s) => s.loadRecent)
  const set = useShellUi((s) => s.set)
  const role = user?.role

  useEffect(() => {
    loadRecent()
  }, [loadRecent])

  const work: NavItem[] = [{ section: 'projects', label: t('navProjects'), icon: FolderKanbanIcon, href: routes.projects(), keys: 'g p', minimum: 'advisor' }]
  const library: NavItem[] = [
    { section: 'catalog', label: t('navCatalog'), icon: LibraryIcon, href: routes.catalog(), keys: 'g c', minimum: 'advisor' },
    { section: 'calibration', label: t('navCalibration'), icon: GaugeIcon, href: routes.calibration(), keys: 'g k', minimum: 'engineer' },
  ]
  const admin: NavItem[] = [
    { section: 'usage', label: t('navUsage'), icon: ReceiptTextIcon, href: routes.usage(), keys: 'g u', minimum: 'admin' },
    { section: 'settings', label: t('navSettings'), icon: Settings2Icon, href: routes.settings(), keys: 'g s', minimum: 'advisor' },
  ]
  const visible = (items: NavItem[]) => items.filter((i) => hasRole(role, i.minimum))
  const openProjectId = typeof window !== 'undefined' && window.location.pathname.startsWith('/project') ? queryParam('id') : null

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <a
                href={routes.projects()}
                onClick={(e) => {
                  e.preventDefault()
                  navigate(routes.projects())
                }}
              >
                <Logo className="size-8! shrink-0 rounded-lg" />
                <span className="grid flex-1 text-left leading-tight">
                  <span className="truncate font-semibold">{t('appName')}</span>
                  <span className="truncate text-xs text-sidebar-foreground/70">{t('appTagline')}</span>
                </span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{t('navWorkspace')}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {visible(work).map((item) => (
                <NavLink key={item.section} item={item} active={section === item.section && !openProjectId} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {recent.length > 0 && (
          <SidebarGroup className="group-data-[collapsible=icon]:hidden">
            <SidebarGroupLabel>{t('recentProjects')}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {recent.map((p) => (
                  <SidebarMenuItem key={p.id}>
                    <SidebarMenuButton asChild size="sm" isActive={p.id === openProjectId}>
                      <a
                        href={routes.project(p.id)}
                        title={[p.name, p.client, p.city].filter(Boolean).join(' · ')}
                        onClick={(e) => {
                          e.preventDefault()
                          navigate(routes.project(p.id))
                        }}
                      >
                        <FolderOpenIcon />
                        <span>{p.name}</span>
                      </a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        <SidebarGroup>
          <SidebarGroupLabel>{t('navLibrary')}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {visible(library).map((item) => (
                <NavLink key={item.section} item={item} active={section === item.section} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>{t('navAdmin')}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {visible(admin).map((item) => (
                <NavLink key={item.section} item={item} active={section === item.section} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sm font-semibold text-sidebar-primary-foreground">{(user?.name ?? '?').slice(0, 1).toUpperCase()}</span>
                  <span className="grid flex-1 text-left leading-tight">
                    <span className="truncate font-medium">{user?.name}</span>
                    <span className="truncate text-xs text-sidebar-foreground/70">{role ? te.dyn(`role.${role}`) : ''}</span>
                  </span>
                  <ChevronsUpDownIcon className="ml-auto" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="end" className="min-w-56">
                <DropdownMenuLabel>{user ? t('signedInAs', { name: user.name, role: te.dyn(`role.${user.role}`) }) : ''}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => set({ preferences: true })}>
                  <SlidersHorizontalIcon />
                  {t('preferences')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => set({ shortcuts: true })}>
                  <KeyboardIcon />
                  {t('shortcutsTitle')}
                  <DropdownMenuShortcut>?</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => attempt(logout)}>
                  <LogOutIcon />
                  {t('switchUser')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
