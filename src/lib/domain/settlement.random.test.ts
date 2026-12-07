/**
 * Gesamte Abrechnung in Zufallsszenarien (1.000 Datenstände, je mehrere Zeiträume):
 * Fahrten mit 1–4 Personen und krummen Kilometern, ungültige Fahrten, Festpreise, Aufteilungen,
 * Übernahmen, einmalige und wiederkehrende Kosten (mit Anzahl, Enddatum, unbefristet, auf Monate
 * verteilt), Direktkosten (auch ohne Personen), Kosten ohne Zahler, Gutschriften, Abschläge als
 * Dauerauftrag und Ausgleichszahlungen. Geprüft werden alle Regeln, die immer gelten müssen.
 */
import { describe, expect, it } from 'vitest'
import { buildSettlement, tripPayers, validateTripForCalc, type Settlement } from './settlement'
import { balanceBreakdown } from './breakdown'
import { personOverview } from './personStats'
import { expandExpenses, expandPayments } from './recurrence'
import { inRange, resolvePeriod, type PeriodSpec } from './period'
import { findOdometerIssues } from './tripChecks'
import { suggestTransfers } from './balance'
import { parseEuroInput, parseNumberInput } from './money'
import { centsToInput, formatEuro, numberToInput } from '../format'
import { MemoryStore } from '../store/memoryStore'
import { createBackup, parseBackup, restoreBackup } from '../io/backup'
import { compareWithCurrent } from '../snapshots'
import type { Expense, Payment, Person, SettlementSnapshot, Trip } from './types'

const IDS = ['a', 'b', 'c', 'd']
const persons: Person[] = IDS.map((id) => ({ id, name: `Person ${id}`, active: true, createdAt: '2026-01-01T00:00:00Z', ...(id !== 'd' ? { email: `${id}@x.test` } : {}) }))
const TODAY = '2027-06-15'

function rng(seed: number) {
  let s = seed
  return () => ((s = (s * 16807) % 2147483647) / 2147483647)
}

function scenario(seed: number) {
  const r = rng(seed)
  const int = (n: number) => Math.floor(r() * n)
  const pick = <T,>(xs: readonly T[]) => xs[int(xs.length)]
  const subset = (pool = IDS, min = 1) => {
    const xs = pool.filter(() => r() < 0.5)
    for (const x of pool) if (xs.length < min && !xs.includes(x)) xs.push(x)
    return xs
  }
  const date = () => `${pick([2026, 2027])}-${String(1 + int(12)).padStart(2, '0')}-${String(1 + int(28)).padStart(2, '0')}`
  let odo = 10_000
  const trips: Trip[] = Array.from({ length: int(12) }, (_, i) => {
    const km = r() < 0.05 ? 0 : Math.round(r() * 150_000) / 100
    const start = date()
    const t: Trip = { id: `t${i}`, startDate: start, endDate: start, km, personIds: subset(), createdAt: '', updatedAt: '' }
    if (r() < 0.5) {
      // mit Kilometerständen – mal lückenlos, mal mit Lücke
      odo += r() < 0.3 ? int(300) : 0
      t.odoStart = odo
      t.odoEnd = odo + km
      odo += km
    }
    const mode = r()
    if (mode < 0.1) {
      // Festpreis: nur Gast „d“ gefahren
      t.personIds = ['d']
      t.fixedPriceCents = 1 + int(30_000)
      t.fixedPriceRecipientIds = subset(['a', 'b', 'c'])
    } else if (mode < 0.25) t.costSplitIds = subset()
    else if (mode < 0.45) {
      const from = pick(t.personIds)
      const payer = pick(IDS.filter((x) => x !== from))
      t.takeovers = [r() < 0.5 ? { personId: payer, fromPersonId: from } : { personId: payer, fromPersonId: from, km: Math.max(0.01, Math.floor((km / t.personIds.length) * r() * 100) / 100) }]
      if (km === 0) t.takeovers = [{ personId: payer, fromPersonId: from }]
    }
    // absichtlich ungültige Fahrten
    const bad = r()
    if (bad < 0.03) t.personIds = []
    else if (bad < 0.06) t.km = -5
    else if (bad < 0.08 && t.odoStart != null) t.odoEnd = t.odoStart - 1
    return t
  })
  const expenses: Expense[] = Array.from({ length: 1 + int(6) }, (_, i) => {
    const e: Expense = {
      id: `e${i}`, title: `Kosten ${i}`, categoryId: pick(['leasing', 'insurance', 'other']),
      amountCents: r() < 0.08 ? -(1 + int(20_000)) : 1 + int(80_000), date: date(),
      allocation: r() < 0.75 ? 'perKm' : 'direct', createdAt: '', updatedAt: '',
    }
    if (e.allocation === 'direct') e.directPersonIds = r() < 0.1 ? [] : subset()
    if (r() < 0.85) e.paidBy = pick(IDS)
    const rec = r()
    if (rec < 0.2) e.recurrence = { frequency: 'monthly', count: 1 + int(30) }
    else if (rec < 0.3) e.recurrence = { frequency: 'monthly', until: date() }
    else if (rec < 0.4) e.recurrence = { frequency: 'monthly' }
    else if (rec < 0.5) e.recurrence = { frequency: 'yearly', count: 1 + int(3) }
    if (r() < 0.15) e.spreadMonths = 2 + int(11)
    return e
  })
  const payments: Payment[] = Array.from({ length: int(4) }, (_, i) => {
    const [from, to] = [pick(IDS), pick(IDS)]
    return {
      id: `p${i}`, kind: r() < 0.5 ? 'advance' : 'settlement', date: date(), fromPersonId: from, toPersonId: to,
      amountCents: 1 + int(50_000), createdAt: '', updatedAt: '', ...(r() < 0.3 ? { kind: 'advance' as const, recurrence: { frequency: 'monthly' as const, count: 1 + int(12) } } : {}),
    }
  })
  return { trips, expenses, payments, persons }
}

