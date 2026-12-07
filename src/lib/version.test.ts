import { describe, expect, it } from 'vitest'
import { versionText } from './version'
import { isChunkLoadError, reloadOnce } from './reload'
import { formatClock } from './format'

const b = { sha: 'abc1234', commitDate: '2026-12-07T22:51:00+01:00', dirty: false, builtAt: '', kind: 'release' as const }

describe('Versionsanzeige', () => {
  it('veröffentlicht, lokal gebaut, Entwicklung mit Änderungen', () => {
    expect(versionText(b)).toMatch(/^Version abc1234 vom 07\.12\.2026/)
    expect(versionText({ ...b, kind: 'local' })).toMatch(/^Lokaler Build · Stand abc1234/)
    expect(versionText({ ...b, kind: 'dev', dirty: true })).toMatch(/^Lokale Entwicklung · Stand abc1234 .* \+ nicht committete Änderungen$/)
    expect(versionText({ ...b, commitDate: '' })).toBe('Version abc1234')
  })
})

describe('Neuladen nach einem Update', () => {
  it('erkennt fehlende Seiten-Dateien in Chrome, Safari und Firefox', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/Trips-1.js'))).toBe(true)
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true)
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false)
  })
  it('lädt nur einmal neu, nicht in einer Schleife', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
    let reloads = 0
    expect(reloadOnce(storage, 1_000_000, () => reloads++)).toBe(true)
    expect(reloadOnce(storage, 1_005_000, () => reloads++)).toBe(false)
    expect(reloadOnce(storage, 1_100_000, () => reloads++)).toBe(true)
    expect(reloads).toBe(2)
  })
})

describe('Stand-Uhrzeit im Badge', () => {
  it('heute nur die Uhrzeit, sonst mit Datum', () => {
    const now = new Date(2026, 11, 7, 18, 0)
    expect(formatClock(new Date(2026, 11, 7, 14, 32).toISOString(), now)).toBe('14:32')
    expect(formatClock(new Date(2026, 11, 6, 9, 5).toISOString(), now)).toBe('06.12., 09:05')
  })
})
