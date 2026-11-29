import { useState } from 'react'
import { Field, FieldGrid, Section, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { SectionProps } from './section-props'

export function ProjectSection({ project, change }: SectionProps) {
  const t = useT('site')
  // The core rejects a project without a name: an empty field stays local, with the reason next to it.
  const [blankName, setBlankName] = useState<string | null>(null)
  const client = project.client

  return (
    <Section title={t('projectSection')}>
      <FieldGrid columns={2}>
        <Field label={t('projectName')} span={2} error={blankName !== null ? t('nameRequired') : undefined}>
          <TextField
            value={blankName ?? project.name}
            maxLength={120}
            onChange={(v) => {
              if (v.trim() === '') return setBlankName(v)
              setBlankName(null)
              change((p) => void (p.name = v))
            }}
          />
        </Field>
        <Field label={t('clientName')}>
          <TextField value={client.name} onChange={(v) => change((p) => void (p.client.name = v))} />
        </Field>
        <Field label={t('clientContact')}>
          <TextField value={client.contact} onChange={(v) => change((p) => void (p.client.contact = v))} />
        </Field>
        <Field label={t('clientPhone')}>
          <TextField type="tel" value={client.phone} onChange={(v) => change((p) => void (p.client.phone = v))} />
        </Field>
        <Field label={t('clientEmail')}>
          <TextField type="email" value={client.email} onChange={(v) => change((p) => void (p.client.email = v))} />
        </Field>
      </FieldGrid>
    </Section>
  )
}