const PERIODS: PeriodSpec[] = [
  { kind: 'all' },
  { kind: 'until', to: TODAY },
  { kind: 'year', year: 2026 },
  { kind: 'year', year: 2027 },
  { kind: 'month', year: 2027, month: 3 },
  { kind: 'range', from: '2026-07-01', to: '2027-02-28' },
]

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

function checkSettlement(s: Settlement, input: ReturnType<typeof scenario>, ctx: string) {
  const range = s.tripRange
  // Zuordnung: Fahrten nach Startdatum, Kosten nach Fälligkeit, Zahlungen nach Datum
  expect(s.includedTrips.map((t) => t.id).sort(), ctx).toEqual(input.trips.filter((t) => inRange(t.startDate, range)).map((t) => t.id).sort())
  for (const c of s.costs) expect(inRange(c.date, s.tripRange), ctx).toBe(true)
  for (const p of s.payments) expect(inRange(p.date, range), ctx).toBe(true)
  // „Bis …“: nichts nach dem Stichtag
  if (range.to) for (const c of s.costs) expect(c.date <= range.to, ctx).toBe(true)

  // Ungültige Fahrten werden erkannt und nicht verteilt
  const valid = s.includedTrips.filter((t) => validateTripForCalc(t) == null)
  expect(s.trips.map((t) => t.tripId).sort(), ctx).toEqual(valid.map((t) => t.id).sort())
  expect(s.invalidTrips.length, ctx).toBe(s.includedTrips.length - valid.length)

  // Summen der Kosten
  expect(s.totalCostCents, ctx).toBe(sum(s.costs.map((c) => c.amountCents)))
  expect(s.perKmCostCents + s.directCostCents, ctx).toBe(s.totalCostCents)
  expect(s.totalKm, ctx).toBeCloseTo(sum(valid.map((t) => t.km)), 6)

  // Kein Cent entsteht oder verschwindet
  expect(sum(s.persons.map((p) => p.totalCents)), ctx).toBe(s.distributedCents)
  expect(s.distributedCents + s.undistributedCents, ctx).toBe(s.totalCostCents)
  for (const p of s.persons) expect(p.totalCents, ctx).toBe(p.perKmCents + p.directCents + p.fixedCents + (p.takeoverCents ?? 0))
  expect(sum(s.persons.map((p) => p.takeoverCents ?? 0)), ctx).toBe(0)

  // Kilometerkosten: Fahrtkosten = km × Kilometerpreis (centgenau, zusammen exakt die km-Kosten)
  if (s.pricePerKm != null) {
    expect(sum(s.trips.map((t) => t.costCents)), ctx).toBe(s.perKmCostCents)
    for (const t of s.trips) expect(Math.abs(t.costCents - t.km * s.pricePerKm * 100), ctx).toBeLessThan(1)
  } else {
    for (const t of s.trips) expect(t.costCents, ctx).toBe(0)
  }
  // Anteilige km (Grundlage der Kosten) ergeben die Gesamt-km
  expect(sum(s.persons.map((p) => p.km)), ctx).toBeCloseTo(s.totalKm, 4)

  for (const t of s.trips) {
    const trip = s.includedTrips.find((x) => x.id === t.tripId)!
    expect(sum(tripPayers(t).map((x) => x.cents)), ctx).toBe(t.costCents)
    if (t.fixedPriceCents != null) {
      // Festpreis: Gäste genau den Festpreis, Empfänger zusammen die Differenz
      expect(sum(t.shares.filter((x) => x.fixed === 'guest').map((x) => x.cents)), ctx).toBe(t.fixedPriceCents)
      expect(sum(t.shares.filter((x) => x.fixed === 'recipient').map((x) => x.cents)), ctx).toBe(t.costCents - t.fixedPriceCents)
    } else {
      // gleichmäßig auf die Fahrenden: höchstens 1 Cent Unterschied, zusammen exakt die Fahrtkosten
      const parts = t.shares.map((x) => x.cents)
      expect(sum(parts), ctx).toBe(t.costCents)
      expect(Math.max(...parts) - Math.min(...parts), ctx).toBeLessThanOrEqual(1)
      expect(t.shares.map((x) => x.personId), ctx).toEqual(trip.personIds)
    }
  }

  // Direktkosten: zu gleichen Teilen auf die gewählten Personen, ohne Personen unverteilt
  for (const c of s.costs.filter((x) => x.allocation === 'direct')) {
    const parts = s.directShares.filter((d) => d.costId === c.id).map((d) => d.cents)
    if (c.directPersonIds.length === 0) expect(s.unassignedDirectCostIds, ctx).toContain(c.id)
    else {
      expect(sum(parts), ctx).toBe(c.amountCents)
      expect(Math.max(...parts) - Math.min(...parts), ctx).toBeLessThanOrEqual(1)
    }
  }

  // Ausgleich: Saldo = bezahlt − Anteil ± Zahlungen; Summe der Salden = bezahlte − verteilte Kosten
  const b = s.balance
  const paid = sum(s.costs.filter((c) => c.paidBy).map((c) => c.amountCents))
  expect(b.unpaidCostCents, ctx).toBe(s.totalCostCents - paid)
  expect(b.residualCents, ctx).toBe(paid - s.distributedCents)
  for (const x of b.balances) {
    expect(x.balanceCents, ctx).toBe(x.paidCents - x.shareCents + x.advanceSentCents - x.advanceReceivedCents + x.sentCents - x.receivedCents)
    // Rechenweg ergibt genau den Saldo
    expect(balanceBreakdown(s, x.personId).totalCents, `${ctx} ${x.personId}`).toBe(x.balanceCents)
  }
  // Überweisungsvorschlag: höchstens n−1, nur positive Beträge; gleicht aus, soweit möglich
  const debt = sum(b.balances.filter((x) => x.balanceCents < 0).map((x) => -x.balanceCents))
  const credit = sum(b.balances.filter((x) => x.balanceCents > 0).map((x) => x.balanceCents))
  expect(b.transfers.length, ctx).toBeLessThanOrEqual(Math.max(0, b.balances.length - 1))
  for (const t of b.transfers) expect(t.amountCents, ctx).toBeGreaterThan(0)
  expect(sum(b.transfers.map((t) => t.amountCents)), ctx).toBe(Math.min(debt, credit))
  const after = new Map(b.balances.map((x) => [x.personId, x.balanceCents]))
  for (const t of b.transfers) {
    after.set(t.fromPersonId, after.get(t.fromPersonId)! + t.amountCents)
    after.set(t.toPersonId, after.get(t.toPersonId)! - t.amountCents)
  }
  // Niemand wird durch den Vorschlag vom Schuldner zum Gläubiger oder umgekehrt
  for (const x of b.balances) expect(Math.sign(after.get(x.personId)!) * Math.sign(x.balanceCents), ctx).toBeGreaterThanOrEqual(0)
  if (b.residualCents === 0) for (const v of after.values()) expect(v, ctx).toBe(0)
}

