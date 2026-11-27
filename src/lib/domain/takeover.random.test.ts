/**
 * Zufallsszenarien (2.000 Stück) für Aufteilung und Übernahmen: Es darf nie Geld entstehen oder verschwinden,
 * Kilometer bleiben bei den Fahrenden, und alle Anzeigen (Rechenweg, Meine Fahrten) gehen exakt auf.
 */
import { describe, expect, it } from 'vitest'
import { buildSettlement, computeDistribution, tripPayers } from './settlement'
import { balanceBreakdown } from './breakdown'
import { personOverview } from './personStats'
import { validateTrip } from './validation'
import type { Expense, Payment, Person, Trip, TripTakeover } from './types'

const IDS = ['a', 'b', 'c', 'd']
const persons: Person[] = IDS.map((id) => ({ id, name: id, active: true, createdAt: '' }))

function rng(seed: number) {
  let s = seed
  return () => ((s = (s * 16807) % 2147483647) / 2147483647)
}

function scenario(seed: number) {
  const r = rng(seed)
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const subset = (min = 1) => {
    const xs = IDS.filter(() => r() < 0.5)
    while (xs.length < min) {
      const x = pick(IDS)
      if (!xs.includes(x)) xs.push(x)
    }
    return xs
  }
  const trips: Trip[] = Array.from({ length: 1 + Math.floor(r() * 8) }, (_, i) => {
    const personIds = subset()
    const km = Math.round(r() * 200000) / 100 // bis 2.000 km, auf 0,01 km
    const t: Trip = { id: `t${i}`, startDate: `2027-0${1 + Math.floor(r() * 9)}-1${Math.floor(r() * 9)}`, km, personIds, createdAt: '', updatedAt: '' }
    const mode = r()
    if (mode < 0.25) t.costSplitIds = subset()
    else if (mode < 0.6) {
      const shareKm = km / personIds.length
      const list: TripTakeover[] = []
      for (const from of personIds) {
        if (r() < 0.4) continue
        const payers = IDS.filter((id) => id !== from).filter(() => r() < 0.5)
        if (payers.length === 1 && r() < 0.5) list.push({ personId: payers[0], fromPersonId: from })
        else {
          let left = shareKm
          for (const p of payers) {
            const part = Math.floor(r() * left * 100) / 100
            if (part <= 0) continue
            list.push({ personId: p, fromPersonId: from, km: part })
            left -= part
          }
        }
      }
      if (list.length) t.takeovers = list
    }
    return t
  })
  const expenses: Expense[] = [
    { id: 'e1', title: 'Leasing', categoryId: 'leasing', amountCents: 1 + Math.floor(r() * 500000), date: '2027-01-01', allocation: 'perKm', paidBy: pick(IDS), createdAt: '', updatedAt: '' },
    { id: 'e2', title: 'Stellplatz', categoryId: 'other', amountCents: 1 + Math.floor(r() * 20000), date: '2027-04-04', allocation: 'direct', directPersonIds: subset(), paidBy: pick(IDS), createdAt: '', updatedAt: '' },
  ]
  const payments: Payment[] = [{ id: 'p1', kind: 'settlement', date: '2027-05-05', fromPersonId: 'a', toPersonId: 'b', amountCents: Math.floor(r() * 10000), createdAt: '', updatedAt: '' }]
  return { trips, expenses, payments, persons }
}

