/**
 * Bereits eingetragene Zahlungen der Gäste einer Festpreis-Fahrt – für die Hinweise im Fahrtformular und
 * vor dem Löschen. Eingetragene Zahlungen ändert die App nie von selbst; Abweichungen werden zu Schulden
 * oder Guthaben beim Gast.
 */
import type { Payment, Trip } from './types'
import { allocateCents } from './allocate'

interface GuestPayments {
  /** Beim Anlegen genau dieser Fahrt als „schon bezahlt“ eingetragen. */
  linked: Payment[]
  /** Weitere einmalige Zahlungen der Gäste, die zu keiner vorhandenen Fahrt gehören (z. B. aus der Abrechnung). */
  other: Payment[]
}

export function guestPayments(tripId: string | undefined, guestIds: string[], payments: Payment[], trips: Pick<Trip, 'id'>[]): GuestPayments {
  const tripIds = new Set(trips.map((t) => t.id))
  return {
    linked: tripId ? payments.filter((p) => p.tripId === tripId) : [],
    other: payments.filter((p) => guestIds.includes(p.fromPersonId) && !p.recurrence && !(p.tripId && tripIds.has(p.tripId))),
  }
}

/** Festpreis-Anteil minus eingetragene Zahlung je Person: > 0 = schuldet noch, < 0 = Guthaben. Ausgeglichene fehlen. */
export function guestDifferences(fixedPriceCents: number, guestIds: string[], linked: Payment[]): { personId: string; cents: number }[] {
  const open = new Map<string, number>()
  allocateCents(fixedPriceCents, guestIds.map(() => 1)).forEach((cents, i) => open.set(guestIds[i], cents))
  for (const p of linked) open.set(p.fromPersonId, (open.get(p.fromPersonId) ?? 0) - p.amountCents)
  return [...open].map(([personId, cents]) => ({ personId, cents })).filter((x) => x.cents !== 0)
}
