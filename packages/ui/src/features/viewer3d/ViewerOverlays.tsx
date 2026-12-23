// Controls and legends drawn over the 3D view. Hidden in `bare` mode.

import { FlameIcon, HouseIcon, Maximize2Icon, Minimize2Icon, PauseIcon, PersonStandingIcon, PlayIcon, RulerIcon, ScanIcon, SliceIcon, ZoomInIcon, ZoomOutIcon, type LucideIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@yuxi/ui/components/ui/popover'
import { Slider } from '@yuxi/ui/components/ui/slider'
import { IconButton, Tip } from '@yuxi/ui/components/fields'
import { Glass, ViewportOverlay, type ViewportExpansion } from '@yuxi/ui/components/viewport'
import { useMessage, useT } from '@yuxi/ui/i18n'
import type { FlowField } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { PERSON_HEIGHT_M, type ColorBy } from './contract'
import type { HeatLabels } from './scene/building'
import { PALETTE_GRADIENT } from './scene/colors'
import { speedScaleMax, temperatureRange } from './scene/particles'
import { HEAT_UNITS, useHeatUnit } from '@yuxi/ui/lib/heat'

export interface ViewOptions {
  /** Opaque roof; off shows the interior through a faint shell. */
  roof: boolean
  dimensions: boolean
  person: boolean
  /** Section cut, as a share of the width measured from wall A (0 = none). */
  cut: number
  heatLabels: HeatLabels
  /** Warm air rising off the heat sources. */
  heatAir: boolean
}

/** How much one press of a zoom button changes the camera's distance. */
const ZOOM_STEP = 1.35

/** The building opens with its roof on, as it is seen from outside; the house button lifts it. */
export const DEFAULT_VIEW: ViewOptions = { roof: true, dimensions: true, person: true, cut: 0, heatLabels: 'small', heatAir: true }
export const HEAT_LABELS: HeatLabels[] = ['large', 'small', 'hidden']
export const MAX_CUT = 0.95

function ToggleButton({ icon, label, keys, pressed, onToggle, testId }: { icon: LucideIcon; label: string; keys: string; pressed: boolean; onToggle: () => void; testId: string }) {
  return <IconButton icon={icon} label={label} keys={keys} side="bottom" variant={pressed ? 'secondary' : 'ghost'} aria-pressed={pressed} onClick={onToggle} data-testid={testId} />
}

export function ViewerControls({ view, onChange, onFit, particles, paused, onTogglePause, expansion, heat, onZoom }: {
  view: ViewOptions
  onChange: (patch: Partial<ViewOptions>) => void
  onFit: () => void
  /** A flow field is animating: offers pause. */
  particles: boolean
  paused: boolean
  onTogglePause: () => void
  /** The host can show the view on the whole screen: offers it. */
  expansion: ViewportExpansion | null
  /** The building has heat sources on the plan: offers the size of their labels. */
  heat: boolean
  /** Offers to come closer and move away; the factor scales the camera's distance. */
  onZoom?: (factor: number) => void
}) {
  const heatUnit = useHeatUnit((x) => x.unit)
  const setHeatUnit = useHeatUnit((x) => x.setUnit)
  const t = useT('viewer')
  const f = useUnits()
  return (
    // Top-left: the steps that host the viewer put their own switches top-right.
    <ViewportOverlay corner="top-left">
      <Glass>
        <IconButton icon={ScanIcon} label={t('fit')} keys="f" side="bottom" onClick={onFit} data-testid="viewer-fit" />
        {onZoom && (
          <>
            <IconButton icon={ZoomInIcon} label={t('zoomIn')} side="bottom" onClick={() => onZoom(1 / ZOOM_STEP)} data-testid="viewer-zoom-in" />
            <IconButton icon={ZoomOutIcon} label={t('zoomOut')} side="bottom" onClick={() => onZoom(ZOOM_STEP)} data-testid="viewer-zoom-out" />
          </>
        )}
        <ToggleButton icon={HouseIcon} label={t('roof')} keys="r" pressed={view.roof} onToggle={() => onChange({ roof: !view.roof })} testId="viewer-roof" />
        <ToggleButton icon={RulerIcon} label={t('dimensions')} keys="m" pressed={view.dimensions} onToggle={() => onChange({ dimensions: !view.dimensions })} testId="viewer-dimensions" />
        <ToggleButton icon={PersonStandingIcon} label={t('person', { height: f.length(PERSON_HEIGHT_M, 2) })} keys="h" pressed={view.person} onToggle={() => onChange({ person: !view.person })} testId="viewer-person" />
        <Popover>
          <Tip label={t('cut')} side="bottom">
            <PopoverTrigger asChild>
              <Button variant={view.cut > 0 ? 'secondary' : 'ghost'} size="icon-sm" aria-label={t('cut')} data-testid="viewer-cut">
                <SliceIcon />
              </Button>
            </PopoverTrigger>
          </Tip>
          <PopoverContent align="start" className="w-64">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-medium">{t('cut')}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{t('cutValue', { percent: f.num(view.cut * 100, 0) })}</span>
            </div>
            <Slider aria-label={t('cut')} min={0} max={MAX_CUT} step={0.01} value={[view.cut]} onValueChange={([cut]) => onChange({ cut })} />
            <p className="text-xs leading-snug text-muted-foreground">{t('cutHint')}</p>
          </PopoverContent>
        </Popover>
        {heat && (
          <Popover>
            <Tip label={t('heatLabels')} keys="l" side="bottom">
              <PopoverTrigger asChild>
                <Button variant={view.heatLabels === 'large' ? 'ghost' : 'secondary'} size="icon-sm" aria-label={t('heatLabels')} data-testid="viewer-heat-labels">
                  <FlameIcon />
                </Button>
              </PopoverTrigger>
            </Tip>
            <PopoverContent align="start" className="w-64">
              <span className="text-sm font-medium">{t('heatLabels')}</span>
              <div role="group" aria-label={t('heatLabels')} className="grid grid-cols-3 gap-1">
                {HEAT_LABELS.map((option) => (
                  <Button key={option} size="sm" variant={view.heatLabels === option ? 'secondary' : 'ghost'} aria-pressed={view.heatLabels === option} data-testid={`viewer-heat-labels-${option}`} onClick={() => onChange({ heatLabels: option })}>
                    {t(`heatLabels.${option}`)}
                  </Button>
                ))}
              </div>
              <p className="text-xs leading-snug text-muted-foreground">{t('heatLabelsHint')}</p>
              <span className="mt-2 text-sm font-medium">{t('heatAir')}</span>
              <div role="group" aria-label={t('heatAir')} className="grid grid-cols-2 gap-1">
                {[true, false].map((on) => (
                  <Button key={String(on)} size="sm" variant={view.heatAir === on ? 'secondary' : 'ghost'} aria-pressed={view.heatAir === on} data-testid={`viewer-heat-air-${on ? 'on' : 'off'}`} onClick={() => onChange({ heatAir: on })}>
                    {on ? t('heatAirOn') : t('heatAirOff')}
                  </Button>
                ))}
              </div>
              <p className="text-xs leading-snug text-muted-foreground">{t('heatAirHint')}</p>
              <span className="mt-2 text-sm font-medium">{t('heatUnit')}</span>
              <div role="group" aria-label={t('heatUnit')} className="grid grid-cols-2 gap-1">
                {HEAT_UNITS.map((unit) => (
                  <Button key={unit} size="sm" variant={heatUnit === unit ? 'secondary' : 'ghost'} aria-pressed={heatUnit === unit} data-testid={`viewer-heat-unit-${unit}`} onClick={() => setHeatUnit(unit)}>
                    {unit}
                  </Button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        )}
        {particles && <IconButton icon={paused ? PlayIcon : PauseIcon} label={paused ? t('resume') : t('pause')} keys="space" side="bottom" aria-pressed={paused} onClick={onTogglePause} data-testid="viewer-pause" />}
        {expansion && (
          <IconButton
            icon={expansion.expanded ? Minimize2Icon : Maximize2Icon}
            label={expansion.expanded ? t('exitFullscreen') : t('fullscreen')}
            keys="shift+f"
            side="bottom"
            variant={expansion.expanded ? 'secondary' : 'ghost'}
            aria-pressed={expansion.expanded}
            onClick={expansion.toggle}
            data-testid="viewer-fullscreen"
          />
        )}
      </Glass>
    </ViewportOverlay>
  )
}

/** Colour scale of the particles and the reminder that the animation is illustrative. */
export function ViewerLegend({ field, colorBy }: { field: FlowField; colorBy: ColorBy }) {
  const t = useT('viewer')
  const f = useUnits()
  const say = useMessage()
  const [coolest, hottest] = temperatureRange(field)
  return (
    <>
      <ViewportOverlay corner="bottom-left">
        <Glass className="flex-col items-stretch gap-1 px-2.5 py-2">
          {field.notice ? (
            <span className="max-w-xs font-medium">{say(field.notice)}</span>
          ) : (
            <>
              <span className="font-medium">{colorBy === 'temperature' ? t('legendTemperature') : t('legendSpeed')}</span>
              <div className="h-2 w-44 rounded-full" style={{ background: PALETTE_GRADIENT }} aria-hidden />
              <div className="flex justify-between gap-4 text-muted-foreground tabular-nums">
                {colorBy === 'temperature' ? (
                  <>
                    <span>{t('legendFresh', { value: f.temp(coolest) })}</span>
                    <span>{t('legendOrMore', { value: f.temp(hottest) })}</span>
                  </>
                ) : (
                  <>
                    <span>{f.windMs(0, 0)}</span>
                    <span>{t('legendOrMore', { value: f.windMs(speedScaleMax(field), 2) })}</span>
                  </>
                )}
              </div>
            </>
          )}
        </Glass>
      </ViewportOverlay>
      <ViewportOverlay corner="bottom-right">
        {/* On a phone-wide screen (the page of a shared link) it would cover the legend; the page says it in its own words. */}
        <Glass className="max-w-xs min-w-0 flex-1 basis-56 px-2.5 py-2 leading-snug text-muted-foreground max-sm:hidden">{t('illustrative')}</Glass>
      </ViewportOverlay>
    </>
  )
}
