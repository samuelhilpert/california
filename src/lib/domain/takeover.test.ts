/**
 * Kostenübernahme: Jemand zahlt den Anteil einer mitfahrenden Person ganz oder für einige km.
 * Fahrt, Kilometer und Fahrtenzahl bleiben bei den Fahrenden – nur das Geld wandert.
 * Grundlage: 1.000 € km-Kosten auf 2.000 km = 0,50 €/km.
 *   Fahrt A, 300 km, Konrad + Dennis + Samuel (je 50 €): Konrad übernimmt Dennis und Samuel
 *   Fahrt B, 400 km, Konrad (200 €): Dennis übernimmt die ganze Fahrt
 *   Fahrt C, 1.300 km, Samuel (650 €): Konrad übernimmt 250 km (125 €)
 */
import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../store/memoryStore'
import { addPerson, deletePerson, saveExpense, saveTrip, ValidationError } from '../store/repo'
import { createBackup, parseBackup, restoreBackup } from '../io/backup'
import { balanceBreakdown } from './breakdown'
import { buildSettlement, computeDistribution, tripPayers, type TripLike } from './settlement'
import { validateTrip } from './validation'
import type { CostEntry, TripTakeover } from './types'

const costs: CostEntry[] = [{ id: 'c', expenseId: 'e', title: 'Leasing', categoryId: 'leasing', date: '2027-01-06', amountCents: 100000, allocation: 'perKm', directPersonIds: [] }]
const T = (id: string, km: number, personIds: string[], takeovers?: TripTakeover[]): TripLike => ({ id, km, personIds, startDate: '2027-03-01', ...(takeovers ? { takeovers } : {}) })
const trips = [
  T('A', 300, ['k', 'd', 's'], [{ personId: 'k', fromPersonId: 'd' }, { personId: 'k', fromPersonId: 's' }]),
  T('B', 400, ['k'], [{ personId: 'd', fromPersonId: 'k' }]),
  T('C', 1300, ['s'], [{ personId: 'k', fromPersonId: 's', km: 250 }]),
]
const d = computeDistribution(trips, costs)
const person = (id: string) => d.persons.find((p) => p.personId === id)!
const trip = (id: string) => d.trips.find((t) => t.tripId === id)!

describe('Fall 1: Konrad zahlt bei einer gemeinsamen Fahrt auch für Dennis und Samuel', () => {
  it('Konrad übernimmt die ganzen Anteile von Dennis und Samuel (je 50 €)', () => {
    expect(trip('A').costCents).toBe(15000)
    expect(trip('A').takeovers).toEqual([
      { personId: 'k', fromPersonId: 'd', km: 100, whole: true, cents: 5000 },
      { personId: 'k', fromPersonId: 's', km: 100, whole: true, cents: 5000 },
    ])
  })
  it('alle drei behalten ihre 100 km und die Fahrt', () => {
    expect(trip('A').shares.map((x) => [x.personId, x.km])).toEqual([['k', 100], ['d', 100], ['s', 100]])
  })
})

describe('Fall 2: Dennis zahlt eine Fahrt von Konrad komplett', () => {
  it('Dennis übernimmt die 200 € – die 400 km bleiben bei Konrad', () => {
    expect(trip('B').takeovers).toEqual([{ personId: 'd', fromPersonId: 'k', km: 400, whole: true, cents: 20000 }])
    expect(trip('B').shares).toEqual([{ personId: 'k', km: 400, cents: 20000 }])
  })
})

describe('Fall 3: Konrad zahlt 250 km einer Fahrt von Samuel', () => {
  it('250 km × 0,50 € = 125 € wandern von Samuel zu Konrad', () => {
    expect(trip('C').takeovers).toEqual([{ personId: 'k', fromPersonId: 's', km: 250, whole: false, cents: 12500 }])
  })
})

