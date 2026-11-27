// Keyboard shortcut reference (`?`). Lists what is active on this screen,
// grouped, straight from the registry.

import { Keys } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useActiveShortcuts, type Shortcut, type ShortcutGroup } from '@/lib/shortcuts'
import { useShellUi } from './ui-store'

const GROUPS: ShortcutGroup[] = ['general', 'navigation', 'project', 'viewer', 'editor']
const GROUP_LABEL = { general: 'groupGeneral', navigation: 'groupNavigation', project: 'groupProject', viewer: 'groupViewer', editor: 'groupEditor' } as const

export function ShortcutsDialog() {
  const t = useT('shell')
  const open = useShellUi((s) => s.shortcuts)
  const set = useShellUi((s) => s.set)
  const shortcuts = useActiveShortcuts()

  // The newest registration of a key combination wins, as when dispatching. Actions reachable by
  // more than one combination (`1` and `mod+1`) share a row.
  const byKeys = new Map<string, Shortcut>()
  for (const s of shortcuts) if (s.keys) byKeys.set(s.keys, s)
  const rows = new Map<string, { group: ShortcutGroup; label: string; keys: string[] }>()
  for (const s of byKeys.values()) {
    const id = `${s.group}|${s.label}`
    const row = rows.get(id)
    if (row) row.keys.push(s.keys)
    else rows.set(id, { group: s.group, label: s.label, keys: [s.keys] })
  }
  const active = [...rows.values()]

  return (
    <Dialog open={open} onOpenChange={(shortcuts) => set({ shortcuts })}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('shortcutsTitle')}</DialogTitle>
          <DialogDescription>{t('shortcutsHint')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {GROUPS.map((group) => {
            const rows = active.filter((row) => row.group === group)
            if (rows.length === 0) return null
            return (
              <section key={group} className="flex flex-col gap-1.5">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t(GROUP_LABEL[group])}</h3>
                <ul className="flex flex-col">
                  {rows.map((row) => (
                    <li key={row.label} className="flex items-center justify-between gap-3 border-b border-border/60 py-1.5 text-sm last:border-0">
                      <span className="min-w-0">{row.label}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        {row.keys.map((keys) => (
                          <Keys key={keys} keys={keys} />
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}
