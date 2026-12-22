// The two layouts every project step uses, so the workspace reads as one tool:
//
// - `StepScroll`: a scrolling column of sections (site data, photos, climate, report).
// - `StepSplit`: a viewport (3D or plan) beside a resizable inspector (model,
//   simulation, proposal). The split position is remembered across steps and
//   sessions, so the user arranges the workspace once. The viewport can be
//   expanded to fill the whole screen.

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { useDefaultLayout } from 'react-resizable-panels'
import { ViewportBars, ViewportHostProvider, type ViewportHost, type ViewportKey } from '@yuxi/ui/components/viewport'
import { useT } from '@yuxi/ui/i18n'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { enterFullscreen } from '@/lib/fullscreen'
import { registerShortcuts, useShortcuts } from '@/lib/shortcuts'

const WIDTH = { narrow: 'max-w-3xl', default: 'max-w-5xl', wide: 'max-w-7xl' }

export function StepScroll({ width = 'default', className, children }: { width?: keyof typeof WIDTH; className?: string; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className={cn('mx-auto flex w-full flex-col gap-4 px-6 py-5', WIDTH[width], className)}>{children}</div>
    </div>
  )
}

/** The keys of what the viewport shows join the app's shortcuts: the palette and the help dialog list them with the rest. */
const bindKeys = (keys: ViewportKey[]) => registerShortcuts(keys.map((key) => ({ ...key, group: 'viewer' as const })))

export function StepSplit({ viewport, inspector, inspectorLabel }: {
  /** Fills the left panel; position overlays inside it with `ViewportOverlay`. It can fill the whole screen: see `useViewportExpansion`. */
  viewport: ReactNode
  /** Right panel; give it its own header/tabs and let the body scroll with `InspectorBody`. */
  inspector: ReactNode
  inspectorLabel?: string
}) {
  const t = useT('viewer')
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: 'yuxi.workspace.split', storage: localStorage })
  const [expanded, setExpanded] = useState(false)
  const host = useMemo<ViewportHost>(() => ({ expansion: { expanded, toggle: () => setExpanded((current) => !current) }, bindKeys }), [expanded])

  // The window follows: full screen while the viewport is expanded, back to what it was afterwards.
  useEffect(() => {
    if (!expanded) return
    let restore: (() => void) | null = null
    let left = false
    enterFullscreen().then((back) => {
      if (left) back()
      else restore = back
    })
    // A browser leaves full screen on its own with Escape: the viewport goes back with it.
    const onChange = () => {
      if (!document.fullscreenElement) setExpanded(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      left = true
      document.removeEventListener('fullscreenchange', onChange)
      restore?.()
    }
  }, [expanded])
  useShortcuts(expanded ? [{ id: 'viewport.collapse', keys: 'escape', group: 'viewer', label: t('exitFullscreen'), palette: false, run: () => setExpanded(false) }] : [], [expanded, t])

  return (
    <ResizablePanelGroup orientation="horizontal" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged} className="h-full">
      <ResizablePanel id="viewport" defaultSize="62" minSize="35" className="relative bg-viewport">
        <ViewportHostProvider value={host}>
          {/* The same element in both states, so expanding never restarts the 3D view. */}
          <div className={cn('bg-viewport', expanded ? 'fixed inset-0 z-50' : 'absolute inset-0')} data-testid="step-viewport" data-expanded={expanded || undefined}>
            <ViewportBars>{viewport}</ViewportBars>
          </div>
        </ViewportHostProvider>
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel id="inspector" defaultSize="38" minSize={340} maxSize="60">
        <aside aria-label={inspectorLabel} className="flex h-full min-w-0 flex-col overflow-hidden bg-background">
          {inspector}
        </aside>
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}

/** Scrolling body of an inspector, under its fixed header or tab list. */
export function InspectorBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4', className)}>{children}</div>
}
