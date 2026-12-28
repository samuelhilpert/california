/**
 * Zentrale Kostenverteilung – reine Funktionen ohne Abhängigkeit zu UI oder Speicherung.
 *
 * Ablauf:
 *  1. Kostenbuchungen des Zeitraums summieren (getrennt nach Verteilungsart).
 *  2. Kilometer aller gültigen Fahrten des Zeitraums summieren (jede Fahrt genau einmal).
 *  3. Kilometerpreis = kilometerbezogene Kosten / Gesamtkilometer.
 *  4. Fahrtkosten = Kilometer der Fahrt × Kilometerpreis (centgenau per Restbetragsverfahren).
 *  5. Fahrtkosten zu gleichen Teilen auf die Beteiligten der Fahrt verteilen (ebenfalls centgenau).
 *     Festpreis-Fahrt: Die Beteiligten tragen den Festpreis; die Empfänger tragen die Differenz zwischen
 *     Fahrtkosten und Festpreis (bzw. teilen sich den Überschuss) – je zu gleichen Teilen.
 *     Aufteilung: Die Fahrtkosten tragen statt der Fahrenden die gewählten Personen zu gleichen Teilen.
 *     Kostenübernahme: Der Anteil einer mitfahrenden Person (ganz oder für x km) wird einer anderen
 *     Person angerechnet. Kilometer und Fahrtenzahl bleiben bei den Fahrenden.
 *  6. Direkt zugeordnete Kosten auf die ausdrücklich gewählten Personen verteilen – zu gleichen Teilen
 *     oder nach Prozent (z. B. 40/40/20).
 *  7. Anteile je Person summieren.
 */
import { allocateCents } from './allocate'
import { percentWeights } from './directShares'
import { inRange, resolvePeriod, type DateRange, type PeriodSpec } from './period'
import { expandExpenses, expandPayments } from './recurrence'
import { maxDate } from './dates'
import { computeBalances, type BalanceResult } from './balance'
import { findOdometerIssues, type OdometerIssue } from './tripChecks'
import type { CostEntry, Expense, IsoDate, Payment, PaymentEntry, Person, Trip, TripTakeover } from './types'
import { formatDate, formatEuro, formatKm } from '../format'

export type TripLike = Pick<Trip, 'id' | 'startDate' | 'km' | 'personIds'> &
  Partial<Pick<Trip, 'endDate' | 'odoStart' | 'odoEnd' | 'fixedPriceCents' | 'fixedPriceRecipientIds' | 'takeovers' | 'costSplitIds'>>

interface TripShare {
  personId: string
  /** Tatsächlich gefahrene Kilometer (anteilig); Empfänger eines Festpreises: 0. */
  km: number
  /** Anteil an den Kosten der Fahrt. */
  cents: number
  /** Nur bei Festpreis-Fahrten: Gast (trägt den Festpreis) oder Empfänger (trägt die Differenz). */
  fixed?: 'guest' | 'recipient'
}

interface TripResult {
  tripId: string
  km: number
  costCents: number
  shares: TripShare[]
  /** Nur bei Festpreis-Fahrten. */
  fixedPriceCents?: number
  /** Kostenübernahmen dieser Fahrt mit dem übernommenen Betrag. */
  takeovers?: TakeoverResult[]
  /** Aufteilung: wer die Fahrt statt der Fahrenden trägt – je Person ihr Teil und ihr Anteil nach km. */
  split?: { personId: string; cents: number; ownCents: number }[]
}

export interface TakeoverResult {
  /** Wer zahlt. */
  personId: string
  /** Wessen Anteil übernommen wird. */
  fromPersonId: string
  /** Übernommene Kilometer (beim ganzen Anteil: Kilometer der Fahrt / Anzahl Fahrende). */
  km: number
  whole: boolean
  cents: number
}

interface DirectShare {
  costId: string
  personId: string
  cents: number
}