describe('Summen je Person', () => {
  it('Geld: Konrad 275 €, Dennis 200 €, Samuel 525 € – zusammen genau 1.000 €', () => {
    // Konrad: 250 € eigene km + 100 € (A) − 200 € (B) + 125 € (C)
    expect(person('k')).toMatchObject({ perKmCents: 25000, takeoverCents: 2500, totalCents: 27500 })
    // Dennis: 50 € eigene km − 50 € (A) + 200 € (B)
    expect(person('d')).toMatchObject({ perKmCents: 5000, takeoverCents: 15000, totalCents: 20000 })
    // Samuel: 700 € eigene km − 50 € (A) − 125 € (C)
    expect(person('s')).toMatchObject({ perKmCents: 70000, takeoverCents: -17500, totalCents: 52500 })
    expect(d.distributedCents).toBe(100000)
  })
  it('Kilometer und Fahrten bleiben bei den Fahrenden', () => {
    expect(person('k')).toMatchObject({ km: 500, tripCount: 2 })
    expect(person('d')).toMatchObject({ km: 100, tripCount: 1 })
    expect(person('s')).toMatchObject({ km: 1400, tripCount: 2 })
  })
  it('Übernahme durch jemanden, der nicht mitgefahren ist, zählt keine Fahrt für ihn', () => {
    const only = computeDistribution([T('B', 400, ['k'], [{ personId: 'd', fromPersonId: 'k' }])], costs)
    expect(only.persons.find((p) => p.personId === 'd')).toMatchObject({ km: 0, tripCount: 0, totalCents: 100000 })
    expect(only.persons.find((p) => p.personId === 'k')).toMatchObject({ km: 400, tripCount: 1, totalCents: 0 })
  })
})

describe('Rechenweg und Ausgleich', () => {
  const s = buildSettlement(
    {
      trips: trips.map((t) => ({ ...t, startDate: '2027-03-01', createdAt: '', updatedAt: '' })),
      expenses: [{ id: 'e', title: 'Leasing', categoryId: 'leasing', amountCents: 100000, date: '2027-03-01', allocation: 'perKm', paidBy: 'k', createdAt: '', updatedAt: '' }],
      persons: ['k', 'd', 's'].map((id) => ({ id, name: id, active: true, createdAt: '' })),
    },
    { period: { kind: 'month', year: 2027, month: 3 }, today: '2027-03-31' },
  )
  it('jede Übernahme erscheint bei beiden Personen; die Zeilen ergeben den Saldo', () => {
    for (const id of ['k', 'd', 's']) {
      const b = balanceBreakdown(s, id)
      expect(b.totalCents).toBe(s.balance.balances.find((x) => x.personId === id)!.balanceCents)
    }
    const k = balanceBreakdown(s, 'k').lines.filter((l) => l.type === 'takeover')
    expect(k.map((l) => l.type === 'takeover' && [l.paid, l.otherPersonId, l.km, l.cents])).toEqual([
      [true, 'd', 100, -5000], [true, 's', 100, -5000], [false, 'd', 400, 20000], [true, 's', 250, -12500],
    ])
  })
})

describe('Prüfung', () => {
  const base = { startDate: '2027-03-01', endDate: '2027-03-01', km: 300, personIds: ['k', 'd', 's'] }
  it.each([
    [[{ personId: 'k', fromPersonId: 'k' }], 'eigenen Anteil'],
    [[{ personId: 'k', fromPersonId: 'x' }], 'mitgefahren'],
    [[{ personId: 'k', fromPersonId: 'd' }, { personId: 's', fromPersonId: 'd', km: 10 }], 'bei allen die Kilometer'],
    [[{ personId: 'k', fromPersonId: 'd', km: 60 }, { personId: 's', fromPersonId: 'd', km: 41 }], 'Zusammen mehr als der Anteil (100 km)'],
    [[{ personId: 'k', fromPersonId: 'd', km: 10 }, { personId: 'k', fromPersonId: 'd', km: 20 }], 'doppelt'],
    [[{ personId: 'k', fromPersonId: 'd', km: 101 }], 'mehr als der Anteil (100 km)'],
    [[{ personId: 'k', fromPersonId: 'd', km: 0 }], 'positive'],
  ])('%j wird abgelehnt', (takeovers, msg) => {
    expect(validateTrip({ ...base, takeovers })).toMatchObject({ takeovers: expect.stringContaining(msg) })
    expect(computeDistribution([T('x', 300, base.personIds, takeovers)], costs).invalidTrips).toEqual([{ tripId: 'x', reason: 'takeover' }])
  })
  it('nicht zusammen mit einem Festpreis', () => {
    expect(validateTrip({ ...base, personIds: ['g'], fixedPriceCents: 100, fixedPriceRecipientIds: ['k'], takeovers: [{ personId: 'k', fromPersonId: 'g' }] }).takeovers).toContain('Festpreis')
  })
  it('genau der ganze Anteil in km ist erlaubt und gilt als ganzer Anteil', () => {
    expect(validateTrip({ ...base, takeovers: [{ personId: 'k', fromPersonId: 'd', km: 100 }] })).toEqual({})
    const r = computeDistribution([T('x', 300, base.personIds, [{ personId: 'k', fromPersonId: 'd', km: 100 }])], costs)
    expect(r.trips[0].takeovers?.[0]).toMatchObject({ whole: true, cents: 100000 / 3 | 0 })
  })
})

