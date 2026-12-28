import { describe, expect, it } from 'vitest'
import { logEntry, memberLogEntry } from './changeLog'
import { emptyData, putOp, type WriteOp } from './types'

const by = 'anna@example.com'
const trip = { id: 't1', startDate: '2027-01-10', km: 100, personIds: ['a'], createdAt: '', updatedAt: '' }
const data = { ...emptyData(), trips: [trip] }

describe('Änderungslog', () => {
  it('Anlegen, Ändern und Löschen mit Stand vorher und nachher', () => {
    const e = logEntry([putOp('trips', { ...trip, id: 't2' }), putOp('trips', { ...trip, km: 200 } as typeof trip), { type: 'delete', table: 'trips', id: 't1' }], data, by)
    expect(e).toMatchObject({ by, app: expect.any(String), at: expect.stringMatching(/^\d{4}-.*Z$/) })
    expect(e.bulk).toBeUndefined()
    expect(e.changes.map((c) => [c.id, c.before && JSON.parse(c.before).km, c.after && JSON.parse(c.after).km])).toEqual([['t2', null, 100], ['t1', 100, 200], ['t1', 100, null]])
    expect(JSON.parse(e.changes[2].before!)).toEqual(trip) // vollständig, zum Wiederherstellen
  })
  it('große Vorgänge werden nur gezählt', () => {
    const ops: WriteOp[] = [...Array.from({ length: 30 }, (_, i) => putOp('trips', { id: `n${i}` })), { type: 'delete', table: 'persons', id: 'p' }]
    expect(logEntry(ops, data, by)).toMatchObject({ changes: [], bulk: { trips: { put: 30, delete: 0 }, persons: { put: 0, delete: 1 } } })
  })
  it('zu große Datensätze verhindern das Speichern nicht (Firestore-Grenze 1 MiB)', () => {
    const e = logEntry([putOp('settings', { id: 'x', value: 'ä'.repeat(900_000) } as { id: string })], data, by)
    expect(e.bulk).toEqual({ settings: { put: 1, delete: 0 } })
    expect(JSON.stringify(e).length).toBeLessThan(1000)
  })
  it('abgeschlossene Abrechnung: Ergebnis nur beim Löschen', () => {
    const s = { id: 's', title: 'Januar', result: { total: 1 } }
    const saved = { ...data, settlements: [s] } as unknown as typeof data
    expect(JSON.parse(logEntry([putOp('settlements', s)], data, by).changes[0].after!)).toEqual({ id: 's', title: 'Januar' })
    expect(JSON.parse(logEntry([{ type: 'delete', table: 'settlements', id: 's' }], saved, by).changes[0].before!)).toEqual(s)
  })
  it('Mitgliederliste', () => {
    expect(memberLogEntry(['a'], ['a', 'b'], by).changes).toEqual([{ table: 'members', id: 'members', before: '["a"]', after: '["a","b"]' }])
  })
})
