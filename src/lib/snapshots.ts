import type { Category, Person, SettlementSnapshot } from './domain/types'
import { buildSettlement, type Settlement } from './domain/settlement'
import type { AppData } from './store/types'
import { formatDate, formatEuro, formatKm } from './format'
import { resolvePeriod } from './domain/period'
import { addDays } from './domain/dates'

export function snapshotPersons(snap: SettlementSnapshot): Person[] {
  return Object.entries(snap.personNames).map(([id, name]) => ({ id, name, active: true, createdAt: '' }))
}
export function snapshotCategories(snap: SettlementSnapshot): Category[] {
  return Object.entries(snap.categoryNames).map(([id, name]) => ({ id, name, builtin: false, color: '#94a3b8' }))
}

/**
 * Beginn des Zeitraums „seit letzter Abrechnung“: der Tag nach dem Ende der zuletzt endenden
 * abgeschlossenen Abrechnung (bei „Gesamt“ zählt der Tag des Abschlusses). Reicht sie über heute
 * hinaus oder gibt es keine, ist der Zeitraum nicht wählbar – `hint` sagt warum.
 */
export function sinceLastSettlement(snaps: SettlementSnapshot[], today: string): { from?: string; hint: string } {
  const ends = snaps.map((s) => resolvePeriod(s.period).to ?? s.createdAt.slice(0, 10))
  if (ends.length === 0) return { hint: 'Noch keine Abrechnung abgeschlossen.' }
  const end = ends.reduce((a, b) => (a > b ? a : b))
  if (end >= today) return { hint: `Die letzte Abrechnung reicht bis ${formatDate(end)}.` }
  return { from: addDays(end, 1), hint: '' }
}

interface Deviation {
  label: string
  before: string
  now: string
}

/** Vergleicht eine abgeschlossene Abrechnung mit einer Neuberechnung aus dem aktuellen Datenstand. */
export function compareWithCurrent(snap: SettlementSnapshot, data: AppData, today: string): Deviation[] {
  const old = snap.result as Settlement
  const cur = buildSettlement(data, { period: snap.period, today })
  const out: Deviation[] = []
  if (old.totalCostCents !== cur.totalCostCents) out.push({ label: 'Gesamtkosten', before: formatEuro(old.totalCostCents), now: formatEuro(cur.totalCostCents) })
  if (Math.abs(old.totalKm - cur.totalKm) > 1e-6) out.push({ label: 'Gesamtkilometer', before: formatKm(old.totalKm), now: formatKm(cur.totalKm) })
  const ids = new Set([...old.persons.map((p) => p.personId), ...cur.persons.map((p) => p.personId)])
  for (const id of ids) {
    const a = old.persons.find((p) => p.personId === id)?.totalCents ?? 0
    const b = cur.persons.find((p) => p.personId === id)?.totalCents ?? 0
    if (a !== b) out.push({ label: `Anteil ${snap.personNames[id] ?? data.persons.find((p) => p.id === id)?.name ?? 'Unbekannt'}`, before: formatEuro(a), now: formatEuro(b) })
  }
  return out
}

