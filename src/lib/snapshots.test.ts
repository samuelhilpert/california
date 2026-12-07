import { describe, expect, it } from 'vitest'
import { sinceLastSettlement } from './snapshots'
import type { SettlementSnapshot } from './domain/types'
import type { PeriodSpec } from './domain/period'

const snap = (period: PeriodSpec, createdAt = '2027-04-05T10:00:00.000Z'): SettlementSnapshot =>
  ({ id: createdAt, title: 'x', period, personNames: {}, categoryNames: {}, result: {}, createdAt, updatedAt: createdAt })

describe('Zeitraum „seit letzter Abrechnung“', () => {
  it('ohne abgeschlossene Abrechnung nicht wählbar', () => {
    expect(sinceLastSettlement([], '2027-06-01')).toEqual({ hint: 'Noch keine Abrechnung abgeschlossen.' })
  })
  it('beginnt am Tag nach dem Ende der zuletzt endenden Abrechnung', () => {
    const r = sinceLastSettlement([snap({ kind: 'until', to: '2027-03-31' }), snap({ kind: 'year', year: 2026 })], '2027-06-01')
    expect(r.from).toBe('2027-04-01')
  })
  it('„Gesamt“ hat kein Ende – dann zählt der Tag des Abschlusses', () => {
    expect(sinceLastSettlement([snap({ kind: 'all' }, '2027-04-05T10:00:00.000Z')], '2027-06-01').from).toBe('2027-04-06')
  })
  it('reicht die letzte Abrechnung bis heute oder weiter, ist der Zeitraum nicht wählbar', () => {
    expect(sinceLastSettlement([snap({ kind: 'year', year: 2027 })], '2027-06-01')).toEqual({ hint: 'Die letzte Abrechnung reicht bis 31.12.2027.' })
    expect(sinceLastSettlement([snap({ kind: 'until', to: '2027-06-01' })], '2027-06-01').from).toBeUndefined()
  })
})