interface PersonResult {
  personId: string
  /** Anteilige Kilometer (Kilometer der Fahrt / Anzahl Beteiligte, summiert). */
  km: number
  tripCount: number
  perKmCents: number
  directCents: number
  /** Festpreis-Fahrten: als Gast getragener Festpreis bzw. als Empfänger getragene Differenz (− = Überschuss). */
  fixedCents: number
  /**
   * Aufteilungen und Kostenübernahmen: + trägt für andere mit, − wird von anderen mitgetragen.
   * Fehlt in Abrechnungen, die vor Einführung der Übernahmen abgeschlossen wurden.
   */
  takeoverCents?: number
  totalCents: number
  tripIds: string[]
}

interface CategoryResult {
  categoryId: string
  totalCents: number
  perKmCents: number
  directCents: number
  entryCount: number
}

type InvalidReason = 'invalid-km' | 'no-persons' | 'duplicate-persons' | 'odometer' | 'fixed-price' | 'takeover'

interface InvalidTrip {
  tripId: string
  reason: InvalidReason
}

type DistributionStatus = 'ok' | 'no-trips' | 'zero-km' | 'no-costs'

export interface Distribution {
  status: DistributionStatus
  totalCostCents: number
  perKmCostCents: number
  directCostCents: number
  /** Kosten, die mangels Kilometern oder Personen nicht verteilt werden konnten. */
  undistributedCents: number
  /** Summe aller Personenanteile – entspricht immer totalCostCents - undistributedCents. */
  distributedCents: number
  totalKm: number
  tripCount: number
  /** Exakter Kilometerpreis in Euro (ungerundet); null, wenn keine Kilometer vorhanden. */
  pricePerKm: number | null
  trips: TripResult[]
  persons: PersonResult[]
  categories: CategoryResult[]
  directShares: DirectShare[]
  invalidTrips: InvalidTrip[]
  /** Direktkosten ohne zugeordnete Personen. */
  unassignedDirectCostIds: string[]
}

export function validateTripForCalc(t: TripLike): InvalidReason | null {
  if (typeof t.km !== 'number' || !Number.isFinite(t.km) || t.km < 0) return 'invalid-km'
  if (!t.personIds || t.personIds.length === 0) return 'no-persons'
  if (new Set(t.personIds).size !== t.personIds.length) return 'duplicate-persons'
  if (t.odoStart != null && t.odoEnd != null && t.odoEnd < t.odoStart) return 'odometer'
  if (t.fixedPriceCents != null) {
    const r = t.fixedPriceRecipientIds ?? []
    if (!Number.isInteger(t.fixedPriceCents) || t.fixedPriceCents <= 0) return 'fixed-price'
    if (r.length === 0 || new Set(r).size !== r.length || r.some((id) => t.personIds.includes(id))) return 'fixed-price'
  }
  if (t.takeovers?.length && !takeoversValid(t)) return 'takeover'
  if (t.costSplitIds && !splitValid(t)) return 'takeover'
  return null
}

function splitValid(t: TripLike): boolean {
  const ids = t.costSplitIds ?? []
  return ids.length > 0 && new Set(ids).size === ids.length && ids.every(Boolean) && t.fixedPriceCents == null && !t.takeovers?.length
}

/**
 * Übernahmen nur bei Abrechnung nach km. Zum Anteil einer Person können mehrere beitragen – zusammen
 * höchstens ihre Kilometer; „ganzer Anteil“ nur als einzige Übernahme dieses Anteils.
 */
function takeoversValid(t: TripLike): boolean {
  const list = t.takeovers ?? []
  if (t.fixedPriceCents != null) return false
  if (new Set(list.map((x) => `${x.fromPersonId}|${x.personId}`)).size !== list.length) return false
  const shareKm = t.km / t.personIds.length
  const valid = list.every((x) =>
    x.personId && x.personId !== x.fromPersonId && t.personIds.includes(x.fromPersonId) &&
    (x.km == null || (Number.isFinite(x.km) && x.km > 0)))
  return valid && [...groupByFrom(list).values()].every((g) =>
    g.some((x) => x.km == null) ? g.length === 1 : g.reduce((a, x) => a + x.km!, 0) <= shareKm + 1e-9)
}

