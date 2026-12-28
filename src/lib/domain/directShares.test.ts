import * as XLSX from 'xlsx'
import { beforeEach, describe, expect, it } from 'vitest'
import { MemoryStore } from '../store/memoryStore'
import { addPerson, deletePerson, renameCategory, saveExpense, saveTrip, setCategoryPercents, ValidationError } from '../store/repo'
import { createBackup, parseBackup, restoreBackup } from '../io/backup'
import { buildDataWorkbook, buildSettlementWorkbook } from '../io/excelExport'
import { parsePercents, percentsToInputs } from '../percentInputs'
import { balanceBreakdown } from './breakdown'
import { describeDirect, directShareBasis, percentError, percentSum, percentWeights } from './directShares'
import { buildSettlement } from './settlement'
import type { PercentShares } from './types'

/** Leerzeichen vereinheitlichen (Intl setzt geschützte). */
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ')

let db: MemoryStore
let D: string, K: string, S: string
let key: PercentShares
beforeEach(async () => {
  db = new MemoryStore()
  D = (await addPerson('Dennis', db)).id
  K = (await addPerson('Konrad', db)).id
  S = (await addPerson('Samuel', db)).id
  key = { [D]: 40, [K]: 40, [S]: 20 }
})

const settle = (period: Parameters<typeof buildSettlement>[1]['period'] = { kind: 'all' }) => buildSettlement(db.getData(), { period, today: '2028-12-31' })
const direct = (s = settle()) => [D, K, S].map((id) => s.persons.find((p) => p.personId === id)?.directCents ?? 0)
const tax = (more: Partial<Parameters<typeof saveExpense>[0]> = {}) => ({
  title: 'Steuer', categoryId: 'tax', amountCents: 60000, date: '2027-01-10', allocation: 'direct' as const, directPersonIds: [D, K, S], directPercents: key, ...more,
})

describe('Prüfung der Prozente', () => {
  const ids = ['a', 'b', 'c']
  it.each([
    [{ a: 40, b: 40, c: 20 }],
    [{ a: 33.33, b: 33.33, c: 33.34 }],
    [{ a: 0.1, b: 0.2, c: 99.7 }],
  ])('gültig: %o', (p) => expect(percentError(ids, p)).toBeUndefined())
  it.each([
    [{ a: 40, b: 40, c: 10 }, /aktuell 90/],
    [{ a: 40, b: 40, c: 30 }, /aktuell 110/],
    [{ a: 33.33, b: 33.33, c: 33.33 }, /aktuell 99,99/],
    [{ a: 50, b: 50, c: 0 }, /über 0/],
    [{ a: 60, b: 60, c: -20 }, /über 0/],
    [{ a: 50, b: 50 } as PercentShares, /über 0/],
    [{ a: 50, b: 50, c: NaN }, /über 0/],
    [{ a: 33.333, b: 33.333, c: 33.334 }, /Nachkommastellen/],
  ])('ungültig: %o', (p, message) => expect(percentError(ids, p)).toMatch(message))
  it('ohne Personen', () => expect(percentError([], {})).toMatch(/mindestens eine Person/))
  it('eine Person mit 100 %', () => expect(percentError(['a'], { a: 100 })).toBeUndefined())
  it('Summe ohne Gleitkommafehler', () => {
    expect(percentSum([33.33, 33.33, 33.34])).toBe(100)
    expect(percentSum([40, NaN])).toBe(40)
  })
  it('ohne brauchbare Prozente gibt es keine Gewichte (dann gleiche Teile)', () => {
    expect(percentWeights(['a', 'b'], undefined)).toBeUndefined()
    expect(percentWeights(['a', 'b'], { x: 100 })).toBeUndefined()
    expect(percentWeights(['a', 'b'], { a: 70, b: 30 })).toEqual([70, 30])
  })
})

describe('Eingaben und Texte', () => {
  it('Eingabefelder ↔ Prozentwerte', () => {
    expect(parsePercents(['a', 'b', 'c'], { a: '33,33', b: 'abc', weg: '10' })).toEqual({ a: 33.33, b: NaN, c: NaN })
    expect(percentsToInputs({ a: 33.33, b: 40 })).toEqual({ a: '33,33', b: '40' })
    expect(percentsToInputs()).toEqual({})
  })
  it('Beschreibung mit und ohne Prozente', () => {
    expect(plain(describeDirect(['a', 'b'], { a: 66.67, b: 33.33 }, (x) => x.toUpperCase()))).toBe('A 66,67 %, B 33,33 %')
    expect(describeDirect(['a', 'b'], undefined, (x) => x.toUpperCase())).toBe('A, B')
    expect(plain(directShareBasis({ percent: 40, sharedBy: 3, costCents: 60000 }))).toBe('40 % von 600,00 €')
    expect(directShareBasis({ sharedBy: 3, costCents: 60000 })).toBe('geteilt durch 3')
  })
})

