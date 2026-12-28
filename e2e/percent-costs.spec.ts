import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expectAccessible, expectNoHorizontalOverflow, login } from './helpers'

/** Nutzt dieselben Beispieldaten wie die lokale Testumgebung – prüft damit auch `npm run seed`. */
const seed = () => execFileSync('node', [resolve(import.meta.dirname, '../scripts/seed-emulator.mjs')])

const percent = (scope: ReturnType<Page['locator']>, name: string) => scope.getByLabel(`Prozent ${name}`)

test('Kosten nach Prozent: Vorbelegung, Ändern, Abrechnung, Standardverteilung @mobile', async ({ page }) => {
  seed()
  await login(page, 'samuel@california.test')
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible()
  await page.goto('/#/kosten')
  await expect(page.locator('li').filter({ hasText: 'Kfz-Steuer' }).last()).toContainText(/Dennis 40\s%, Konrad 40\s%, Samuel 20\s%/)

  // Neue Ausgabe: Leasing läuft über km, Steuer ist mit 40/40/20 vorbelegt
  await page.getByRole('button', { name: 'Neue Ausgabe' }).click()
  const dlg = page.getByRole('dialog', { name: 'Neue Ausgabe' })
  await dlg.getByLabel('Kategorie', { exact: true }).selectOption({ label: 'Leasingrate' })
  await dlg.getByLabel('Kategorie', { exact: true }).selectOption({ label: 'Steuer' })
  await expect(dlg.getByRole('button', { name: /Direkt auf Personen/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(dlg.getByRole('radio', { name: 'Nach Prozent' })).toHaveAttribute('aria-checked', 'true')
  await expect(percent(dlg, 'Dennis')).toHaveValue('40')
  await expect(percent(dlg, 'Konrad')).toHaveValue('40')
  await expect(percent(dlg, 'Samuel')).toHaveValue('20')

  // Andere Kategorie ohne Standard → zurück zum Kilometerpreis
  await dlg.getByLabel('Kategorie', { exact: true }).selectOption({ label: 'Leasingrate' })
  await expect(dlg.getByRole('button', { name: /Über den Kilometerpreis/ })).toHaveAttribute('aria-pressed', 'true')
  await dlg.getByLabel('Kategorie', { exact: true }).selectOption({ label: 'Steuer' })

  await dlg.getByLabel('Bezeichnung').fill('Steuer Nachzahlung')
  await dlg.getByLabel('Betrag', { exact: true }).fill('200')
  await expect(dlg).toContainText(/80,00\s€/)
  await expect(dlg).toContainText(/40,00\s€/)
  await expectNoHorizontalOverflow(page)
  await expectAccessible(page, 'Ausgabe nach Prozent')

  // Summe muss 100 % ergeben; die eigene Aufteilung bleibt beim Kategoriewechsel erhalten
  await percent(dlg, 'Samuel').fill('10')
  await dlg.getByRole('button', { name: 'Ausgabe speichern' }).click()
  await expect(dlg.getByRole('alert')).toContainText(/100 % sein – aktuell 90\s%/)
  await percent(dlg, 'Dennis').fill('50')
  await dlg.getByLabel('Kategorie', { exact: true }).selectOption({ label: 'Versicherung' })
  await expect(percent(dlg, 'Dennis')).toHaveValue('50')
  await dlg.getByRole('button', { name: 'Ausgabe speichern' }).click()
  await expect(dlg).toHaveCount(0)
  const row = page.locator('li').filter({ hasText: 'Steuer Nachzahlung' }).last()
  await expect(row).toContainText(/Dennis 50\s%, Konrad 40\s%, Samuel 10\s%/)

  // Bearbeiten: gespeicherter Schlüssel, nicht der Standard; dann gleichmäßig
  await row.getByRole('button', { name: 'Ausgabe bearbeiten' }).click()
  const edit = page.getByRole('dialog', { name: 'Ausgabe bearbeiten' })
  await expect(percent(edit, 'Dennis')).toHaveValue('50')
  await edit.getByRole('radio', { name: 'Gleichmäßig' }).click()
  await edit.getByRole('button', { name: 'Änderungen speichern' }).click()
  await expect(edit).toHaveCount(0)
  await expect(row).toContainText('direkt: Dennis, Konrad, Samuel')
  await row.getByRole('button', { name: 'Ausgabe löschen' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click()
  await expect(row).toHaveCount(0)

  // Abrechnung: 1.000 € zu 40/40/20, 45 € zu gleichen Teilen, 400 € über 1.000 km
  await page.goto('/#/abrechnung')
  await page.getByRole('tab', { name: 'Gesamt' }).first().click()
  const total = (name: string) => page.locator('tr').filter({ has: page.getByRole('button', { name: `${name}: Fahrten anzeigen` }) })
  await expect(total('Konrad')).toContainText('615,00')
  await expect(total('Dennis')).toContainText('535,00')
  await expect(total('Samuel')).toContainText('295,00')
  await total('Samuel').click()
  await expect(page.getByText(/Direktkosten: Versicherung \(20\s% von 600,00\s€\)/)).toBeVisible()
  await expect(page.getByText('Direktkosten: Zugfahrt (geteilt durch 3)')).toBeVisible()
  await page.getByRole('button', { name: /^Samuel: Rechenweg/ }).click()
  await expect(page.getByRole('region', { name: 'Salden je Person' })).toContainText(/20\s% von 600,00\s€/)
  await expectNoHorizontalOverflow(page)

  // Standardverteilung einer Kategorie festlegen → gilt für die nächste neue Ausgabe
  await page.goto('/#/kosten')
  await page.getByRole('button', { name: 'Kategorien' }).click()
  const cats = page.getByRole('dialog', { name: 'Kategorien' })
  await cats.getByRole('button', { name: 'Wartung & Reparaturen: Standardverteilung' }).click()
  const form = cats.getByRole('form', { name: 'Standardverteilung Wartung & Reparaturen' })
  await form.getByRole('button', { name: /Dennis/ }).click()
  await form.getByRole('button', { name: /Samuel/ }).click()
  await percent(form, 'Dennis').fill('70')
  await form.getByRole('button', { name: 'Speichern' }).click()
  await expect(form.getByRole('alert')).toBeVisible()
  await percent(form, 'Samuel').fill('30')
  await expectNoHorizontalOverflow(page)
  await expectAccessible(page, 'Standardverteilung')
  await form.getByRole('button', { name: 'Speichern' }).click()
  await expect(form).toHaveCount(0)
  await expect(cats).toContainText(/Dennis 70\s%, Samuel 30\s%/)
  await cats.getByRole('button', { name: 'Schließen' }).click()
  await page.getByRole('button', { name: 'Neue Ausgabe' }).click()
  await dlg.getByLabel('Kategorie', { exact: true }).selectOption({ label: 'Wartung & Reparaturen' })
  await expect(percent(dlg, 'Dennis')).toHaveValue('70')
  await expect(percent(dlg, 'Samuel')).toHaveValue('30')
  await expect(percent(dlg, 'Konrad')).toHaveCount(0)
})