function groupByFrom<T extends { fromPersonId: string }>(list: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const x of list) m.set(x.fromPersonId, [...(m.get(x.fromPersonId) ?? []), x])
  return m
}

/** Kern der Kostenverteilung für bereits gefilterte Fahrten und Kostenbuchungen. */
export function computeDistribution(trips: TripLike[], costs: CostEntry[]): Distribution {
  const invalidTrips: InvalidTrip[] = []
  const valid: TripLike[] = []
  for (const t of trips) {
    const reason = validateTripForCalc(t)
    if (reason) invalidTrips.push({ tripId: t.id, reason })
    else valid.push(t)
  }
  // Stabile Reihenfolge: nach Datum, dann ID – damit Restcents reproduzierbar landen.
  valid.sort((a, b) => (a.startDate === b.startDate ? (a.id < b.id ? -1 : 1) : a.startDate < b.startDate ? -1 : 1))

  const totalKm = round6(valid.reduce((s, t) => s + t.km, 0))
  const perKmCosts = costs.filter((c) => c.allocation === 'perKm')
  const directCosts = costs.filter((c) => c.allocation === 'direct')
  const perKmCostCents = sum(perKmCosts.map((c) => c.amountCents))
  const directCostCents = sum(directCosts.map((c) => c.amountCents))
  const totalCostCents = perKmCostCents + directCostCents

  const personMap = new Map<string, PersonResult>()
  const person = (id: string) => {
    let p = personMap.get(id)
    if (!p) {
      p = { personId: id, km: 0, tripCount: 0, perKmCents: 0, directCents: 0, fixedCents: 0, takeoverCents: 0, totalCents: 0, tripIds: [] }
      personMap.set(id, p)
    }
    return p
  }

  // --- Kilometerbezogene Kosten ---
  const tripResults: TripResult[] = []
  let undistributedCents = 0
  // Gerechnet wird auf 0,001 km genau – kleinere Angaben zählen wie 0 km (sonst Verteilung unmöglich)
  const canDistributeKm = valid.some((t) => Math.round(t.km * 1000) > 0)
  const tripCents = canDistributeKm
    ? allocateCents(perKmCostCents, valid.map((t) => t.km))
    : valid.map(() => 0)
  if (!canDistributeKm) undistributedCents += perKmCostCents

  valid.forEach((t, idx) => {
    for (const pid of t.personIds) {
      const p = person(pid)
      p.tripCount += 1
      p.tripIds.push(t.id)
    }
    if (t.fixedPriceCents != null) {
      // Festpreis: Gäste tragen den Festpreis, Empfänger die Differenz zu den Fahrtkosten (negativ = Überschuss).
      const fixed = t.fixedPriceCents
      const recipients = t.fixedPriceRecipientIds!
      const n = t.personIds.length
      // Ohne Versatz: muss zur Aufteilung der direkt bezahlten Festpreise (repo.saveTrip, guestDifferences) passen
      const guestParts = allocateCents(fixed, t.personIds.map(() => 1))
      const diffParts = allocateCents(tripCents[idx] - fixed, recipients.map(() => 1), idx)
      const shares: TripShare[] = [
        ...t.personIds.map((pid, i) => ({ personId: pid, km: t.km / n, cents: guestParts[i], fixed: 'guest' as const })),
        ...recipients.map((pid, i) => ({ personId: pid, km: 0, cents: diffParts[i], fixed: 'recipient' as const })),
      ]
      tripResults.push({ tripId: t.id, km: t.km, costCents: tripCents[idx], shares, fixedPriceCents: fixed })
      for (const sh of shares) {
        const p = person(sh.personId)
        p.km += sh.km
        p.fixedCents += sh.cents
      }
      return
    }
    const n = t.personIds.length
    const parts = allocateCents(tripCents[idx], t.personIds.map(() => 1), idx)
    const shares = t.personIds.map((pid, i) => ({ personId: pid, km: t.km / n, cents: parts[i] }))
    for (const sh of shares) {
      const p = person(sh.personId)
      p.km += sh.km
      p.perKmCents += sh.cents
    }
    // Aufteilung: Die gewählten Personen tragen die Fahrt zu gleichen Teilen; die km bleiben
    let split: TripResult['split']
    if (t.costSplitIds) {
      // Gleiche Reihenfolge wie bei den Fahrenden: Sind es dieselben Personen, landen auch die
      // Restcents genauso – sonst entstünde eine scheinbare Aufteilung von ±1 Cent
      const ids = [...t.personIds, ...t.costSplitIds.filter((id) => !t.personIds.includes(id))]
      const bearers = ids.filter((id) => t.costSplitIds!.includes(id))
      const parts = allocateCents(tripCents[idx], bearers.map(() => 1), idx)
      const own = new Map(shares.map((s) => [s.personId, s.cents]))
      split = ids.map((pid) => {
        const i = bearers.indexOf(pid)
        const cents = i >= 0 ? parts[i] : 0
        const ownCents = own.get(pid) ?? 0
        person(pid).takeoverCents! += cents - ownCents
        return { personId: pid, cents, ownCents }
      })
    }
    // Übernahmen: Geld wandert vom Anteil der fahrenden Person zur übernehmenden, die km bleiben
    // Je Anteil centgenau nach km verteilt: Beiträge und der Rest, den die Person selbst trägt
    const amounts = new Map<TripTakeover, number>()
    for (const [from, group] of groupByFrom(t.takeovers ?? [])) {
      const sh = shares.find((s) => s.personId === from)!
      if (Math.round(sh.km * 1000) <= 0) {
        // Fahrt ohne Kilometer kostet nichts; der ganze Anteil (0 €) bleibt formal übernommen
        group.forEach((x) => amounts.set(x, x.km == null ? sh.cents : 0))
        continue
      }
      const kms = group.map((x) => Math.min(x.km ?? sh.km, sh.km))
      // Fein gerechnet (10⁻⁶ km): Anteile wie 1.234,57 km ÷ 3 sind nicht endlich – so bleibt jeder Betrag
      // weniger als 1 Cent vom exakten Wert entfernt
      const parts = allocateCents(sh.cents, [...kms, Math.max(0, sh.km - kms.reduce((a, b) => a + b, 0))], 0, 1_000_000)
      group.forEach((x, i) => amounts.set(x, parts[i]))
    }
    const takeovers = (t.takeovers ?? []).map((x): TakeoverResult => {
      const sh = shares.find((s) => s.personId === x.fromPersonId)!
      const cents = amounts.get(x)!
      person(x.personId).takeoverCents! += cents
      person(x.fromPersonId).takeoverCents! -= cents
      return { personId: x.personId, fromPersonId: x.fromPersonId, km: x.km != null ? Math.min(x.km, sh.km) : sh.km, whole: x.km == null || x.km >= sh.km, cents }
    })
    tripResults.push({ tripId: t.id, km: t.km, costCents: tripCents[idx], shares, ...(takeovers.length ? { takeovers } : {}), ...(split ? { split } : {}) })
  })

  // --- Direkt zugeordnete Kosten ---
  const directShares: DirectShare[] = []
  const unassignedDirectCostIds: string[] = []
  // Nach Prozent: fortlaufend je Ausgabe gerundet. Würde jede Rate einzeln gerundet, bekäme bei 40/40/20
  // immer dieselbe Person den Restcent – so stimmt der Schlüssel auch über viele Monate auf den Cent.
  const running = new Map<string, { total: number; given: number[] }>()
  const percentParts = (c: CostEntry, weights: number[]) => {
    const before = running.get(c.expenseId) ?? { total: 0, given: weights.map(() => 0) }
    const total = before.total + c.amountCents
    const given = allocateCents(total, weights)
    running.set(c.expenseId, { total, given })
    return given.map((g, i) => g - before.given[i])
  }
  directCosts.forEach((c, idx) => {
    const ids = [...new Set(c.directPersonIds)]
    if (ids.length === 0) {
      undistributedCents += c.amountCents
      unassignedDirectCostIds.push(c.id)
      return
    }
    const weights = percentWeights(ids, c.directPercents)
    const parts = weights ? percentParts(c, weights) : allocateCents(c.amountCents, ids.map(() => 1), idx)
    ids.forEach((pid, i) => {
      directShares.push({ costId: c.id, personId: pid, cents: parts[i] })
      person(pid).directCents += parts[i]
    })
  })

  const persons = [...personMap.values()].map((p) => ({
    ...p,
    km: round6(p.km),
    totalCents: p.perKmCents + p.directCents + p.fixedCents + (p.takeoverCents ?? 0),
  }))

  // --- Kategorien ---
  const catMap = new Map<string, CategoryResult>()
  for (const c of costs) {
    let r = catMap.get(c.categoryId)
    if (!r) {
      r = { categoryId: c.categoryId, totalCents: 0, perKmCents: 0, directCents: 0, entryCount: 0 }
      catMap.set(c.categoryId, r)
    }
    r.totalCents += c.amountCents
    r.entryCount += 1
    if (c.allocation === 'perKm') r.perKmCents += c.amountCents
    else r.directCents += c.amountCents
  }
  const categories = [...catMap.values()].sort((a, b) => b.totalCents - a.totalCents)

  const distributedCents = sum(persons.map((p) => p.totalCents))

  let status: DistributionStatus = 'ok'
  if (valid.length === 0) status = 'no-trips'
  else if (!canDistributeKm) status = 'zero-km'
  else if (costs.length === 0) status = 'no-costs'

  return {
    status,
    totalCostCents,
    perKmCostCents,
    directCostCents,
    undistributedCents,
    distributedCents,
    totalKm,
    tripCount: valid.length,
    pricePerKm: canDistributeKm ? perKmCostCents / 100 / totalKm : null,
    trips: tripResults,
    persons,
    categories,
    directShares,
    invalidTrips,
    unassignedDirectCostIds,
  }
}