describe('Speichern, Backup, Personen', () => {
  it('Übernehmende können nicht gelöscht werden; Backup behält die Übernahme', async () => {
    const store = new MemoryStore()
    const k = await addPerson('Konrad', store)
    const s = await addPerson('Samuel', store)
    await saveExpense({ title: 'Leasing', categoryId: 'leasing', amountCents: 100000, date: '2027-03-01', allocation: 'perKm' }, undefined, store)
    await saveTrip({ startDate: '2027-03-01', endDate: '2027-03-02', km: 1300, personIds: [s.id], takeovers: [{ personId: k.id, fromPersonId: s.id, km: 250 }] }, undefined, store)
    const d = await addPerson('Dennis', store)
    await saveTrip({ startDate: '2027-03-05', endDate: '2027-03-05', km: 40, personIds: [s.id], costSplitIds: [s.id, d.id] }, undefined, store)
    await expect(deletePerson(d.id, store)).rejects.toThrow(/verwendet/)
    await expect(deletePerson(k.id, store)).rejects.toThrow(/verwendet/)
    await expect(saveTrip({ startDate: '2027-03-01', endDate: '2027-03-01', km: 10, personIds: [s.id], takeovers: [{ personId: k.id, fromPersonId: s.id, km: 20 }] }, undefined, store)).rejects.toBeInstanceOf(ValidationError)

    const json = JSON.stringify(createBackup(store))
    const other = new MemoryStore()
    await restoreBackup(parseBackup(json), other)
    expect(other.getData().trips.find((t) => t.km === 1300)!.takeovers).toEqual([{ personId: k.id, fromPersonId: s.id, km: 250 }])
    expect(other.getData().trips.find((t) => t.km === 40)!.costSplitIds).toEqual([s.id, d.id])
  })
})

describe('Aufteilen: Werkstattfahrt von Dennis und Samuel auf alle drei', () => {
  // 1.000 € auf 2.000 km = 0,50 €/km; Werkstattfahrt 300 km = 150 €
  const w = computeDistribution([
    { id: 'W', km: 300, personIds: ['d', 's'], costSplitIds: ['k', 'd', 's'], startDate: '2027-03-01' },
    T('R', 1700, ['k']),
  ], costs)
  const wp = (id: string) => w.persons.find((p) => p.personId === id)!
  const wt = w.trips.find((t) => t.tripId === 'W')!

  it('jede Person trägt 50 € statt Dennis und Samuel je 75 €', () => {
    expect(wt.split).toEqual([
      { personId: 'd', cents: 5000, ownCents: 7500 },
      { personId: 's', cents: 5000, ownCents: 7500 },
      { personId: 'k', cents: 5000, ownCents: 0 },
    ])
    expect(tripPayers(wt)).toEqual([{ personId: 'd', cents: 5000 }, { personId: 's', cents: 5000 }, { personId: 'k', cents: 5000 }])
  })
  it('Kilometer und Fahrt bleiben bei Dennis und Samuel; Konrad nur mit seiner eigenen Fahrt', () => {
    expect(wp('d')).toMatchObject({ km: 150, tripCount: 1, perKmCents: 7500, takeoverCents: -2500, totalCents: 5000 })
    expect(wp('s')).toMatchObject({ km: 150, tripCount: 1, totalCents: 5000 })
    expect(wp('k')).toMatchObject({ km: 1700, tripCount: 1, perKmCents: 85000, takeoverCents: 5000, totalCents: 90000 })
    expect(w.distributedCents).toBe(100000)
  })
  it('nicht zusammen mit Übernahmen oder Festpreis; leere Auswahl ist ungültig', () => {
    const base = { startDate: '2027-03-01', endDate: '2027-03-01', km: 300, personIds: ['d', 's'] }
    expect(validateTrip({ ...base, costSplitIds: ['k', 'd'], takeovers: [{ personId: 'k', fromPersonId: 'd' }] }).costSplitIds).toContain('nicht beides')
    expect(validateTrip({ ...base, costSplitIds: [] }).costSplitIds).toContain('mindestens eine Person')
    expect(computeDistribution([{ ...T('x', 300, ['d']), costSplitIds: [] }], costs).invalidTrips).toEqual([{ tripId: 'x', reason: 'takeover' }])
  })
  it('Rechenweg: die Aufteilung erscheint mit eigenem Anteil nach km und ergibt den Saldo', () => {
    const s = buildSettlement(
      {
        trips: [
          { id: 'W', km: 300, personIds: ['d', 's'], costSplitIds: ['k', 'd', 's'], startDate: '2027-03-01', createdAt: '', updatedAt: '' },
          { id: 'R', km: 1700, personIds: ['k'], startDate: '2027-03-02', createdAt: '', updatedAt: '' },
        ],
        expenses: [{ id: 'e', title: 'Leasing', categoryId: 'leasing', amountCents: 100000, date: '2027-03-01', allocation: 'perKm', paidBy: 'd', createdAt: '', updatedAt: '' }],
        persons: ['k', 'd', 's'].map((id) => ({ id, name: id, active: true, createdAt: '' })),
      },
      { period: { kind: 'month', year: 2027, month: 3 }, today: '2027-03-31' },
    )
    const k = balanceBreakdown(s, 'k')
    expect(k.lines.find((l) => l.type === 'split')).toMatchObject({ splitIds: ['k', 'd', 's'], tripCostCents: 15000, shareCents: 5000, ownCents: 0, cents: -5000 })
    for (const id of ['k', 'd', 's']) expect(balanceBreakdown(s, id).totalCents).toBe(s.balance.balances.find((x) => x.personId === id)!.balanceCents)
  })
})

