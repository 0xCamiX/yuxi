// Exporting a project to a `.yuxi` archive, from the list and from the workspace.

import { call, inTauri, openFile, pickSavePath } from '@/lib/api'
import { flushAll } from '@/lib/save-queue'
import { useSession } from '@/stores/session'

/** The project's name without the characters a file system may reject. */
export function exportFileName(name: string, fallback: string): string {
  return `${name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || fallback}.yuxi`
}

/**
 * Asks where to save and writes the archive. Resolves to its path, or to
 * `null` when the user cancelled. Pending edits are saved first, so the
 * archive carries them.
 */
export async function exportProject(project: { id: string; name: string }, labels: { title: string; fallbackName: string }): Promise<string | null> {
  await flushAll()
  const dataDir = useSession.getState().info?.dataDir ?? ''
  const path = await pickSavePath(labels.title, exportFileName(project.name, labels.fallbackName), dataDir)
  if (!path) return null
  const result = await call('project_export', { id: project.id, path })
  // In a browser the bridge writes the archive in its data folder: download it from there.
  if (!inTauri) await openFile(result.path)
  return result.path
}
