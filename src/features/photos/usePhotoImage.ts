// Photo previews. Thumbnails never change, so each is requested once per
// session and only when its card scrolls into view.

import { useCallback, useEffect, useRef, useState } from 'react'
import { call } from '@/lib/api'

const thumbnails = new Map<string, string>()

/** Data URL of a photo, or `null` while it loads. `full` asks for the analysis copy (not cached: it is large). */
export function usePhotoImage(id: string | null, full = false, enabled = true): string | null {
  const [url, setUrl] = useState<string | null>(id && !full ? (thumbnails.get(id) ?? null) : null)
  useEffect(() => {
    const cached = id && !full ? thumbnails.get(id) : undefined
    setUrl(cached ?? null)
    if (!id || cached || !enabled) return
    let current = true
    call('photo_image', { id, full })
      .then((r) => {
        if (!full) thumbnails.set(id, r.url)
        if (current) setUrl(r.url)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [id, full, enabled])
  return url
}

/** `[ref, seen]`: `seen` turns true the first time the element is near the viewport, and stays. */
export function useSeen<T extends Element>(): [(element: T | null) => void, boolean] {
  const [seen, setSeen] = useState(false)
  const observer = useRef<IntersectionObserver | null>(null)
  const ref = useCallback((element: T | null) => {
    observer.current?.disconnect()
    if (!element) return
    observer.current = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        setSeen(true)
        observer.current?.disconnect()
      },
      { rootMargin: '300px' },
    )
    observer.current.observe(element)
  }, [])
  return [ref, seen]
}
