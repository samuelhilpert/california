import { describe, expect, it } from 'vitest'
import { personOverview } from './personStats'
import type { Expense, Trip } from './types'

const trip = (id: string, startDate: string, km: number, personIds: string[], extra: Partial<Trip> = {}): Trip =>
  ({ id, startDate, endDate: startDate, km, personIds, createdAt: '', updatedAt: '', ...extra })
const expense = (id: string, amountCents: number, date: string, extra: Partial<Expense> = {}): Expense =>
  ({ id, title: id, categoryId: 'leasing', amountCents, date, allocation: 'perKm', createdAt: '', updatedAt: '', ...extra })

// 2027: 1.000 € km-Kosten auf 2.000 km = 0,50 €/km, dazu 30 € Stellplatz für Samuel und Dennis
const input = {
  persons: ['s', 'd', 'k'].map((id) => ({ id, name: id, active: true, createdAt: '' })),
  trips: [
    trip('a', '2027-03-04', 300, ['s', 'd'], { to: 'Gardasee', endDate: '2027-03-06' }),
    trip('b', '2027-05-01', 60, ['d', 's'], { to: 'Werkstatt', costSplitIds: ['s', 'd', 'k'] }),
    trip('c', '2027-07-10', 1640, ['k'], { to: 'Gardasee', takeovers: [{ personId: 's', fromPersonId: 'k', km: 100 }] }),
  ],
  expenses: [expense('leasing', 100000, '2027-01-01', { paidBy: 's' }), expense('stellplatz', 3000, '2027-03-05', { allocation: 'direct', directPersonIds: ['s', 'd'] })],
}

describe('Meine Fahrten', () => {
  const o = personOverview(input, 's', 2027, [2027], '2027-12-31')

  it('enthält eigene Fahrten und Fahrten, bei denen nur mitbezahlt wird', () => {
    expect(o.rows.map((r) => [r.trip.id, r.drove, r.km, r.cents])).toEqual([
      ['c', false, 0, 5000], // übernimmt 100 km von Konrad
      ['b', true, 60, 1000], // Werkstatt 30 € ÷ 3 – gefahren aber die ganzen 60 km
      ['a', true, 300, 7500], // Kosten geteilt, Strecke voll
    ])
    expect(o).toMatchObject({ tripCount: 2, km: 360, nights: 2 })
  })
  it('Fahrten + Direktkosten ergeben genau den Kostenanteil', () => {
    expect(o.rows.reduce((a, r) => a + r.cents, 0) + 1500).toBe(o.shareCents)
    expect(o.series.reduce((a, p) => a + p.cents, 0)).toBe(o.shareCents)
    expect(o.series[2]).toMatchObject({ label: 'Mär', km: 300, cents: 9000 })
  })
  it('mitgetragen: 50 € für Konrad plus 5 € Mehranteil an der Werkstattfahrt', () => {
    expect(o.coveredForOthersCents).toBe(5000)
    expect(o.coveredByOthersCents).toBe(500)
    const k = personOverview(input, 'k', 2027, [2027], '2027-12-31')
    expect(k).toMatchObject({ coveredByOthersCents: 5000, coveredForOthersCents: 1000 })
  })
  it('Ziele, Mitfahrende, längste Fahrt, Saldo', () => {
    expect(o.destinations).toEqual([{ name: 'Werkstatt', count: 1 }, { name: 'Gardasee', count: 1 }])
    expect(o.companions).toEqual([{ personId: 'd', count: 2 }])
    expect(o.longest?.id).toBe('a')
    expect(o.paidCents).toBe(100000)
    expect(o.balanceCents).toBe(100000 - o.shareCents)
  })
  it('„Stand heute“: Fahrten nach heute zählen nicht', () => {
    expect(personOverview(input, 's', 2027, [2027], '2027-04-01').rows.map((r) => r.trip.id)).toEqual(['a'])
  })
})
