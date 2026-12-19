// The 3D view of a shared link: the same viewer as the desktop app, fed with
// the snapshot. Loaded on its own (three.js is most of the page's weight),
// and the air paths arrive after it.

import { useEffect, useMemo, useState } from 'react'
import { Viewer3D } from '@yuxi/ui/features/viewer3d/Viewer3D'
import { SHARE_FILES, type Catalog, type FlowField, type ShareSnapshot } from '@yuxi/ui/lib/types'

export type Variant = 'current' | 'proposed'

export default function Scene({ snapshot, token, variant, expanded = false }: { snapshot: ShareSnapshot; token: string; variant: Variant; expanded?: boolean }) {
  const [fields, setFields] = useState<Partial<Record<Variant, FlowField>>>({})

  useEffect(() => {
    let current = true
    const load = async (which: Variant, name: string) => {
      if (!snapshot.files.includes(name)) return
      const response = await fetch(`/api/v1/view/${token}/files/${name}`)
      if (!response.ok) return
      const field = (await response.json()) as FlowField
      if (current) setFields((loaded) => ({ ...loaded, [which]: field }))
    }
    // Without its air path the building still shows: a failed download is not an error to the client.
    load('current', SHARE_FILES.fieldCurrent).catch(() => undefined)
    load('proposed', SHARE_FILES.fieldProposed).catch(() => undefined)
    return () => {
      current = false
    }
  }, [snapshot, token])

  const design = snapshot.scenarios.find((s) => s.id === snapshot.designScenarioId) ?? snapshot.scenarios[0] ?? null
  const result = (variant === 'proposed' ? snapshot.proposed : snapshot.current)?.find((r) => r.scenarioId === design?.id) ?? null
  const catalog = useMemo<Catalog>(() => ({ turbines: snapshot.turbines, bases: [], coatings: [], fans: [] }), [snapshot])

  return (
    <Viewer3D
      model={snapshot.model}
      proposal={variant === 'proposed' ? snapshot.proposal : null}
      catalog={catalog}
      field={fields[variant] ?? null}
      scenario={design}
      // The heads turn as fast as the wind of the design scenario drives them.
      spin={result ? { windMs: result.assumptions.turbineWindMs, fraction: result.assumptions.spinFraction } : null}
      roof={result ? { aboveC: result.roof.outerSurfaceTempC, belowC: result.roof.innerSurfaceTempC, heatFluxWm2: result.roof.heatFluxWm2, outdoorC: result.outdoorTempC, measured: false } : null}
      heatPowerKw={result ? Object.fromEntries(result.heatSources.map((h) => [h.id, h.powerKw])) : null}
      // Small labels: on a wide page the plates would cover the building.
      labelScale={0.6}
      // The page is a document: a wheel turn or a swipe on the view keeps scrolling it,
      // except on the whole screen, where there is nothing to scroll and the wheel zooms.
      scrollsWithPage={!expanded}
      zoomButtons
    />
  )
}
