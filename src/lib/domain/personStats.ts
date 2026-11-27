/**
 * Persönliche Auswertung („Meine Fahrten“): Fahrten, Kilometer, Nächte und Kostenanteil einer Person
 * im gewählten Jahr bzw. insgesamt – Stand heute, also ohne künftige Raten und Abschläge.
 * Kosten je Fahrt stammen aus derselben Abrechnung wie die Summen und ergeben zusammen genau den Anteil.
 */
import { buildSettlement, tripPayers, type Distribution, type SettlementInput } from './settlement'
import { tripNights } from './stats'
import type { IsoDate, Trip } from './types'
import type { PeriodSpec } from './period'

export interface PersonTripRow {
  trip: Trip
  /** Selbst gefahren oder nur mitbezahlt (Aufteilung, Übernahme, Festpreis-Empfänger). */
  drove: boolean
  /** Gefahrene Strecke (volle Fahrt-km, nur selbst gefahren) – geteilt werden nur die Kosten. */
  km: number
  /** Was die Person für diese Fahrt am Ende trägt. */
  cents: number
  /** Was sie ohne Aufteilung, Übernahme oder Festpreis nach km getragen hätte (0, wenn nicht gefahren). */
  ownCents: number
  /** Ergebnis der Fahrt in der Abrechnung – für Erklärungen (Aufteilung, Übernahmen, Festpreis). */
  result: Distribution['trips'][number]
}

interface SeriesPoint {
  key: string
  label: string
  km: number
  cents: number
}

export interface PersonOverview {
  rows: PersonTripRow[]
  /** Selbst gefahrene Fahrten. */
  tripCount: number
  /** Selbst gefahrene Strecke: volle km jeder Fahrt, auch wenn andere mitgefahren sind. */
  km: number
  nights: number
  shareCents: number
  perKmCents: number
  directCents: number
  fixedCents: number
  /** Aufteilungen und Übernahmen: + für andere mitgetragen, − von anderen mitgetragen. */
  takeoverCents: number
  paidCents: number
  balanceCents: number
  /** Für andere mitgetragen bzw. von anderen mitgetragen bekommen (Aufteilungen und Übernahmen). */
  coveredForOthersCents: number
  coveredByOthersCents: number
  series: SeriesPoint[]
  destinations: { name: string; count: number }[]
  companions: { personId: string; count: number }[]
  longest?: Trip
}

const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']

export function personOverview(input: SettlementInput, personId: string, year: number | null, years: number[], today: IsoDate): PersonOverview {
  const s = buildSettlement(input, { period: periodFor(year, today), today })
  const me = s.persons.find((p) => p.personId === personId)
  const bal = s.balance.balances.find((b) => b.personId === personId)
  const tripById = new Map(s.includedTrips.map((t) => [t.id, t]))

  let coveredForOthersCents = 0
  let coveredByOthersCents = 0
  const rows: PersonTripRow[] = []
  for (const r of s.trips) {
    const trip = tripById.get(r.tripId)
    if (!trip) continue
    const drove = trip.personIds.includes(personId)
    const cents = tripPayers(r).find((x) => x.personId === personId)?.cents ?? 0
    if (!drove && cents === 0) continue
    const ownCents = drove && r.fixedPriceCents == null ? (r.shares.find((x) => x.personId === personId)?.cents ?? 0) : 0
    rows.push({ trip, drove, km: drove ? r.km : 0, cents, ownCents, result: r })
    for (const x of r.takeovers ?? []) {
      if (x.personId === personId) coveredForOthersCents += x.cents
      if (x.fromPersonId === personId) coveredByOthersCents += x.cents
    }
    const sp = r.split?.find((x) => x.personId === personId)
    if (sp && sp.cents > sp.ownCents) coveredForOthersCents += sp.cents - sp.ownCents
    if (sp && sp.cents < sp.ownCents) coveredByOthersCents += sp.ownCents - sp.cents
  }
  rows.sort((a, b) => (a.trip.startDate < b.trip.startDate ? 1 : a.trip.startDate > b.trip.startDate ? -1 : 0))
  const driven = rows.filter((r) => r.drove).map((r) => r.trip)

  // Verlauf: Fahrtkosten im Monat (bzw. Jahr) der Fahrt, Direktkosten im Monat ihrer Fälligkeit
  const series: SeriesPoint[] = year != null
    ? MONTHS.map((label, i) => ({ key: `${year}-${String(i + 1).padStart(2, '0')}`, label, km: 0, cents: 0 }))
    : [...years].sort((a, b) => a - b).map((y) => ({ key: String(y), label: String(y), km: 0, cents: 0 }))
  const point = (date: IsoDate) => series.find((p) => date.startsWith(p.key))
  for (const r of rows) {
    const p = point(r.trip.startDate)
    if (p) {
      p.km += r.km
      p.cents += r.cents
    }
  }
  const costDate = new Map(s.costs.map((c) => [c.id, c.date]))
  for (const d of s.directShares) {
    const p = d.personId === personId ? point(costDate.get(d.costId) ?? '') : undefined
    if (p) p.cents += d.cents
  }

  const count = <K>(keys: K[]) => {
    const m = new Map<K, number>()
    for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1)
    return [...m].sort((a, b) => b[1] - a[1])
  }

  return {
    rows,
    tripCount: driven.length,
    km: driven.reduce((a, t) => a + t.km, 0),
    nights: driven.reduce((a, t) => a + tripNights(t), 0),
    shareCents: me?.totalCents ?? 0,
    perKmCents: me?.perKmCents ?? 0,
    directCents: me?.directCents ?? 0,
    fixedCents: me?.fixedCents ?? 0,
    takeoverCents: me?.takeoverCents ?? 0,
    paidCents: bal?.paidCents ?? 0,
    balanceCents: bal?.balanceCents ?? 0,
    coveredForOthersCents,
    coveredByOthersCents,
    series,
    destinations: count(driven.map((t) => t.to?.trim()).filter((x): x is string => !!x)).slice(0, 5).map(([name, n]) => ({ name, count: n })),
    companions: count(driven.flatMap((t) => t.personIds.filter((id) => id !== personId))).map(([id, n]) => ({ personId: id, count: n })),
    longest: driven.reduce<Trip | undefined>((m, t) => (!m || t.km > m.km ? t : m), undefined),
  }
}

/** Jahr bzw. alles – jeweils nur bis heute, wie die übrige Statistik. */
function periodFor(year: number | null, today: IsoDate): PeriodSpec {
  if (year == null) return { kind: 'until', to: today }
  const from = `${year}-01-01`
  const end = `${year}-12-31`
  const to = end < today ? end : today < from ? end : today
  return { kind: 'range', from, to }
}
