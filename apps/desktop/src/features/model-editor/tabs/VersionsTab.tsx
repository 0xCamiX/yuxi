// Version history. Every auto-save that changes the model adds a version;
// restoring an old one saves it again as the newest, so nothing is ever lost.

import { useEffect, useState } from 'react'
import { RotateCcwIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { ErrorState, LoadingState, Pill, Section, Spinner } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import type { BuildingModel, ModelVersion } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'
import { attempt } from '@/lib/notify'
import type { SaveState } from '@/lib/save-queue'

export function VersionsTab({ projectId, saveState, onRestore }: {
  projectId: string
  saveState: SaveState
  /** Loads the model into the editor; it is then saved as a new version. */
  onRestore: (model: BuildingModel, version: number) => void
}) {
  const t = useT('model')
  const te = useT('enums')
  const [versions, setVersions] = useState<ModelVersion[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [reload, setReload] = useState(0)
  const [restoring, setRestoring] = useState<number | null>(null)

  // Reloaded after every save: the list shows the version just created.
  useEffect(() => {
    if (saveState !== 'saved') return
    let current = true
    call('model_versions', { projectId })
      .then((list) => {
        if (!current) return
        setVersions([...list].sort((a, b) => b.version - a.version))
        setError(null)
      })
      .catch((e) => current && setError(e))
    return () => {
      current = false
    }
  }, [projectId, saveState, reload])

  const restore = async (version: number) => {
    setRestoring(version)
    await attempt(async () => onRestore(await call('model_version_get', { projectId, version }), version), { success: t('versionRestored', { version }) })
    setRestoring(null)
  }

  if (error && !versions) return <ErrorState error={error} onRetry={() => setReload((n) => n + 1)} />
  if (!versions) return <LoadingState />
  return (
    <Section title={t('versionsTitle')} description={t('versionsText')} flush>
      <Table data-testid="model-versions">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4 text-right">{t('version')}</TableHead>
            <TableHead>{t('origin')}</TableHead>
            <TableHead>{t('when')}</TableHead>
            <TableHead className="pr-4" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {versions.map((v, i) => (
            <TableRow key={v.version}>
              <TableCell className="pl-4 text-right align-top font-medium tabular-nums">{v.version}</TableCell>
              <TableCell className="align-top whitespace-normal">
                {te.dyn(`modelOrigin.${v.origin}`)}
                {v.note && <div className="text-xs text-muted-foreground">{v.note}</div>}
                <div className="text-xs text-muted-foreground">{v.author}</div>
              </TableCell>
              <TableCell className="align-top text-xs text-muted-foreground">{formatDate(v.createdAt, t.locale, true)}</TableCell>
              <TableCell className="pr-4 text-right align-top">
                {i === 0 ? (
                  <Pill tone="accent">{t('current')}</Pill>
                ) : (
                  <Button variant="outline" size="sm" disabled={restoring !== null} onClick={() => restore(v.version)} data-testid={`version-restore-${v.version}`}>
                    {restoring === v.version ? <Spinner /> : <RotateCcwIcon data-icon="inline-start" />}
                    {t('restore')}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}
