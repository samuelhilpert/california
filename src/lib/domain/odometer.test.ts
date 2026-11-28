import { describe, expect, it } from 'vitest'
import { findOdometerIssues, latestOdometer, odometerReadings } from './tripChecks'
import type { Trip } from './types'

const trip = (id: string, startDate: string, km: number, odo?: [number, number], createdAt = ''): Trip =>
  ({ id, startDate, km, personIds: ['a'], createdAt, updatedAt: '', ...(odo ? { odoStart: odo[0], odoEnd: odo[1] } : {}) })

describe('Kilometerstand fortschreiben', () => {
  it('Fahrten nur mit km schließen an die vorherige Fahrt an', () => {
    const r = odometerReadings([
      trip('a', '2027-01-05', 300, [12000, 12300]),
      trip('b', '2027-01-10', 60),
      trip('c', '2027-01-12', 400),
      trip('d', '2027-01-20', 100, [13000, 13100]),
    ])
    expect(r.get('a')).toEqual({ start: 12000, end: 12300, estimated: false })
    expect(r.get('b')).toEqual({ start: 12300, end: 12360, estimated: true })
    expect(r.get('c')).toEqual({ start: 12360, end: 12760, estimated: true })
    // Erfasste Stände bleiben unverändert, auch wenn die Kette nicht genau aufgeht
    expect(r.get('d')).toEqual({ start: 13000, end: 13100, estimated: false })
  })

  it('Fahrten vor dem ersten Stand werden zurückgerechnet, ohne Stand bleibt leer', () => {
    const r = odometerReadings([trip('x', '2027-01-01', 50), trip('y', '2027-01-02', 20), trip('z', '2027-01-03', 10, [1000, 1010])])
    expect(r.get('y')).toEqual({ start: 980, end: 1000, estimated: true })
    expect(r.get('x')).toEqual({ start: 930, end: 980, estimated: true })
    expect(odometerReadings([trip('n', '2027-01-01', 50)]).size).toBe(0)
    // Nie unter null zurückrechnen
    expect(odometerReadings([trip('m', '2027-01-01', 50), trip('o', '2027-01-02', 5, [10, 15])]).get('m')).toBeUndefined()
  })

  it('am selben Tag zählt die Reihenfolge der Erfassung', () => {
    const r = odometerReadings([trip('s2', '2027-02-01', 30, undefined, '2'), trip('s1', '2027-02-01', 10, [500, 510], '1')])
    expect(r.get('s2')).toEqual({ start: 510, end: 540, estimated: true })
  })
})

describe('Lückenprüfung mit Fahrten nur in km', () => {
  it('Nur-km-Fahrten dazwischen füllen die Lücke', () => {
    expect(findOdometerIssues([
      trip('a', '2027-01-05', 300, [12000, 12300]),
      trip('b', '2027-01-10', 60),
      trip('c', '2027-01-12', 400),
      trip('d', '2027-01-20', 1300, [12760, 14060]),
    ])).toEqual([])
  })

  it('Rest-Lücke beginnt am berechneten Ende der letzten Nur-km-Fahrt', () => {
    expect(findOdometerIssues([trip('a', '2027-01-05', 300, [12000, 12300]), trip('b', '2027-01-10', 60), trip('d', '2027-01-20', 100, [12500, 12600])]))
      .toEqual([{ type: 'gap', prevTripId: 'b', nextTripId: 'd', fromKm: 12360, toKm: 12500, km: 140 }])
  })

  it('zu viele km dazwischen sind eine Überschneidung', () => {
    expect(findOdometerIssues([trip('a', '2027-01-05', 300, [12000, 12300]), trip('b', '2027-01-10', 250), trip('d', '2027-01-20', 100, [12500, 12600])]))
      .toEqual([{ type: 'overlap', prevTripId: 'b', nextTripId: 'd', fromKm: 12550, toKm: 12500, km: 50 }])
  })

  it('Nur-km-Fahrten außerhalb oder in falscher Reihenfolge zählen nicht', () => {
    // vor dem ersten und nach dem letzten Stand: keine Auswirkung
    expect(findOdometerIssues([trip('x', '2027-01-01', 999), trip('a', '2027-01-05', 10, [0, 10]), trip('d', '2027-01-20', 10, [10, 20]), trip('y', '2027-02-01', 999)])).toEqual([])
    // Datum passt nicht zur Reihenfolge der Stände: nichts abziehen, Lücke wie bisher
    expect(findOdometerIssues([trip('a', '2027-01-20', 10, [0, 10]), trip('b', '2027-01-15', 50), trip('d', '2027-01-10', 10, [60, 70])]))
      .toEqual([{ type: 'gap', prevTripId: 'a', nextTripId: 'd', fromKm: 10, toKm: 60, km: 50 }])
  })
})

describe('Vorschlag für die nächste Fahrt', () => {
  it('nimmt den fortgeschriebenen Stand der letzten Fahrt, nicht den letzten abgelesenen', () => {
    const trips = [trip('a', '2026-02-01', 6000, [0, 6000]), trip('b', '2026-03-01', 3000), trip('c', '2026-11-27', 500)]
    expect(latestOdometer(trips)).toEqual({ start: 9000, end: 9500, estimated: true, date: '2026-11-27' })
    expect(latestOdometer([trip('a', '2026-02-01', 6000, [0, 6000])])).toEqual({ start: 0, end: 6000, estimated: false, date: '2026-02-01' })
    expect(latestOdometer([trip('x', '2026-02-01', 10)])).toBeUndefined()
  })
})
