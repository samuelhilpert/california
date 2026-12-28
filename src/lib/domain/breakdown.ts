/**
 * Rechenweg zum Saldo einer Person: Woraus setzen sich bezahlte Kosten, Kostenanteil,
 * Vorauszahlungen und Ausgleichszahlungen zusammen? Die Zeilen ergeben exakt den Saldo.
 */
import type { Settlement } from './settlement'
import type { IsoDate } from './types'
import { tripGoal } from './stats'

type BreakdownLine =
  /** Bezahlte Kosten einer Ausgabe (bei wiederkehrenden Kosten alle Fälligkeiten im Zeitraum). */
  | { type: 'paid'; expenseId: string; title: string; count: number; cents: number }
  /** Anteil an den Kilometerkosten (negativ). */
  | { type: 'perKm'; km: number; pricePerKm: number | null; cents: number }
  /**
   * Festpreis-Fahrt: als Gast der Festpreis (Vergleich: Fahrtkosten nach km) oder als Empfänger
   * der Anteil an der Differenz Fahrtkosten − Festpreis (positiv bei Überschuss).
   */
  | { type: 'fixed'; role: 'guest' | 'recipient'; tripId: string; date: IsoDate; to?: string; km: number; tripCostCents: number; fixedPriceCents: number; splitBy: number; guestIds: string[]; cents: number }
  /**
   * Kostenübernahme einer Fahrt: Anteil einer anderen Person übernommen (paid = true, negativ) oder
   * vom eigenen Anteil übernommen bekommen (positiv). km: übernommene Kilometer, whole: ganzer Anteil.
   */
  | { type: 'takeover'; paid: boolean; otherPersonId: string; tripId: string; date: IsoDate; to?: string; km: number; whole: boolean; cents: number }
  /**
   * Aufgeteilte Fahrt: Ausgleich zwischen dem Teil der Aufteilung (shareCents) und dem eigenen Anteil
   * nach km (ownCents); cents = ownCents − shareCents (positiv: trägt weniger, als gefahren).
   */
  | { type: 'split'; tripId: string; date: IsoDate; to?: string; splitIds: string[]; tripCostCents: number; shareCents: number; ownCents: number; cents: number }
  /** Anteil an direkt zugeordneten Kosten einer Ausgabe (negativ); percent: fester Prozentsatz, sonst zu gleichen Teilen. */
  | { type: 'direct'; expenseId: string; title: string; count: number; sharedBy: number; percent?: number; costCents: number; cents: number }
  /** Vorauszahlungen eines Dauerauftrags bzw. einer Einzelzahlung: an jemanden (+) oder von jemandem (−). */
  | { type: 'advance'; paymentId: string; otherPersonId: string; sent: boolean; count: number; cents: number }
  /** Ausgleichszahlung: an jemanden (+) oder von jemandem (−). */
  | { type: 'settlement'; paymentId: string; otherPersonId: string; sent: boolean; date: IsoDate; cents: number }

export interface BalanceBreakdown {
  lines: BreakdownLine[]
  /** Summe der Zeilen = Saldo der Person. */
  totalCents: number
}

