import type { Trip } from './types'

export interface OdometerIssue {
  type: 'gap' | 'overlap'
  prevTripId: string
  nextTripId: string
  /** Kilometerstand am Ende der vorherigen Fahrt. */
  fromKm: number
  /** Kilometerstand am Beginn der folgenden Fahrt. */
  toKm: number
  /** Größe der Lücke bzw. Überschneidung in km (immer positiv). */
  km: number
}

/**
 * Prüft aufeinanderfolgende Fahrten mit Kilometerständen. Endet eine Fahrt bei 1.020 km und die
 * nächste beginnt bei 1.400 km, sind 380 km nicht erfasst – diese würden sonst niemandem zugerechnet
 * und den Kilometerpreis für alle erhöhen. Überschneidungen deuten auf Tippfehler oder doppelte Fahrten hin.
 * Fahrten nur mit Kilometern, die zeitlich dazwischen liegen, füllen die Lücke: Die Meldung bezieht sich
 * dann auf die letzte dieser Fahrten, und eine nachgetragene Fahrt beginnt an deren (berechnetem) Ende.
 */
export function findOdometerIssues(trips: Trip[], toleranceKm = 0): OdometerIssue[] {
  const chrono = byDate(trips)
  const pos = new Map(chrono.map((t, i) => [t.id, i]))
  const withOdo = trips.filter(hasOdometer).sort((a, b) => a.odoStart! - b.odoStart! || a.odoEnd! - b.odoEnd! || a.startDate.localeCompare(b.startDate))
  const counted = new Set<string>()
  const issues: OdometerIssue[] = []
  for (let i = 1; i < withOdo.length; i++) {
    const prev = withOdo[i - 1]
    const next = withOdo[i]
    // Nur-km-Fahrten zwischen den beiden (nach Datum), jede höchstens einmal
    const between = chrono.slice(pos.get(prev.id)! + 1, pos.get(next.id)).filter((t) => !hasOdometer(t) && kmUsable(t) && !counted.has(t.id))
    for (const t of between) counted.add(t.id)
    const fromKm = Math.round((prev.odoEnd! + between.reduce((a, t) => a + t.km, 0)) * 10) / 10
    const prevTripId = between.at(-1)?.id ?? prev.id
    const diff = Math.round((next.odoStart! - fromKm) * 10) / 10
    if (diff > toleranceKm) issues.push({ type: 'gap', prevTripId, nextTripId: next.id, fromKm, toKm: next.odoStart!, km: diff })
    else if (diff < -toleranceKm) issues.push({ type: 'overlap', prevTripId, nextTripId: next.id, fromKm, toKm: next.odoStart!, km: -diff })
  }
  return issues
}

const hasOdometer = (t: Trip) => t.odoStart != null && t.odoEnd != null && Number.isFinite(t.odoStart) && Number.isFinite(t.odoEnd) && t.odoEnd >= t.odoStart
const kmUsable = (t: Trip) => Number.isFinite(t.km) && t.km >= 0
/** Reihenfolge wie im Fahrtenbuch: nach Startdatum, am selben Tag nach Erfassung. */
const byDate = (trips: Trip[]) => [...trips].sort((a, b) => (a.startDate === b.startDate ? a.createdAt.localeCompare(b.createdAt) : a.startDate < b.startDate ? -1 : 1))

export interface OdometerReading {
  start: number
  end: number
  /** Nicht erfasst, sondern aus der Nachbarfahrt und den gefahrenen Kilometern fortgeschrieben. */
  estimated: boolean
}

/**
 * Kilometerstand je Fahrt – nur zur Anzeige. Fahrten ohne Kilometerstand schließen an die vorherige
 * Fahrt an (deren Ende + gefahrene km); Fahrten vor dem ersten erfassten Stand werden von der folgenden
 * Fahrt zurückgerechnet. Gespeichert wird nichts, die Lückenprüfung nutzt weiter nur erfasste Stände.
 */
export function odometerReadings(trips: Trip[]): Map<string, OdometerReading> {
  const sorted = byDate(trips)
  const out = new Map<string, OdometerReading>()
  let prevEnd: number | undefined
  for (const t of sorted) {
    if (hasOdometer(t)) out.set(t.id, { start: t.odoStart!, end: t.odoEnd!, estimated: false })
    else if (prevEnd != null && kmUsable(t)) out.set(t.id, { start: prevEnd, end: prevEnd + t.km, estimated: true })
    prevEnd = out.get(t.id)?.end ?? prevEnd
  }
  let nextStart: number | undefined
  for (const t of sorted.reverse()) {
    const r = out.get(t.id)
    if (!r && nextStart != null && kmUsable(t) && nextStart - t.km >= 0) out.set(t.id, { start: nextStart - t.km, end: nextStart, estimated: true })
    nextStart = out.get(t.id)?.start ?? nextStart
  }
  return out
}

/**
 * Sucht bereits erfasste Fahrten, die vermutlich dieselbe Fahrt sind:
 * gleiches Startdatum und gleiche Kilometer, oder sich überschneidende Kilometerstände.
 */
export function findSimilarTrips(draft: Pick<Trip, 'startDate' | 'km'> & Partial<Pick<Trip, 'odoStart' | 'odoEnd'>>, trips: Trip[], excludeId?: string): Trip[] {
  return trips.filter((t) => {
    if (t.id === excludeId) return false
    if (t.startDate === draft.startDate && Math.abs(t.km - draft.km) < 0.05) return true
    if (draft.odoStart != null && draft.odoEnd != null && t.odoStart != null && t.odoEnd != null) {
      const overlap = Math.min(draft.odoEnd, t.odoEnd) - Math.max(draft.odoStart, t.odoStart)
      if (overlap > 0) return true
    }
    return false
  })
}

/** Stand am Ende der letzten Fahrt (nach Datum) – erfasst oder fortgeschrieben; Vorschlag für die nächste Fahrt. */
export function latestOdometer(trips: Trip[]): (OdometerReading & { date: string }) | undefined {
  const readings = odometerReadings(trips)
  for (const t of byDate(trips).reverse()) {
    const r = readings.get(t.id)
    if (r) return { ...r, date: t.endDate ?? t.startDate }
  }
  return undefined
}
