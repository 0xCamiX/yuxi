// The two layouts every project step uses, so the workspace reads as one tool:
//
// - `StepScroll`: a scrolling column of sections (site data, photos, climate, report).
// - `StepSplit`: a viewport (3D or plan) beside a resizable inspector (model,
//   simulation, proposal). The split position is remembered across steps and
//   sessions, so the user arranges the workspace once.

import type { ReactNode } from 'react'
import { cn } from 'cn'
import { useDefaultLayout } from 'react-resizable-panels'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'

const WIDTH = { narrow: 'max-w-3xl', default: 'max-w-5xl', wide: 'max-w-7xl' }

export function StepScroll({ width = 'default', className, children }: { width?: keyof typeof WIDTH; className?: string; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className={cn('mx-auto flex w-full flex-col gap-4 px-6 py-5', WIDTH[width], className)}>{children}</div>
    </div>
  )
}

export function StepSplit({ viewport, inspector, inspectorLabel }: {
  /** Fills the left panel; position overlays inside it with `ViewportOverlay`. */
  viewport: ReactNode
  /** Right panel; give it its own header/tabs and let the body scroll with `InspectorBody`. */
  inspector: ReactNode
  inspectorLabel?: string
}) {
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: 'yuxi.workspace.split', storage: localStorage })
  return (
    <ResizablePanelGroup orientation="horizontal" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged} className="h-full">
      <ResizablePanel id="viewport" defaultSize="62" minSize="35" className="relative bg-viewport">
        {viewport}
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

const CORNER = { 'top-left': 'top-3 left-3', 'top-right': 'top-3 right-3 justify-end', 'bottom-left': 'bottom-3 left-3 items-end', 'bottom-right': 'bottom-3 right-3 items-end justify-end', 'top-center': 'top-3 left-1/2 -translate-x-1/2 justify-center' }

/** Floating group of controls or a legend over the viewport. */
export function ViewportOverlay({ corner, className, children }: { corner: keyof typeof CORNER; className?: string; children: ReactNode }) {
  return <div className={cn('pointer-events-none absolute z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap gap-2 *:pointer-events-auto', CORNER[corner], className)}>{children}</div>
}

/** Translucent surface for controls drawn over the viewport. */
export function Glass({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('flex items-center gap-1 rounded-lg border bg-background/85 p-1 text-xs shadow-sm backdrop-blur', className)}>{children}</div>
}
