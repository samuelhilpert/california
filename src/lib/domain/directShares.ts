/**
 * Direkt zugeordnete Kosten: zu gleichen Teilen oder nach Prozent (z. B. 40/40/20) auf Personen verteilt.
 */
import { formatEuro, formatShare } from '../format'
import type { PercentShares } from './types'

/** Prozentangaben gelten auf 0,01 genau; die Summe muss 100 ergeben. */
const HUNDRED = 10_000
const toHundredths = (p: number) => Math.round(p * 100)

/** Summe der Prozente, frei von Gleitkommafehlern (33,33 + 33,33 + 33,34 = 100). */
export function percentSum(percents: number[]): number {
  return percents.reduce((a, p) => a + (Number.isFinite(p) ? toHundredths(p) : 0), 0) / 100
}

/** Fehlermeldung zu einer prozentualen Verteilung oder undefined, wenn sie gültig ist. */
export function percentError(personIds: string[], percents: PercentShares): string | undefined {
  if (personIds.length === 0) return 'Bitte mindestens eine Person wählen, auf die diese Kosten verteilt werden.'
  const list = personIds.map((id) => percents[id])
  if (list.some((p) => p == null || !Number.isFinite(p) || toHundredths(p) <= 0)) return 'Bitte bei jeder gewählten Person einen Prozentwert über 0 eingeben.'
  if (list.some((p) => Math.abs(p * 100 - toHundredths(p)) > 1e-6)) return 'Bitte höchstens zwei Nachkommastellen angeben, z. B. 33,33.'
  const sum = percentSum(list)
  if (toHundredths(sum) !== HUNDRED) return `Zusammen müssen es 100 % sein – aktuell ${formatShare(sum)}.`
  return undefined
}

/** Gewichte für die Verteilung einer Buchung; undefined = zu gleichen Teilen. */
export function percentWeights(personIds: string[], percents: PercentShares | undefined): number[] | undefined {
  if (!percents) return undefined
  const weights = personIds.map((id) => Math.max(0, percents[id] ?? 0))
  return weights.some((w) => toHundredths(w) > 0) ? weights : undefined
}

/** Auf wen verteilt wird, z. B. „Dennis 40 %, Samuel 60 %“ – ohne Prozente nur die Namen. */
export function describeDirect(personIds: string[], percents: PercentShares | undefined, nameOf: (id: string) => string): string {
  return personIds.map((id) => (percents ? `${nameOf(id)} ${formatShare(percents[id] ?? 0)}` : nameOf(id))).join(', ')
}

/** Wie sich der Anteil einer Person ergibt: „40 % von 600,00 €“ oder „geteilt durch 3“. */
export function directShareBasis(x: { percent?: number; sharedBy: number; costCents: number }): string {
  return x.percent != null ? `${formatShare(x.percent)} von ${formatEuro(x.costCents)}` : `geteilt durch ${x.sharedBy}`
}