// ---------------------------------------------------------------------------
// Abrechnung mit Zeitraumlogik
// ---------------------------------------------------------------------------

type NoticeLevel = 'info' | 'warning' | 'error'

export interface Notice {
  level: NoticeLevel
  code: string
  message: string
}

export interface SettlementInput {
  trips: Trip[]
  expenses: Expense[]
  persons: Person[]
  payments?: Payment[]
}

interface SettlementOptions {
  /** Zeitraum für Fahrten, Kosten und Zahlungen. */
  period: PeriodSpec
  today: IsoDate
}

export interface Settlement extends Distribution {
  /** Zeitraum für Fahrten, Kosten und Zahlungen (Name aus älteren gespeicherten Abrechnungen). */
  tripRange: DateRange
  /** Berücksichtigte Kostenbuchungen. */
  costs: CostEntry[]
  /** Berücksichtigte Fahrten (inkl. ungültiger, siehe invalidTrips). */
  includedTrips: Trip[]
  /** Tatsächlicher Datumsbereich der berücksichtigten Fahrten bzw. Kosten. */
  actualTripSpan: DateRange
  actualCostSpan: DateRange
  notices: Notice[]
  /** Ausgleich: bezahlte Kosten, Anteile, Vorauszahlungen und Ausgleichszahlungen (Zahlungen im Zeitraum). */
  balance: BalanceResult
  /** Einzelzahlungen im Zeitraum (Daueraufträge je Fälligkeit). */
  payments: PaymentEntry[]
  /** Kilometerlücken/-überschneidungen, deren folgende Fahrt im Zeitraum liegt. */
  odometerIssues: OdometerIssue[]
}

