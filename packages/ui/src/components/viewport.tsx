// What is drawn over a viewport (the 3D view or the roof plan), and what the
// place that hosts a viewport offers to what is shown inside it: the whole
// screen, and somewhere to register its keys. The desktop workspace offers
// both. The page of a shared link offers neither: there the view never fills
// the screen and listens for its own keys.

import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { cn } from 'cn'
import { combo, isTyping, overlayOpen } from '@yuxi/ui/lib/keys'

/** The viewport shown over everything else, on the whole screen. */
export interface ViewportExpansion {
  expanded: boolean
  toggle: () => void
}

/** A key that acts on what the viewport shows. */
export interface ViewportKey {
  id: string
  /** Named as in `lib/keys`. */
  keys: string
  /** Already translated. */
  label: string
  run: () => void
  /** The key has a listener of its own; it is only listed, for a host that shows its keys. */
  passive?: boolean
}

export interface ViewportHost {
  expansion: ViewportExpansion
  /** Takes the keys for as long as they apply; returns how to give them back. */
  bindKeys: (keys: ViewportKey[]) => () => void
}

const HostContext = createContext<ViewportHost | null>(null)

export const ViewportHostProvider = HostContext.Provider

/** For what is drawn inside a viewport: whether it fills the screen, and how to switch. Null where the host cannot do it. */
export const useViewportExpansion = () => useContext(HostContext)?.expansion ?? null

/** Without a host the keys are heard on the window, where a plain key yields to a field being typed in and to an open dialog, menu or list. */
export function listenOnWindow(keys: ViewportKey[]): () => void {
  if (keys.length === 0) return () => {}
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return
    const pressed = combo(e)
    const key = keys.find((k) => !k.passive && k.keys === pressed)
    if (!key || isTyping(e.target) || overlayOpen()) return
    e.preventDefault()
    key.run()
  }
  window.addEventListener('keydown', onKeyDown)
  return () => window.removeEventListener('keydown', onKeyDown)
}

/** Keys that act on the viewport while the calling component is mounted. */
export function useViewportKeys(keys: ViewportKey[], deps: unknown[] = []) {
  const bind = useContext(HostContext)?.bindKeys ?? listenOnWindow
  useEffect(() => {
    return bind(keys)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bind, ...deps])
}

const CORNER = { 'top-left': 'top-3 left-3', 'top-right': 'top-3 right-3 justify-end', 'bottom-left': 'bottom-3 left-3 items-end', 'bottom-right': 'bottom-3 right-3 items-end justify-end', 'top-center': 'top-3 left-1/2 -translate-x-1/2 justify-center', 'bottom-center': 'bottom-3 left-1/2 -translate-x-1/2 items-end justify-center' }

/** Floating group of controls or a legend over the viewport. */
export function ViewportOverlay({ corner, className, children }: { corner: keyof typeof CORNER; className?: string; children: ReactNode }) {
  return <div className={cn('pointer-events-none absolute z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap gap-2 *:pointer-events-auto', CORNER[corner], className)}>{children}</div>
}

/** Translucent surface for controls drawn over the viewport. */
export function Glass({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('flex items-center gap-1 rounded-lg border bg-background/85 p-1 text-xs shadow-sm backdrop-blur', className)}>{children}</div>
}
