// Builds the language and units a report is issued in. It can differ from the
// UI language: a Spanish-speaking advisor can issue an English report.

import { renderMessage, translate, type Dictionary } from '@yuxi/ui/i18n'
import type { Locale, UnitPrefs } from '@yuxi/ui/lib/types'
import { createFormatter } from '@yuxi/ui/lib/units'
import type { ReportText } from './pdf-kit'

export function reportText(locale: Locale, units: UnitPrefs): ReportText {
  const f = createFormatter(units, locale)
  return {
    f,
    t: (key, params) => translate(locale, 'report', key, params),
    label: (prefix, value) => translate(locale, 'enums', `${prefix}.${value}` as keyof Dictionary['enums'] & string),
    say: (message) => renderMessage(message, locale, f),
  }
}
