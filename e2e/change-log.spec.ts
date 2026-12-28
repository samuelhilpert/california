import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { login, restoreFixture } from './helpers'

const script = (name: string) => execFileSync('node', [resolve(import.meta.dirname, '../scripts', name)], { cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8' }).replace(/\u00a0/g, ' ')

/** Lesbare Ausgabe, ein Block je Eintrag; älteste zuerst. */
const blocks = () => script('show-log.mjs').trim().split('\n\n')
const last = async (text: string | RegExp) => {
  await expect.poll(() => blocks().at(-1), { timeout: 20_000, intervals: [500] }).toMatch(text)
  return blocks().at(-1)!
}

async function addTrip(page: Page, date: string, km: string, to: string) {
  await page.goto('/#/fahrten')
  await page.getByRole('button', { name: 'Neue Fahrt' }).first().click()
  const dlg = page.getByRole('dialog', { name: 'Neue Fahrt' })
  await dlg.getByLabel('Startdatum', { exact: true }).fill(date)
  await dlg.getByRole('button', { name: /Nur gefahrene Kilometer/ }).click()
  await dlg.getByLabel('Gefahrene Kilometer').fill(km)
  await dlg.getByRole('button', { name: /Weitere Angaben/ }).click()
  await dlg.getByLabel(/Zielort/).fill(to)
  await dlg.getByRole('button', { name: 'Fahrt speichern' }).click()
  await expect(dlg).toHaveCount(0)
}

test('Änderungslog: wer hat wann was geändert, mit Auswirkung – unsichtbar, auch offline @mobile', async ({ page, context, browser }) => {
  const errors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' && /permission/i.test(m.text())) errors.push(m.text()) })
  const year = new Date().getFullYear()
  script('seed-emulator.mjs')
  await login(page, 'samuel@california.test')
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible()

  // --- Anlegen, ändern, löschen, rückgängig
  await addTrip(page, `${year}-01-06`, '1000', 'Logstadt')
  let b = await last(/Fahrt angelegt/)
  expect(b).toContain('samuel@california.test')
  expect(b).toContain('km: 1000')
  expect(b).toContain('personIds: ["Samuel"]')
  // Leasing 400 € auf 1.000 km (Samuel 200 km = 80 €) → auf 2.000 km (Samuel 1.200 km = 240 €)
  // In den ersten Januartagen liegen die Beispieldaten noch in der Zukunft und zählen nicht
  if (new Date() > new Date(year, 0, 8)) expect(b).toContain('Samuel: -150,00 € → -310,00 €')

  await page.getByRole('button', { name: 'Fahrt bearbeiten' }).first().click()
  const dlg = page.getByRole('dialog', { name: 'Fahrt bearbeiten' })
  await dlg.getByLabel('Gefahrene Kilometer').fill('500')
  await dlg.getByRole('button', { name: 'Änderungen speichern' }).click()
  await expect(dlg).toHaveCount(0)
  b = await last(/Fahrt geändert/)
  expect(b).toContain('km: 1000 → 500')
  expect(b).not.toContain('Logstadt') // nur, was sich geändert hat

  await page.getByRole('button', { name: 'Fahrt bearbeiten' }).first().click()
  await dlg.getByRole('button', { name: 'Löschen' }).click()
  await page.getByRole('dialog', { name: 'Fahrt löschen?' }).getByRole('button', { name: 'Löschen' }).click()
  b = await last(/Fahrt gelöscht/)
  expect(b).toContain('to: "Logstadt"')
  await page.getByRole('button', { name: 'Rückgängig' }).click()
  await last(/Fahrt angelegt[\s\S]*km: 500/)

  // --- Offline: erst gemeinsam mit der Änderung auf dem Server, mit Zeitpunkt vom Gerät
  const before = blocks().length
  await context.setOffline(true)
  await addTrip(page, `${year}-01-07`, '50', 'Offline-Fahrt')
  expect(blocks()).toHaveLength(before)
  await context.setOffline(false)
  await last(/Offline-Fahrt/)

  // --- Zweites Konto steht unter eigenem Namen
  const other = await browser.newContext()
  const dennis = await other.newPage()
  await login(dennis, 'dennis@california.test')
  await expect(dennis.getByRole('heading', { name: 'Übersicht' })).toBeVisible()
  await addTrip(dennis, `${year}-01-08`, '20', 'Dennis-Fahrt')
  expect(await last(/Dennis-Fahrt/)).toContain('dennis@california.test')
  await other.close()

  // --- Mitgliederliste
  await page.goto('/#/einstellungen')
  await page.getByLabel('E-Mail-Adresse des neuen Mitglieds').fill('neu@california.test')
  await page.getByRole('button', { name: 'Freischalten' }).click()
  expect(await last(/Mitgliederliste/)).toMatch(/→ .*neu@california\.test/)
  await expect(page.getByText('neu@california.test', { exact: true })).toBeVisible()

  // --- Backup einspielen funktioniert weiter und wird protokolliert
  await restoreFixture(page)
  await last(/Clara/)

  expect(blocks().filter((x) => /Fahrt (angelegt|geändert|gelöscht)/.test(x)).length).toBe(6)
  expect(errors).toEqual([])
  await expect(page.getByText(/konnte nicht gespeichert werden/)).toHaveCount(0)
})
