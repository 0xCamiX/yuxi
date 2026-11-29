// The four walls: where each one faces, what it is made of and whether it is
// shared with a neighbour (a party wall takes no openings and no wind).

import { Checkbox } from '@yuxi/ui/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { Section, SelectField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { compassPoint, wallAzimuth } from '@yuxi/ui/lib/format'
import { wallLength, WALLS } from '@yuxi/ui/lib/geometry'
import { useUnits } from '@yuxi/ui/lib/units'
import { useEnumOptions, WALL_MATERIALS } from '../options'
import type { TabProps } from './shared'

export function WallsTab({ model, edit }: TabProps) {
  const t = useT('model')
  const te = useT('enums')
  const f = useUnits()
  const options = useEnumOptions()
  return (
    <Section title={t('wallsTitle')} description={t('wallsText')} flush>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t('wall')}</TableHead>
            <TableHead>{t('faces')}</TableHead>
            <TableHead>{t('material')}</TableHead>
            <TableHead className="pr-4 text-center">{t('partyWall')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {WALLS.map((id) => {
            const openings = model.openings.filter((o) => o.wall === id).length
            return (
              <TableRow key={id}>
                <TableCell className="pl-4">
                  <span className="font-medium">{id}</span> <span className="text-muted-foreground tabular-nums">{f.length(wallLength(model, id), 1)}</span>
                  <div className="text-xs text-muted-foreground">{t.n('openingsCount', openings)}</div>
                </TableCell>
                <TableCell>{te.dyn(`compass.${compassPoint(wallAzimuth(id, model.envelope.wallAAzimuthDeg))}`)}</TableCell>
                <TableCell>
                  <SelectField size="sm" aria-label={t('wallMaterialOf', { wall: id })} value={model.walls[id].material} options={options('wallMaterial', WALL_MATERIALS)} onChange={(v) => edit((m) => (m.walls[id].material = v))} />
                </TableCell>
                <TableCell className="pr-4 text-center">
                  <Tip label={t('partyWallHint')}>
                    <Checkbox aria-label={t('partyWallOf', { wall: id })} checked={model.walls[id].partyWall} onCheckedChange={(v) => edit((m) => (m.walls[id].partyWall = v === true), { atomic: true })} />
                  </Tip>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Section>
  )
}
