// About: versions and where the data lives on this computer.

import { FolderOpenIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { KeyValue, Section } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { Logo } from '@/components/shell'
import { openFile } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { useSession } from '@/stores/session'

export function AboutTab() {
  const t = useT('settings')
  const ts = useT('shell')
  const tc = useT('common')
  const info = useSession((s) => s.info)
  const dataDir = info?.dataDir ?? ''
  return (
    <div className="flex max-w-3xl flex-col gap-4" data-testid="settings-about">
      <Section
        title={
          <span className="flex items-center gap-2">
            <Logo className="size-6 shrink-0" />
            {ts('appName')}
          </span>
        }
        description={ts('signInSubtitle')}
      >
        <KeyValue
          className="max-w-md"
          items={[
            [t('appVersion'), info?.appVersion ?? tc('emptyValue')],
            [t('engineVersion'), info?.engineVersion ?? tc('emptyValue')],
          ]}
        />
      </Section>
      <Section
        title={t('dataFolder')}
        description={t('dataFolderHint')}
        actions={
          <Button variant="outline" size="sm" disabled={!dataDir} onClick={() => attempt(() => openFile(dataDir))} data-testid="settings-open-data">
            <FolderOpenIcon />
            {t('openFolder')}
          </Button>
        }
      >
        <code className="block rounded-lg bg-muted px-3 py-2 font-mono text-xs break-all select-all">{dataDir || tc('emptyValue')}</code>
      </Section>
      <p className="text-xs leading-snug text-muted-foreground">{ts('statusOffline')}</p>
    </div>
  )
}