export function balanceBreakdown(s: Settlement, personId: string): BalanceBreakdown {
  const lines: BreakdownLine[] = []

  // Bezahlte Kosten, je Ausgabe zusammengefasst
  const paid = new Map<string, Extract<BreakdownLine, { type: 'paid' }>>()
  for (const c of s.costs) {
    if (c.paidBy !== personId) continue
    const l = paid.get(c.expenseId) ?? { type: 'paid', expenseId: c.expenseId, title: c.title, count: 0, cents: 0 }
    l.count++
    l.cents += c.amountCents
    paid.set(c.expenseId, l)
  }
  lines.push(...paid.values())

  // Kostenanteil: Kilometerkosten und Direktkosten
  const p = s.persons.find((x) => x.personId === personId)
  // Nur normal abgerechnete Fahrten – Festpreis-Fahrten haben eigene Zeilen
  const kmByKm = s.trips.flatMap((t) => t.shares).filter((x) => x.personId === personId && !x.fixed).reduce((a, x) => a + x.km, 0)
  if (p && (p.perKmCents !== 0 || kmByKm > 0)) lines.push({ type: 'perKm', km: Math.round(kmByKm * 1e6) / 1e6, pricePerKm: s.pricePerKm, cents: -p.perKmCents })
  const tripById = new Map(s.includedTrips.map((t) => [t.id, t]))
  for (const t of s.trips) {
    const sh = t.shares.find((x) => x.personId === personId && x.fixed)
    const trip = tripById.get(t.tripId)
    if (!sh || !trip || t.fixedPriceCents == null) continue
    lines.push({
      type: 'fixed',
      role: sh.fixed!,
      tripId: t.tripId,
      date: trip.startDate,
      ...(tripGoal(trip) ? { to: tripGoal(trip) } : {}),
      km: t.km,
      tripCostCents: t.costCents,
      fixedPriceCents: t.fixedPriceCents,
      splitBy: t.shares.filter((x) => x.fixed === sh.fixed).length,
      guestIds: trip.personIds,
      cents: -sh.cents,
    })
  }
  for (const t of s.trips) {
    const trip = tripById.get(t.tripId)
    if (!trip) continue
    const sp = t.split?.find((x) => x.personId === personId)
    if (sp && sp.cents !== sp.ownCents) {
      lines.push({
        type: 'split', tripId: t.tripId, date: trip.startDate, ...(tripGoal(trip) ? { to: tripGoal(trip) } : {}),
        splitIds: trip.costSplitIds ?? [], tripCostCents: t.costCents, shareCents: sp.cents, ownCents: sp.ownCents, cents: sp.ownCents - sp.cents,
      })
    }
    for (const x of t.takeovers ?? []) {
      const paid = x.personId === personId
      if (!paid && x.fromPersonId !== personId) continue
      lines.push({
        type: 'takeover', paid, otherPersonId: paid ? x.fromPersonId : x.personId, tripId: t.tripId, date: trip.startDate,
        ...(tripGoal(trip) ? { to: tripGoal(trip) } : {}), km: x.km, whole: x.whole, cents: paid ? -x.cents : x.cents,
      })
    }
  }
  const costById = new Map(s.costs.map((c) => [c.id, c]))
  const direct = new Map<string, Extract<BreakdownLine, { type: 'direct' }>>()
  for (const d of s.directShares) {
    if (d.personId !== personId) continue
    const c = costById.get(d.costId)
    if (!c) continue
    const percent = c.directPercents?.[personId]
    const l = direct.get(c.expenseId) ?? { type: 'direct', expenseId: c.expenseId, title: c.title, count: 0, sharedBy: c.directPersonIds.length, ...(percent != null ? { percent } : {}), costCents: 0, cents: 0 }
    l.count++
    l.costCents += c.amountCents
    l.cents -= d.cents
    direct.set(c.expenseId, l)
  }
  lines.push(...direct.values())

  // Zahlungen: Vorauszahlungen je Dauerauftrag und Richtung, Ausgleichszahlungen einzeln
  const advances = new Map<string, Extract<BreakdownLine, { type: 'advance' }>>()
  const settlements: BreakdownLine[] = []
  for (const e of s.payments) {
    if (e.fromPersonId === e.toPersonId) continue
    const sent = e.fromPersonId === personId
    if (!sent && e.toPersonId !== personId) continue
    const signed = sent ? e.amountCents : -e.amountCents
    const otherPersonId = sent ? e.toPersonId : e.fromPersonId
    if (e.kind === 'advance') {
      const key = `${e.paymentId}|${sent}`
      const l = advances.get(key) ?? { type: 'advance', paymentId: e.paymentId, otherPersonId, sent, count: 0, cents: 0 }
      l.count++
      l.cents += signed
      advances.set(key, l)
    } else {
      settlements.push({ type: 'settlement', paymentId: e.paymentId, otherPersonId, sent, date: e.date, cents: signed })
    }
  }
  lines.push(...advances.values(), ...settlements)
  return { lines, totalCents: lines.reduce((a, l) => a + l.cents, 0) }
}