/**
 * Periodenlogik (überall identisch):
 *  - Eine Fahrt gehört zu dem Zeitraum, in dem ihr Startdatum liegt.
 *  - Eine Kostenbuchung gehört zu dem Zeitraum, in dem ihr Buchungs-/Fälligkeitsdatum liegt.
 *  - Wiederkehrende Kosten werden je Fälligkeit gebucht (monatlich bzw. jährlich).
 *  - Unbefristete Wiederholungen werden bis zum Ende des Zeitraums erzeugt, höchstens jedoch bis
 *    heute bzw. bis zur letzten Fahrt (je nachdem, was später liegt).
 */
export function buildSettlement(input: SettlementInput, options: SettlementOptions): Settlement {
  const tripRange = resolvePeriod(options.period)

  const latestTrip = input.trips.reduce<IsoDate>((m, t) => maxDate(m, t.startDate), options.today)
  const horizon = tripRange.to ?? maxDate(options.today, latestTrip)
  const allCosts = expandExpenses(input.expenses, horizon)
  const costs = allCosts.filter((c) => inRange(c.date, tripRange)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const includedTrips = input.trips.filter((t) => inRange(t.startDate, tripRange))

  const dist = computeDistribution(includedTrips, costs)

  const span = (dates: IsoDate[]): DateRange =>
    dates.length === 0 ? { from: null, to: null } : { from: dates.reduce((a, b) => (a < b ? a : b)), to: dates.reduce((a, b) => (a > b ? a : b)) }
  const actualTripSpan = span(includedTrips.map((t) => t.startDate))
  const actualCostSpan = span(costs.map((c) => c.date))

  const notices: Notice[] = []

  if (dist.status === 'no-trips' && dist.perKmCostCents > 0) {
    notices.push({
      level: 'error',
      code: 'no-trips',
      message: `Im gewählten Zeitraum gibt es keine gültigen Fahrten. Kilometerbezogene Kosten von ${formatEuro(dist.perKmCostCents)} können nicht verteilt werden.`,
    })
  } else if (dist.status === 'no-trips') {
    notices.push({ level: 'info', code: 'no-trips', message: 'Im gewählten Zeitraum gibt es keine Fahrten.' })
  } else if (dist.status === 'zero-km') {
    notices.push({
      level: 'error',
      code: 'zero-km',
      message: `Die Fahrten im Zeitraum haben zusammen 0 km. Ein Kilometerpreis kann nicht berechnet werden; ${formatEuro(dist.perKmCostCents)} bleiben unverteilt.`,
    })
  } else if (dist.status === 'no-costs') {
    notices.push({ level: 'info', code: 'no-costs', message: 'Im Zeitraum sind keine Kosten erfasst.' })
  }
  if (dist.invalidTrips.length > 0) {
    notices.push({
      level: 'warning',
      code: 'invalid-trips',
      message: `${dist.invalidTrips.length} Fahrt(en) wurden wegen fehlender oder ungültiger Angaben (Kilometer, Personen, Kilometerstand, Festpreis, Übernahme) nicht berücksichtigt.`,
    })
  }
  if (dist.unassignedDirectCostIds.length > 0) {
    notices.push({
      level: 'warning',
      code: 'unassigned-direct',
      message: `${dist.unassignedDirectCostIds.length} direkt zuzuordnende Kostenbuchung(en) haben keine Personen und bleiben unverteilt.`,
    })
  }
  const future = costs.filter((c) => c.date > options.today)
  if (future.length > 0) {
    notices.push({
      level: 'info',
      code: 'future-costs',
      message: `${future.length} Kostenbuchung(en) über ${formatEuro(sum(future.map((c) => c.amountCents)))} liegen in der Zukunft (z. B. noch ausstehende Leasingraten) und sind enthalten.`,
    })
  }
  if (tripRange.to) {
    const crossing = includedTrips.filter((t) => t.endDate && t.endDate > tripRange.to!)
    if (crossing.length > 0) {
      notices.push({
        level: 'info',
        code: 'crossing-trips',
        message: `${crossing.length} Fahrt(en) enden nach dem ${formatDate(tripRange.to)}. Sie werden vollständig dem Zeitraum ihres Startdatums zugeordnet.`,
      })
    }
  }

  const odometerIssues = findOdometerIssues(input.trips).filter((i) => {
    const next = input.trips.find((t) => t.id === i.nextTripId)
    return next ? inRange(next.startDate, tripRange) : false
  })
  const gaps = odometerIssues.filter((i) => i.type === 'gap')
  if (gaps.length > 0) {
    const km = gaps.reduce((a, g) => a + g.km, 0)
    notices.push({
      level: 'warning',
      code: 'odometer-gaps',
      message: `Zwischen den Kilometerständen fehlen ${formatKm(km)} (${gaps.length} Lücke(n)). Nicht erfasste Kilometer zahlt niemand – sie erhöhen den Kilometerpreis für alle. Bitte die fehlenden Fahrten im Fahrtenbuch nachtragen.`,
    })
  }
  const overlaps = odometerIssues.filter((i) => i.type === 'overlap')
  if (overlaps.length > 0) {
    notices.push({
      level: 'warning',
      code: 'odometer-overlaps',
      message: `${overlaps.length} Fahrt(en) überschneiden sich bei den Kilometerständen – möglicherweise doppelt erfasst oder vertippt.`,
    })
  }

  // Daueraufträge ohne Ende laufen wie unbefristete Kosten bis zum Zeitraumende bzw. bis heute.
  const paymentHorizon = tripRange.to ?? maxDate(options.today, latestTrip)
  const payments = expandPayments(input.payments ?? [], paymentHorizon)
    .filter((p) => inRange(p.date, tripRange))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const futureAdvances = payments.filter((p) => p.kind === 'advance' && p.date > options.today)
  if (futureAdvances.length > 0) {
    notices.push({
      level: 'info',
      code: 'future-advances',
      message: `${futureAdvances.length} Vorauszahlung(en) über ${formatEuro(sum(futureAdvances.map((p) => p.amountCents)))} liegen in der Zukunft (noch ausstehende Abschläge) und sind im Ausgleich enthalten.`,
    })
  }
  const balance = computeBalances(dist, costs, payments)

  return {
    ...dist,
    tripRange,
    costs,
    includedTrips,
    actualTripSpan,
    actualCostSpan,
    notices,
    balance,
    payments,
    odometerIssues,
  }
}

/**
 * Wer zahlt bei einer Fahrt am Ende wie viel – nach Festpreis, Aufteilung und Übernahmen.
 * Für die Anzeige; die Summe entspricht den Kosten der Fahrt (bzw. Festpreis + Differenz).
 */
export function tripPayers(t: TripResult): { personId: string; cents: number }[] {
  const out = new Map<string, number>()
  const add = (id: string, c: number) => out.set(id, (out.get(id) ?? 0) + c)
  if (t.split) for (const x of t.split) add(x.personId, x.cents)
  else for (const s of t.shares) add(s.personId, s.cents)
  for (const x of t.takeovers ?? []) {
    add(x.fromPersonId, -x.cents)
    add(x.personId, x.cents)
  }
  return [...out].map(([personId, cents]) => ({ personId, cents })).filter((x) => x.cents !== 0)
}

/** Nimmt die Personen aus der Abrechnung und ergänzt Personen ohne Anteil (für vollständige Tabellen). */
export function personRows(settlement: Distribution, persons: Person[]): (PersonResult & { name: string; active: boolean; known: boolean })[] {
  const byId = new Map(persons.map((p) => [p.id, p]))
  const rows = settlement.persons.map((r) => {
    const p = byId.get(r.personId)
    return { ...r, name: p?.name ?? 'Unbekannte Person', active: p?.active ?? false, known: Boolean(p) }
  })
  return rows.sort((a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name, 'de'))
}

function sum(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0)
}

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6
}