describe('Verteilung', () => {
  it('600 € bei 40/40/20 → 240/240/120', async () => {
    await saveExpense(tax(), undefined, db)
    expect(direct()).toEqual([24000, 24000, 12000])
  })
  it('unabhängig von den Kilometern und ohne Einfluss auf den Kilometerpreis', async () => {
    await saveExpense(tax(), undefined, db)
    await saveExpense({ title: 'Leasing', categoryId: 'leasing', amountCents: 10000, date: '2027-01-10', allocation: 'perKm' }, undefined, db)
    await saveTrip({ startDate: '2027-01-11', endDate: '2027-01-11', km: 1000, personIds: [S] }, undefined, db)
    const s = settle()
    expect(direct(s)).toEqual([24000, 24000, 12000])
    expect(s.pricePerKm).toBeCloseTo(0.1)
    expect(s.persons.find((p) => p.personId === S)?.totalCents).toBe(22000)
  })
  it('ohne Prozente weiterhin zu gleichen Teilen', async () => {
    await saveExpense(tax({ amountCents: 4500, directPercents: undefined }), undefined, db)
    expect(direct()).toEqual([1500, 1500, 1500])
  })
  it('Reihenfolge der Personen spielt keine Rolle', async () => {
    await saveExpense(tax({ directPersonIds: [S, D, K] }), undefined, db)
    expect(direct()).toEqual([24000, 24000, 12000])
  })
  it('Erstattung (negativer Betrag)', async () => {
    await saveExpense(tax({ amountCents: -10001 }), undefined, db)
    expect(direct().reduce((a, b) => a + b)).toBe(-10001)
    expect(direct()[2]).toBe(-2000)
  })
  it('auf 12 Monate verteilt: Schlüssel stimmt am Jahresende auf den Cent, jeder Monat geht auf', async () => {
    await saveExpense(tax({ amountCents: 100000, spreadMonths: 12 }), undefined, db)
    const s = settle()
    expect(s.costs).toHaveLength(12)
    expect(direct(s)).toEqual([40000, 40000, 20000])
    for (const c of s.costs) expect(s.directShares.filter((x) => x.costId === c.id).reduce((a, x) => a + x.cents, 0)).toBe(c.amountCents)
  })
  it('monatlich wiederkehrend: 24 × 83,33 € → Summe nach Schlüssel', async () => {
    await saveExpense(tax({ amountCents: 8333, recurrence: { frequency: 'monthly', count: 24 } }), undefined, db)
    expect(direct()).toEqual([79997, 79997, 39998])
  })
  it('zwei Ausgaben beeinflussen sich beim Runden nicht', async () => {
    await saveExpense(tax({ amountCents: 1 }), undefined, db)
    await saveExpense(tax({ amountCents: 1 }), undefined, db)
    expect(direct().reduce((a, b) => a + b)).toBe(2)
    expect(direct()[2]).toBe(0)
  })
  it('Zufallsfälle: Summe exakt, jeder Anteil höchstens 1 Cent neben dem Schlüssel', async () => {
    let seed = 42
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
    for (let i = 0; i < 200; i++) {
      const store = new MemoryStore({ persons: db.getData().persons })
      const a = 1 + rnd(9000), b = 1 + rnd(9999 - a)
      const percents = { [D]: a / 100, [K]: b / 100, [S]: (10000 - a - b) / 100 }
      const amountCents = 1 + rnd(500000)
      await saveExpense(tax({ amountCents, directPercents: percents, spreadMonths: 1 + rnd(24) }), undefined, store)
      const s = buildSettlement(store.getData(), { period: { kind: 'all' }, today: '2030-12-31' })
      expect(s.distributedCents).toBe(amountCents)
      for (const p of s.persons) expect(Math.abs(p.directCents - (amountCents * percents[p.personId]) / 100)).toBeLessThan(1)
    }
  })
  it('Ausgleich und Rechenweg gehen auf', async () => {
    await saveExpense(tax({ paidBy: K }), undefined, db)
    const s = settle()
    expect(Object.fromEntries(s.balance.balances.map((b) => [b.personId, b.balanceCents]))).toEqual({ [D]: -24000, [K]: 36000, [S]: -12000 })
    const way = balanceBreakdown(s, S)
    expect(way.lines).toEqual([expect.objectContaining({ type: 'direct', percent: 20, costCents: 60000, cents: -12000 })])
    expect(way.totalCents).toBe(-12000)
  })
})