describe('Zufallsszenarien: Aufteilung und Übernahmen', () => {
  it('2.000 Szenarien: Geld, Kilometer, Rechenweg und „Meine Fahrten“ gehen exakt auf', () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const input = scenario(seed)
      const ctx = `Szenario ${seed}`
      // Alle erzeugten Fahrten sind gültig – sowohl im Formular als auch in der Berechnung
      for (const t of input.trips) expect(validateTrip({ ...t, endDate: t.startDate }), `${ctx} ${t.id}`).toEqual({})
      const s = buildSettlement(input, { period: { kind: 'year', year: 2027 }, today: '2027-12-31' })
      expect(s.invalidTrips, ctx).toEqual([])

      // Kein Geld entsteht oder verschwindet
      expect(s.persons.reduce((a, p) => a + p.totalCents, 0), ctx).toBe(s.distributedCents)
      expect(s.distributedCents + s.undistributedCents, ctx).toBe(s.totalCostCents)
      expect(s.persons.reduce((a, p) => a + (p.takeoverCents ?? 0), 0), ctx).toBe(0)
      // Anteilige km (Abrechnung) ergeben die Gesamt-km
      expect(s.persons.reduce((a, p) => a + p.km, 0), ctx).toBeCloseTo(s.totalKm, 4)

      for (const t of s.trips) {
        const trip = input.trips.find((x) => x.id === t.tripId)!
        // Wer am Ende was zahlt, ergibt genau die Fahrtkosten
        expect(tripPayers(t).reduce((a, x) => a + x.cents, 0), `${ctx} ${t.tripId}`).toBe(t.costCents)
        // km-Anteile nur bei den Fahrenden
        expect(t.shares.map((x) => x.personId), ctx).toEqual(trip.personIds)
        if (t.split) {
          expect(t.split.reduce((a, x) => a + x.cents, 0), ctx).toBe(t.costCents)
          // Aufteilung gleichmäßig: höchstens 1 Cent Unterschied zwischen den Tragenden
          const parts = t.split.filter((x) => trip.costSplitIds!.includes(x.personId)).map((x) => x.cents)
          expect(Math.max(...parts) - Math.min(...parts), ctx).toBeLessThanOrEqual(1)
          // Dieselben Personen wie die Fahrenden → keine scheinbare Umverteilung
          if (new Set(trip.costSplitIds).size === trip.personIds.length && trip.personIds.every((id) => trip.costSplitIds!.includes(id))) {
            expect(t.split.every((x) => x.cents === x.ownCents), ctx).toBe(true)
          }
        }
        // Übernahmen: nie mehr als der Anteil, nicht negativ, proportional zu den km (±1 Cent)
        for (const [from, sh] of t.shares.map((x) => [x.personId, x] as const)) {
          const mine = (t.takeovers ?? []).filter((x) => x.fromPersonId === from)
          const sum = mine.reduce((a, x) => a + x.cents, 0)
          expect(sum, ctx).toBeLessThanOrEqual(sh.cents)
          for (const x of mine) {
            expect(x.cents, ctx).toBeGreaterThanOrEqual(0)
            if (sh.km > 0) expect(Math.abs(x.cents - (sh.cents * x.km) / sh.km), ctx).toBeLessThanOrEqual(1)
          }
        }
      }

      for (const id of IDS) {
        // Rechenweg ergibt exakt den Saldo
        const bal = s.balance.balances.find((b) => b.personId === id)
        if (bal) expect(balanceBreakdown(s, id).totalCents, `${ctx} ${id}`).toBe(bal.balanceCents)
        // Meine Fahrten: Fahrten + Direktkosten = Kostenanteil, Verlauf ebenso; km = volle Strecke
        const o = personOverview(input, id, 2027, [2027], '2027-12-31')
        const direct = s.directShares.filter((d) => d.personId === id).reduce((a, d) => a + d.cents, 0)
        expect(o.rows.reduce((a, r) => a + r.cents, 0) + direct, `${ctx} ${id}`).toBe(o.shareCents)
        expect(o.series.reduce((a, p) => a + p.cents, 0), `${ctx} ${id}`).toBe(o.shareCents)
        expect(o.km, ctx).toBeCloseTo(input.trips.filter((t) => t.personIds.includes(id)).reduce((a, t) => a + t.km, 0), 6)
        expect(o.shareCents, ctx).toBe(s.persons.find((p) => p.personId === id)?.totalCents ?? 0)
      }
    }
  })

  it('winzige Kilometer brechen die Berechnung nicht ab', () => {
    const d = computeDistribution(
      [{ id: 'x', startDate: '2027-01-01', km: 0.0004, personIds: ['a'], takeovers: [{ personId: 'b', fromPersonId: 'a', km: 0.0002 }] }],
      [{ id: 'c', expenseId: 'e', title: 'L', categoryId: 'leasing', date: '2027-01-01', amountCents: 1000, allocation: 'perKm', directPersonIds: [] }],
    )
    expect(d.status).toBe('zero-km')
    expect(d.undistributedCents).toBe(1000)
    expect(d.distributedCents).toBe(0)
  })
})
