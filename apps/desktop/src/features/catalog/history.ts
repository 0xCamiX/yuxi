// Turns an audit-trail entry (two snapshots of a catalog record) into the list
// of fields that changed, in plain words and in the user's language.

import { useMemo } from 'react'
import { useT } from '@yuxi/ui/i18n'
import type { CatalogChange } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { useSession } from '@/stores/session'
import { flexNum } from './model'

export interface ChangeLine {
  label: string
  before: string
  after: string
}

export interface ChangeSummary {
  /** Set for a creation: the name the record was created with. */
  createdName: string | null
  lines: ChangeLine[]
}

const MAX_TEXT = 48
const PRICES = ['price', 'pricePerM2', 'laborPrice', 'laborPricePerM2']

/** `describe(change)` for the history views. */
export function useChangeDescriber(): (change: CatalogChange) => ChangeSummary {
  const t = useT('catalog')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const currency = useSession((s) => s.info?.currency ?? 'USD')

  return useMemo(() => {
    const fieldLabel = (field: string) => {
      const key = `field.${field}`
      const label = t.dyn(key)
      return label === key ? field : label
    }
    const curveText = (value: unknown) => {
      if (!Array.isArray(value)) return t('historyNoCurve')
      const flows = value.map((p: unknown) => (p && typeof p === 'object' && 'flowM3h' in p && typeof p.flowM3h === 'number' ? p.flowM3h : 0))
      return t('historyCurve', { count: value.length, flow: f.num(Math.max(0, ...flows)) })
    }
    const valueText = (field: string, value: unknown): string => {
      const price = PRICES.includes(field)
      if (value === null || value === undefined || value === '') return price ? tc('toBeDefined') : t('historyEmpty')
      if (field === 'curve') return curveText(value)
      if (typeof value === 'boolean') return value ? tc('yes') : tc('no')
      if (typeof value === 'number') return price ? f.money(value, currency) : field === 'surfaceReductionC' ? f.tempDelta(value) : flexNum(f, value)
      if (field === 'testMaterial' && typeof value === 'string') return te.dyn(`roofMaterial.${value}`)
      if (field === 'testTone' && typeof value === 'string') return te.dyn(`tone.${value}`)
      if (typeof value === 'string') return t('historyQuoted', { text: value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT - 2)}…` : value })
      if (Array.isArray(value)) {
        if (value.length === 0) return tc('none')
        return value.map((item) => (field === 'roofMaterials' && typeof item === 'string' ? te.dyn(`roofMaterial.${item}`) : String(item))).join(', ')
      }
      return JSON.stringify(value)
    }

    return ({ before, after }) => {
      if (!after) return { createdName: null, lines: [] }
      if (!before) return { createdName: typeof after.name === 'string' ? after.name : '', lines: [] }
      const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => k !== 'id')
      const lines = fields
        .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
        .map((k) => ({ label: fieldLabel(k), before: valueText(k, before[k]), after: valueText(k, after[k]) }))
      return { createdName: null, lines }
    }
  }, [t, tc, te, f, currency])
}