describe('Speichern', () => {
  it('ungültige Prozente werden abgelehnt', async () => {
    await expect(saveExpense(tax({ directPercents: { [D]: 40, [K]: 40, [S]: 10 } }), undefined, db)).rejects.toThrow(ValidationError)
    expect(db.getData().expenses).toEqual([])
  })
  it('Wechsel auf Kilometerpreis entfernt den Schlüssel', async () => {
    const e = await saveExpense(tax(), undefined, db)
    const changed = await saveExpense({ ...tax(), allocation: 'perKm' }, e.id, db)
    expect(changed).not.toHaveProperty('directPercents')
    expect(changed).not.toHaveProperty('directPersonIds')
  })
})

describe('Standardverteilung der Kategorie', () => {
  const cat = (id = 'tax') => db.getData().categories.find((c) => c.id === id)!
  it('festlegen, umbenennen (bleibt erhalten), entfernen', async () => {
    await setCategoryPercents('tax', key, db)
    await renameCategory('tax', 'Kfz-Steuer', db)
    expect(cat()).toMatchObject({ name: 'Kfz-Steuer', defaultPercents: key })
    await setCategoryPercents('tax', null, db)
    expect(cat()).not.toHaveProperty('defaultPercents')
  })
  it('ungültige Summe oder unbekannte Kategorie wird abgelehnt', async () => {
    await expect(setCategoryPercents('tax', { [D]: 50 }, db)).rejects.toThrow(/100 %/)
    await expect(setCategoryPercents('tax', {}, db)).rejects.toThrow(/mindestens eine Person/)
    await expect(setCategoryPercents('weg', key, db)).rejects.toThrow(/existiert nicht mehr/)
  })
  it('spätere Änderung lässt bestehende Ausgaben unverändert', async () => {
    await setCategoryPercents('tax', key, db)
    await saveExpense(tax(), undefined, db)
    await setCategoryPercents('tax', { [D]: 10, [K]: 10, [S]: 80 }, db)
    expect(direct()).toEqual([24000, 24000, 12000])
  })
  it('Personen im Schlüssel können nicht gelöscht werden', async () => {
    await setCategoryPercents('tax', key, db)
    await expect(deletePerson(S, db)).rejects.toThrow(/nur deaktiviert werden/)
  })
})

describe('Backup und Excel', () => {
  it('Sicherung und Wiederherstellung behalten beide Schlüssel', async () => {
    await setCategoryPercents('tax', key, db)
    await saveExpense(tax(), undefined, db)
    const other = new MemoryStore()
    await restoreBackup(parseBackup(JSON.stringify(createBackup(db))), other)
    expect(other.getData().expenses[0].directPercents).toEqual(key)
    expect(other.getData().categories.find((c) => c.id === 'tax')?.defaultPercents).toEqual(key)
  })
  it('unbekannte Personen im Schlüssel werden erkannt', async () => {
    await setCategoryPercents('tax', key, db)
    const b = createBackup(db)
    const broken = { ...b, data: { ...b.data, categories: b.data.categories.map((c) => (c.id === 'tax' ? { ...c, defaultPercents: { fremd: 100 } } : c)) } }
    expect(() => parseBackup(JSON.stringify(broken))).toThrow(/unbekannte Person/)
  })
  it('Zusammenführen überträgt die Prozente auf gleichnamige Personen', async () => {
    await setCategoryPercents('tax', key, db)
    await saveExpense(tax(), undefined, db)
    const other = new MemoryStore()
    const samuel = (await addPerson('Samuel', other)).id
    await restoreBackup(parseBackup(JSON.stringify(createBackup(db))), other, 'merge')
    const expected = { [D]: 40, [K]: 40, [samuel]: 20 }
    expect(other.getData().expenses[0].directPercents).toEqual(expected)
    expect(other.getData().categories.find((c) => c.id === 'tax')?.defaultPercents).toEqual(expected)
  })
  it('Excel nennt die Prozente', async () => {
    await saveExpense(tax(), undefined, db)
    const text = (wb: XLSX.WorkBook) => plain(XLSX.utils.sheet_to_csv(wb.Sheets.Kosten))
    expect(text(buildDataWorkbook(db.getData()))).toContain('Dennis 40 %, Konrad 40 %, Samuel 20 %')
    expect(text(buildSettlementWorkbook(settle(), db.getData(), 'Gesamt'))).toContain('direkt: Dennis 40 %, Konrad 40 %, Samuel 20 %')
  })
})