describe('Gesamte Abrechnung in Zufallsszenarien', () => {
  it('1.000 Datenstände × 6 Zeiträume: alle Regeln gelten', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const input = scenario(seed)
      for (const period of PERIODS) {
        const s = buildSettlement(input, { period, today: TODAY })
        checkSettlement(s, input, `Szenario ${seed} ${JSON.stringify(period)}`)
      }
      // Meine Fahrten: passt zur Abrechnung „Stand heute“ des Jahres
      const s27 = buildSettlement(input, { period: { kind: 'range', from: '2027-01-01', to: TODAY }, today: TODAY })
      for (const id of IDS) {
        const o = personOverview(input, id, 2027, [2027], TODAY)
        expect(o.shareCents).toBe(s27.persons.find((p) => p.personId === id)?.totalCents ?? 0)
        const direct = sum(s27.directShares.filter((d) => d.personId === id).map((d) => d.cents))
        expect(sum(o.rows.map((r) => r.cents)) + direct).toBe(o.shareCents)
        expect(sum(o.series.map((p) => p.cents))).toBe(o.shareCents)
        // Kilometer: volle Strecke der eigenen gültigen Fahrten
        expect(o.km).toBeCloseTo(sum(s27.includedTrips.filter((t) => validateTripForCalc(t) == null && t.personIds.includes(id)).map((t) => t.km)), 6)
      }
    }
  })

  it('Wiederkehrende Kosten und Daueraufträge: je Periode genau einmal, Verteilung centgenau', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const { expenses, payments } = scenario(seed)
      const horizon = '2028-12-31'
      const entries = expandExpenses(expenses, horizon)
      expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length)
      for (const e of expenses) {
        const mine = entries.filter((x) => x.expenseId === e.id)
        const n = e.spreadMonths && e.spreadMonths > 1 ? e.spreadMonths : 1
        const due = mine.length / n
        if (!e.recurrence) expect(due).toBe(1)
        else if (e.recurrence.count) expect(due).toBe(e.recurrence.count)
        // Summe = Betrag × Fälligkeiten; jede Fälligkeit centgenau auf ihre Monate verteilt
        expect(sum(mine.map((x) => x.amountCents))).toBe(e.amountCents * due + 0)
        // Keine Fälligkeit vor dem Start, keine nach dem Enddatum, keine doppelte Periode
        const dueDates = mine.filter((x) => !x.spread || x.spread.index === 1).map((x) => x.date)
        for (const d of dueDates) expect(d >= e.date).toBe(true)
        if (e.recurrence?.until) for (const d of dueDates) expect(d <= e.recurrence.until).toBe(true)
        const periods = dueDates.map((d) => (e.recurrence?.frequency === 'yearly' ? d.slice(0, 4) : d.slice(0, 7)))
        expect(new Set(periods).size).toBe(periods.length)
      }
      const pe = expandPayments(payments, horizon)
      expect(new Set(pe.map((p) => p.id)).size).toBe(pe.length)
      for (const p of payments) expect(pe.filter((x) => x.paymentId === p.id).length).toBe(p.recurrence?.count ?? 1)
    }
  })

  it('Kilometerstand-Prüfung: jede Lücke wird gemeldet und hat die richtige Größe', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const trips = scenario(seed).trips.filter((t) => t.odoStart != null && t.odoEnd != null && t.odoEnd >= t.odoStart)
      const sorted = [...trips].sort((a, b) => a.odoStart! - b.odoStart! || a.odoEnd! - b.odoEnd!)
      const issues = findOdometerIssues(trips)
      let expected = 0
      for (let i = 1; i < sorted.length; i++) if (Math.abs(sorted[i].odoStart! - sorted[i - 1].odoEnd!) >= 0.05) expected++
      expect(issues.length, `Szenario ${seed}`).toBe(expected)
      for (const i of issues) expect(i.km).toBeCloseTo(Math.abs(i.toKm - i.fromKm), 1)
    }
  })

  it('Backup: Sichern und Ersetzen ergibt exakt dieselbe Abrechnung; abgeschlossene Abrechnung zeigt keine Abweichung', async () => {
    for (let seed = 1; seed <= 150; seed++) {
      const input = scenario(seed)
      const store = new MemoryStore({ persons: input.persons, trips: input.trips, expenses: input.expenses, payments: input.payments })
      const before = buildSettlement(store.getData(), { period: { kind: 'all' }, today: TODAY })
      const other = new MemoryStore()
      await restoreBackup(parseBackup(JSON.stringify(createBackup(store))), other)
      const after = buildSettlement(other.getData(), { period: { kind: 'all' }, today: TODAY })
      expect(after.persons).toEqual(before.persons)
      expect(after.balance).toEqual(before.balance)
      const snap: SettlementSnapshot = {
        id: 's', title: 'Test', period: { kind: 'year', year: 2026 }, personNames: {}, categoryNames: {},
        result: JSON.parse(JSON.stringify(buildSettlement(other.getData(), { period: { kind: 'year', year: 2026 }, today: TODAY }))), createdAt: '', updatedAt: '',
      }
      expect(compareWithCurrent(snap, other.getData(), TODAY)).toEqual([])
    }
  })

  it('Eingaben: angezeigte Beträge und Kilometer werden wieder exakt gelesen', () => {
    const r = rng(42)
    for (let i = 0; i < 5000; i++) {
      const cents = Math.floor((r() - 0.2) * 100_000_000)
      expect(parseEuroInput(centsToInput(cents))).toBe(cents)
      expect(parseEuroInput(formatEuro(cents))).toBe(cents)
      const km = Math.round(r() * 1_000_000) / 100
      expect(parseNumberInput(numberToInput(km))).toBe(km)
    }
  })

  it('Überweisungsvorschlag: bei ausgeglichener Summe gleichen n−1 Überweisungen alles aus', () => {
    const r = rng(7)
    for (let i = 0; i < 2000; i++) {
      const vals = Array.from({ length: 2 + Math.floor(r() * 5) }, () => Math.floor((r() - 0.5) * 100_000))
      vals.push(-sum(vals))
      const balances = vals.map((v, j) => ({ personId: `p${j}`, balanceCents: v }))
      // Direktzahlungen von Gästen an Empfänger ändern nichts am Ergebnis
      const guests = Array.from({ length: Math.floor(r() * 4) }, () => ({ fromPersonId: `p${Math.floor(r() * vals.length)}`, toPersonId: `p${Math.floor(r() * vals.length)}`, maxCents: Math.floor(r() * 50_000) }))
      const t = suggestTransfers(balances, guests)
      expect(t.length).toBeLessThanOrEqual(balances.length - 1 + guests.length)
      expect(t.every((x) => x.amountCents > 0 && x.fromPersonId !== x.toPersonId)).toBe(true)
      const left = new Map(balances.map((x) => [x.personId, x.balanceCents]))
      for (const x of t) {
        left.set(x.fromPersonId, left.get(x.fromPersonId)! + x.amountCents)
        left.set(x.toPersonId, left.get(x.toPersonId)! - x.amountCents)
      }
      for (const v of left.values()) expect(v).toBe(0)
    }
  })

  it('Zeitraum-Grenzen: Jahr = 1.1. bis 31.12., Monat bis zum Monatsletzten, Schaltjahr', () => {
    expect(resolvePeriod({ kind: 'year', year: 2028 })).toEqual({ from: '2028-01-01', to: '2028-12-31' })
    expect(resolvePeriod({ kind: 'month', year: 2028, month: 2 })).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(resolvePeriod({ kind: 'month', year: 2027, month: 2 })).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    expect(resolvePeriod({ kind: 'range', from: '2027-05-01', to: '2027-01-01' })).toEqual({ from: '2027-01-01', to: '2027-05-01' })
  })
})
