import { describe, expect, it } from 'vitest'
import { fileName, toArchive, zip } from '../src/visit/archive'
import { emptyHeat, emptyOpening, emptyVent, emptyVisit, missingOf, SHOTS, toModel, toProject, type Visit } from '../src/visit/visit'

const NOW = '2026-12-23T10:00:00'

/** A visit with only what the 3D model needs. */
function measured(): Visit {
  return { ...emptyVisit('visit-1', '2026-12-23', 'Ana'), name: 'Bodega Ñandú', use: 'warehouse', lengthM: 40, widthM: 20, eaveHeightM: 6 }
}

const names = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes).match(/(?:manifest|project|photos|models)\.json|photos\/[a-z0-9_]+\.[a-z]+/g)!

describe('what is missing', () => {
  it('only asks for name, use, length, width and height before making the file', () => {
    const blocking = missingOf(emptyVisit('a', '2026-12-23')).filter((m) => m.blocks).map((m) => m.label)
    expect(blocking).toEqual(['name', 'use', 'length', 'width', 'eaveHeight'])
    expect(missingOf(measured()).some((m) => m.blocks)).toBe(false)
  })

  it('tells an empty list from one nobody looked at, and points at the incomplete element', () => {
    const v = measured()
    expect(missingOf(v).map((m) => m.section)).toContain('heat')
    v.none.heat = true
    v.openings = [{ ...emptyOpening('gate'), wall: 'A', widthM: 4, heightM: 4 }, emptyOpening('window')]
    v.thermal = [{ key: 'p1', name: 'a.jpg', ext: 'jpg', hash: 'h', width: 640, height: 480, place: '', tempC: 50 }]
    const missing = missingOf(v)
    expect(missing.map((m) => m.section)).not.toContain('heat')
    expect(missing.filter((m) => m.section === 'openings').map((m) => m.item)).toEqual([2])
    expect(missing.filter((m) => m.section === 'thermal').map((m) => m.item)).toEqual([1])
  })
})

describe('the model of a visit', () => {
  it('assumes what was not measured and asks for it', () => {
    const m = toModel(measured(), 'es')!
    expect(m.envelope).toMatchObject({ ridgeHeightM: 8, wallAAzimuthDeg: 180 })
    expect(m.roof).toMatchObject({ shape: 'gable', ridgeAxis: 'length', material: 'fiber_cement', confidence: 0.4 })
    expect(m.questions.map((q) => [q.id, q.message?.key ?? q.text, q.critical])).toEqual([
      ['Q1', 'recon.question.ridge_height_unknown', false],
      ['Q2', 'recon.question.facade_bearing', true],
      ['Q3', '¿Qué teja tiene? Se supuso fibrocemento.', false],
    ])
    expect(toModel(emptyVisit('a', '2026-12-23'), 'es')).toBeNull()
  })

  it('turns watts into kilowatts, spreads alike elements and leaves out what does not work', () => {
    const v = { ...measured(), ridgeHeightM: 8, azimuthDeg: 360, notes: 'Piden menos ruido.' }
    v.openings = [
      { ...emptyOpening('gate'), wall: 'A', widthM: 4, heightM: 4.5, positionM: 10 },
      { ...emptyOpening('window'), wall: 'B', quantity: 4, widthM: 2, heightM: 1, sillHeightM: 3, openPct: 50 },
    ]
    v.heat = [{ ...emptyHeat(), description: 'Horno', powerW: 7500, surfaceTempC: 300, xM: 5, yM: 4 }, { ...emptyHeat(), description: 'Motor', quantity: 2, powerW: 1000, xM: 1, yM: 1 }]
    v.vents = [{ ...emptyVent('wind_turbine'), quantity: 6, throatCm: 60 }, { ...emptyVent('exhaust_fan'), flowM3h: 9000, diameterCm: 70, place: 'roof' }, { ...emptyVent('supply_fan'), quantity: 2, works: false }]
    const m = toModel(v, 'es')!
    expect(m.envelope.wallAAzimuthDeg).toBe(0)
    expect(m.openings.map((o) => [o.id, o.wall, o.positionM, o.openableFraction])).toEqual([['P1', 'A', 10, 1], ['V1', 'B', 2.5, 0.5], ['V2', 'B', 7.5, 0.5], ['V3', 'B', 12.5, 0.5], ['V4', 'B', 17.5, 0.5]])
    expect([m.openings[0]!.pendingFields, m.openings[1]!.pendingFields]).toEqual([[], ['positionM']])
    // With watts, the temperature typed before is not used.
    expect(m.heatSources.map((h) => [h.id, h.description, h.powerKw, h.surfaceTempC, h.xM])).toEqual([['H1', 'Horno', 7.5, null, 5], ['H2', 'Motor 1', 1, null, null], ['H3', 'Motor 2', 1, null, null]])
    expect(m.existingVentilation.map((x) => [x.id, x.kind, x.quantity, x.throatCm, x.flowM3h, x.onRoof])).toEqual([['X1', 'wind_turbine', 6, 60, null, false], ['X2', 'exhaust_fan', 1, null, 9000, true]])
    const notes = m.questions.at(-1)!
    // The notes are for the advisor: the client report leaves them out.
    expect([notes.resolved, notes.internal]).toEqual([true, true])
    expect(notes.answer).toContain('Piden menos ruido.')
    expect(notes.answer).toMatch(/sin funcionar: 2 ×/)
  })
})

describe('the file for Yuxi', () => {
  it('keeps the photos marked as not applicable', () => {
    const v = measured()
    v.photos = { facade_C: 'skipped', facade_A: 'taken', roof_outside: 'skipped' }
    expect(toProject(v, NOW).skippedShots).toEqual(['facade_C'])
    expect(SHOTS).toHaveLength(12)
  })

  it('is only made with the required data, and carries the thermal pictures it has', () => {
    const v = measured()
    expect(toArchive(emptyVisit('a', '2026-12-23'), [], 'es')).toBeNull()
    expect(fileName(v)).toBe('visita-bodega-nandu-2026-12-23.yuxi')
    v.thermal = ['p1', 'p2'].map((key) => ({ key, name: `${key}.jpg`, ext: 'jpg', hash: key, width: 640, height: 480, place: 'Techo', tempC: 52 }))
    const bytes = new ArrayBuffer(8)
    const archive = toArchive(v, [{ id: 'p1', visitId: v.id, original: bytes, file: bytes, thumbnail: bytes }], 'es', NOW)!
    // Each name appears twice: before its content and in the directory at the end.
    expect([...new Set(names(archive))]).toEqual(['manifest.json', 'project.json', 'photos.json', 'models.json', 'photos/p1.jpg', 'photos/p1_t.jpg', 'photos/p1_orig.jpg'])
    expect(new TextDecoder().decode(archive)).toContain('"thermal":{"place":"Techo","tempC":52}')
  })

  it('writes a zip with the checksum of its content', () => {
    const view = new DataView(zip([['a.txt', '123456789']]).buffer)
    expect(view.getUint32(0, true)).toBe(0x04034b50)
    expect(view.getUint32(14, true)).toBe(0xcbf43926)
  })
})