describe('Samuel fährt 654 km, Konrad zahlt 250 km davon', () => {
  it('bei 0,50 €/km: Konrad 125 €, Samuel 202 € – alle 654 km bleiben bei Samuel', () => {
    const r = computeDistribution([T('S', 654, ['s'], [{ personId: 'k', fromPersonId: 's', km: 250 }]), T('R', 1346, ['d'])], costs)
    expect(r.trips.find((t) => t.tripId === 'S')!.takeovers).toEqual([{ personId: 'k', fromPersonId: 's', km: 250, whole: false, cents: 12500 }])
    expect(r.persons.find((p) => p.personId === 's')).toMatchObject({ km: 654, totalCents: 20200 })
    expect(r.persons.find((p) => p.personId === 'k')).toMatchObject({ km: 0, tripCount: 0, totalCents: 12500 })
  })
})

describe('Mehrere tragen zum selben Anteil bei', () => {
  it('Samuels 654 km: Konrad 250 km (125 €), Dennis 100 km (50 €), Samuel trägt die übrigen 304 km (152 €)', () => {
    const r = computeDistribution([
      T('S', 654, ['s'], [{ personId: 'k', fromPersonId: 's', km: 250 }, { personId: 'd', fromPersonId: 's', km: 100 }]),
      T('R', 1346, ['x']),
    ], costs)
    expect(r.trips.find((t) => t.tripId === 'S')!.takeovers!.map((x) => [x.personId, x.km, x.cents])).toEqual([['k', 250, 12500], ['d', 100, 5000]])
    expect(r.persons.find((p) => p.personId === 's')).toMatchObject({ km: 654, takeoverCents: -17500, totalCents: 15200 })
    expect(r.distributedCents).toBe(100000)
  })
  it('krumme Beträge bleiben centgenau: Summe der Beiträge + Rest = Anteil', () => {
    const r = computeDistribution([T('S', 333, ['s'], [{ personId: 'k', fromPersonId: 's', km: 111 }, { personId: 'd', fromPersonId: 's', km: 111 }]), T('R', 1000, ['x'])], costs)
    const t = r.trips.find((x) => x.tripId === 'S')!
    const covered = t.takeovers!.reduce((a, x) => a + x.cents, 0)
    expect(r.persons.find((p) => p.personId === 's')!.totalCents + covered).toBe(t.costCents)
    expect(r.distributedCents).toBe(100000)
  })
})

describe('Aufteilung auf dieselben Personen, die gefahren sind', () => {
  it('verschiebt keinen Cent – auch nicht in anderer Reihenfolge und bei ungeraden Beträgen', () => {
    // 1.000 € auf 2.000 km; Fahrt 333 km = 166,50 € → bei zwei Personen bleibt kein Rest, bei drei schon
    for (const [drivers, split] of [[['d', 's'], ['s', 'd']], [['k', 'd', 's'], ['s', 'k', 'd']]] as const) {
      const r = computeDistribution([{ id: 'x', km: 333.33, personIds: [...drivers], costSplitIds: [...split], startDate: '2027-03-01' }, T('y', 1666.67, ['z'])], costs)
      expect(r.trips.find((t) => t.tripId === 'x')!.split!.every((x) => x.cents === x.ownCents)).toBe(true)
      expect(r.persons.every((p) => p.takeoverCents === 0)).toBe(true)
    }
  })
})
