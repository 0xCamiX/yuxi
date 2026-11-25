import { useEffect, useState } from 'react'
import { PRINT_THEME, readViewportTheme, watchTheme, type ViewportTheme } from './scene/theme'

/**
 * Background and ink colours of the viewport for the current app theme. They
 * are read at mount and again whenever the theme class of the document
 * changes. `print` keeps the fixed light look used for report captures.
 */
export function useViewportTheme(print: boolean): ViewportTheme {
  const [theme, setTheme] = useState<ViewportTheme>(() => (print ? PRINT_THEME : readViewportTheme()))
  useEffect(() => {
    if (print) {
      setTheme(PRINT_THEME)
      return
    }
    const update = () =>
      setTheme((current) => {
        const next = readViewportTheme()
        return next.background === current.background && next.dark === current.dark ? current : next
      })
    update()
    return watchTheme(update)
  }, [print])
  return theme
}
