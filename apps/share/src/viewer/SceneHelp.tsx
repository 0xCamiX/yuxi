// How to use the 3D view, for a client who has never seen it: how to turn it,
// come closer and move it, with the mouse or with the fingers, and what each
// button does, with the same icon it has on the view.

import { FlameIcon, HouseIcon, Maximize2Icon, MoveIcon, PauseIcon, PersonStandingIcon, Rotate3dIcon, RulerIcon, ScanIcon, SliceIcon, ZoomInIcon, type LucideIcon } from 'lucide-react'
import { cn } from 'cn'
import { useT } from '@yuxi/ui/i18n'

const isMac = /Mac|iP(hone|ad|od)/.test(navigator.userAgent)

export function SceneHelp({ id, expanded, compares, heat, air, className }: {
  id: string
  /** The view fills the screen: the wheel zooms and one finger turns it any way. */
  expanded: boolean
  /** The page offers the building today and with the proposal. */
  compares: boolean
  /** The building has heat sources on the plan: their button shows. */
  heat: boolean
  /** The moving air came with the link: it can be paused. */
  air: boolean
  className?: string
}) {
  const t = useT('share')
  // A phone or a tablet is told about fingers; a computer, about the mouse.
  const touch = window.matchMedia('(pointer: coarse)').matches
  const gestures: [LucideIcon, string, string][] = [
    [Rotate3dIcon, t('pageHelpTurn'), touch ? t(expanded ? 'pageHelpTurnTouchFull' : 'pageHelpTurnTouch') : t('pageHelpTurnMouse')],
    [ZoomInIcon, t('pageHelpZoom'), touch ? t('pageHelpZoomTouch') : expanded ? t('pageHelpZoomMouseFull') : t('pageHelpZoomMouse', { key: isMac ? '⌘' : 'Ctrl' })],
    [MoveIcon, t('pageHelpMove'), t(touch ? 'pageHelpMoveTouch' : 'pageHelpMoveMouse')],
  ]
  const buttons: [LucideIcon, string, string][] = [
    [HouseIcon, t('pageHelpRoof'), t('pageHelpRoofText')],
    [SliceIcon, t('pageHelpCut'), t('pageHelpCutText')],
    [ScanIcon, t('pageHelpFit'), t('pageHelpFitText')],
    [RulerIcon, t('pageHelpSizes'), t('pageHelpSizesText')],
    [PersonStandingIcon, t('pageHelpPerson'), t('pageHelpPersonText')],
  ]
  if (heat) buttons.push([FlameIcon, t('pageHelpHeat'), t('pageHelpHeatText')])
  if (air) buttons.push([PauseIcon, t('pageHelpPause'), t('pageHelpPauseText')])
  buttons.push([Maximize2Icon, t('pageHelpFull'), t('pageHelpFullText')])

  const list = (title: string, rows: [LucideIcon, string, string][], columns: string) => (
    <div className="flex flex-col gap-2">
      <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h4>
      <ul className={cn('grid gap-x-5 gap-y-2.5', columns)}>
        {rows.map(([Icon, name, text]) => (
          <li key={name} className="flex items-start gap-2.5">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-background">
              <Icon className="size-4" aria-hidden />
            </span>
            <span className="text-sm leading-snug">
              <span className="font-medium">{name}.</span> <span className="text-muted-foreground">{text}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )

  return (
    <div id={id} className={cn('flex flex-col gap-4 rounded-xl border bg-card p-4', className)} data-testid="share-help-panel">
      {list(t(touch ? 'pageHelpFingers' : 'pageHelpMouse'), gestures, 'sm:grid-cols-3')}
      {list(t('pageHelpButtons'), buttons, 'sm:grid-cols-2')}
      {compares && <p className="text-sm leading-snug text-muted-foreground">{t('pageHelpCompare')}</p>}
    </div>
  )
}
