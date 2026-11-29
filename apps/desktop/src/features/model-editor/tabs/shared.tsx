// Pieces shared by the tabs of the model inspector.

import { Notice } from '@yuxi/ui/components/fields'
import { useMessage } from '@yuxi/ui/i18n'
import type { BuildingModel, Finding } from '@yuxi/ui/lib/types'
import type { EditModel } from '../useModelDraft'

export interface TabProps {
  model: BuildingModel
  edit: EditModel
  /** Live validation of the draft. */
  findings: Finding[]
}

/** Findings about the given elements, right where they are edited. Errors first. */
export function ElementFindings({ findings, elements }: { findings: Finding[]; elements: string[] }) {
  const say = useMessage()
  const own = findings.filter((finding) => elements.includes(finding.element)).sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'))
  if (own.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {own.map((finding, i) => (
        <Notice key={i} tone={finding.severity === 'error' ? 'danger' : 'warning'}>
          {say(finding.message)}
        </Notice>
      ))}
    </div>
  )
}

/** Small bordered card for one item of a list (a heat source, a question). */
export const ITEM_CARD = 'flex flex-col gap-3 rounded-lg border bg-card p-3'
/** Added to the card of the element selected in the 3D view. */
export const SELECTED_CARD = 'border-primary ring-2 ring-primary/20'
