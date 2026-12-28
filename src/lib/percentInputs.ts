import type { PercentShares } from './domain/types'
import { parseNumberInput } from './domain/money'
import { numberToInput } from './format'

/** Eingaben je Person-ID, so wie sie im Feld stehen (z. B. „33,33“). */
export type PercentInputs = Record<string, string>

export function percentsToInputs(percents: PercentShares = {}): PercentInputs {
  return Object.fromEntries(Object.entries(percents).map(([id, p]) => [id, numberToInput(p)]))
}

/** Eingaben → Prozentwerte der gewählten Personen; Ungültiges wird NaN und fällt bei der Prüfung auf. */
export function parsePercents(personIds: string[], inputs: PercentInputs): PercentShares {
  return Object.fromEntries(personIds.map((id) => [id, parseNumberInput(inputs[id] ?? '') ?? NaN]))
}
