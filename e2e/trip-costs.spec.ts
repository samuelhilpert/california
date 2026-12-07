import { expect, test, type Locator } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_CATEGORIES } from '../src/lib/store/defaults'
import { BACKUP_APP_ID, BACKUP_SCHEMA_VERSION, type BackupFile } from '../src/lib/io/backup'
import { expectAccessible, expectNoHorizontalOverflow, register, resetEmulators, setupBook } from './helpers'

/**
 * Aufteilen, Übernehmen, Rundreise und berechnete Kilometerstände – mit runden Zahlen:
 * Leasing 1.000 € (bezahlt von Konrad) auf 1.000 km → 1,00 €/km.
 *   01.02. Samuel   400 km, Stand 0 – 400          → Konrad übernimmt 150 km davon
 *   05.02. Dennis   100 km, nur km                 → berechnet ≈ 400 – 500 (füllt die Lücke bis 500)
 *   01.03. Konrad   200 km, Stand 500 – 700
 *   10.03. Dennis + Samuel 300 km, nur km, Rundreise, aufgeteilt auf alle drei → ≈ 700 – 1.000
 * Anteile: Konrad 200 + 150 + 100 = 450 · Dennis 100 + 100 = 200 · Samuel 250 + 100 = 350
 */
const FILE = resolve(import.meta.dirname, '.tmp', 'Kostenverteilung.json')

function writeFixture() {
  const at = '2026-01-01T12:00:00.000Z'
  const trip = (id: string, date: string, km: number, p: string, odo?: [number, number]) =>
    ({ id, startDate: date, endDate: date, km, personIds: [p], createdAt: at, updatedAt: at, ...(odo ? { odoStart: odo[0], odoEnd: odo[1] } : {}) })
  const backup: BackupFile = {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: at,
    data: {
      persons: ['Konrad', 'Dennis', 'Samuel'].map((name) => ({ id: `p-${name.toLowerCase()}`, name, active: true, createdAt: at })),
      trips: [
        trip('t1', '2026-02-01', 400, 'p-samuel', [0, 400]),
        trip('t2', '2026-02-05', 100, 'p-dennis'),
        trip('t3', '2026-03-01', 200, 'p-konrad', [500, 700]),
      ],
      expenses: [{ id: 'e1', title: 'Leasingrate', categoryId: 'leasing', amountCents: 100000, date: '2026-01-06', allocation: 'perKm', paidBy: 'p-konrad', createdAt: at, updatedAt: at }],
      categories: DEFAULT_CATEGORIES,
      payments: [],
      settlements: [],
      settings: [],
      fuel: [],
      plans: [],
    },
  }
  mkdirSync(resolve(import.meta.dirname, '.tmp'), { recursive: true })
  writeFileSync(FILE, JSON.stringify(backup, null, 2))
}

const chip = (scope: Locator, name: string) => scope.getByRole('button', { name: new RegExp(`^${name} ?(\\(du\\))?$`) })

async function selectOnly(group: Locator, names: string[]) {
  for (const on of await group.locator('button[aria-pressed="true"]').all()) await on.click()
  for (const n of names) await chip(group, n).click()
}

test('Kosten aufteilen und übernehmen, Rundreise, berechnete Kilometerstände, Meine Fahrten', async ({ page }, info) => {
  writeFixture()
  await resetEmulators()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await register(page, `kosten-${info.project.name}@example.com`, 'Konrad')
  await setupBook(page)
  await page.goto('/#/daten')
  await page.locator('input[type=file][accept^=".json"]').setInputFiles(FILE)
  await page.getByRole('button', { name: /Zusammenführen/ }).click()
  await expect(page.getByText(/Zusammengeführt:/)).toBeVisible()

  // --- Fahrtenbuch: Nur-km-Fahrt füllt die Lücke 400 → 500, ihr Stand wird berechnet
  await page.goto('/#/fahrten')
  const table = page.locator('table').first()
  const tripRow = (date: string) => table.locator('tbody tr').filter({ hasText: date })
  await expect(tripRow('05.02.2026')).toContainText(/≈ 400 – 500/)
  await expect(tripRow('01.02.2026')).toContainText(/0 – 400/)
  await expect(page.getByText('Kilometerstände prüfen')).toHaveCount(0)

  // --- Neue Fahrt: Stand von der letzten Fahrt, Rundreise, Kosten aufgeteilt auf alle
  await page.getByRole('button', { name: 'Neue Fahrt' }).first().click()
  let dlg = page.getByRole('dialog', { name: 'Neue Fahrt' })
  await expect(dlg.getByLabel('Kilometerstand Beginn')).toHaveValue('700')
  await expect(dlg).toContainText('Von der letzten Fahrt übernommen')
  await dlg.getByLabel('Startdatum', { exact: true }).fill('2026-03-10')
  await dlg.getByRole('button', { name: /Nur gefahrene Kilometer/ }).click()
  await dlg.getByLabel('Gefahrene Kilometer').fill('300')
  await selectOnly(dlg.getByRole('group', { name: 'Beteiligte Personen' }), ['Dennis', 'Samuel'])
  await dlg.getByRole('button', { name: /Weitere Angaben/ }).click()
  await dlg.getByLabel('Startort').fill('Tauberbischofsheim')
  await dlg.getByLabel('Zielort').fill('Tauberbischofsheim')
  // Start = Ziel → Rundreise: Feld für die Orte unterwegs, mit Nachfrage
  await expect(dlg).toContainText('Start und Ziel sind gleich – eine Rundreise.')
  await dlg.getByLabel('Unterwegs in').fill('Garmisch-Partenkirchen, Innsbruck')
  await dlg.getByRole('checkbox', { name: /Kosten anders verteilen/ }).check()
  await expect(dlg.getByRole('radio', { name: /Aufteilen auf/ })).toHaveAttribute('aria-checked', 'true')
  // Vorbelegt: die Fahrenden und alle Mitglieder
  const split = dlg.getByRole('group', { name: 'Personen, die sich die Kosten teilen' })
  for (const n of ['Konrad', 'Dennis', 'Samuel']) await expect(chip(split, n)).toHaveAttribute('aria-pressed', 'true')
  await expectAccessible(page, 'Fahrt aufteilen')
  await dlg.getByRole('button', { name: 'Fahrt speichern' }).click()
  await expect(dlg).toHaveCount(0)

  // Rundreise zeigt die Orte (gekürzt) statt „Tauberbischofsheim → Tauberbischofsheim“
  const round = tripRow('10.03.2026')
  await expect(round).toContainText('Garmisch · Innsbruck')
  await expect(round).toContainText('Rundreise ab Tauberbischofsheim')
  await expect(round).not.toContainText('Tauberbischofsheim → Tauberbischofsheim')
  await expect(round).toContainText(/≈ 700 – 1\.000/)
  await expect(round).toContainText('Kosten aufgeteilt')
  await expect(page.getByText('Kilometerstände prüfen')).toHaveCount(0)

  // Nächste Fahrt: Vorschlag ist der berechnete Stand, nicht der letzte abgelesene (700)
  await page.getByRole('button', { name: 'Neue Fahrt' }).first().click()
  dlg = page.getByRole('dialog', { name: 'Neue Fahrt' })
  await expect(dlg.getByLabel('Kilometerstand Beginn')).toHaveValue(/^1\.?000$/)
  await expect(dlg).toContainText('Aus der letzten Fahrt berechnet')
  await dlg.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(dlg).toHaveCount(0)

  // --- Konrad übernimmt 150 km von Samuels Fahrt
  await tripRow('01.02.2026').getByRole('button', { name: 'Fahrt bearbeiten' }).click()
  dlg = page.getByRole('dialog', { name: 'Fahrt bearbeiten' })
  await dlg.getByRole('checkbox', { name: /Kosten anders verteilen/ }).check()
  await dlg.getByRole('radio', { name: /Anteile übernehmen/ }).click()
  // Mehr als der Anteil geht nicht
  await dlg.getByLabel('Wer zahlt').selectOption({ label: 'Konrad' })
  await dlg.getByLabel('Kilometer (leer = ganzer Anteil)').fill('500')
  await dlg.getByRole('button', { name: 'Änderungen speichern' }).click()
  await expect(dlg.getByText(/Zusammen mehr als der Anteil \(400 km\) kann nicht übernommen werden/)).toBeVisible()
  await dlg.getByLabel('Kilometer (leer = ganzer Anteil)').fill('150')
  await expectAccessible(page, 'Anteil übernehmen')
  await dlg.getByRole('button', { name: 'Änderungen speichern' }).click()
  await expect(dlg).toHaveCount(0)
  await expect(tripRow('01.02.2026')).toContainText('Kosten übernommen')

  // --- Übersicht: berechneter Kilometerstand, keine Lücke
  await page.goto('/#/')
  await expect(page.getByText(/≈ 1\.000 km/)).toBeVisible()
  await expect(page.getByText(/berechnet, Stand 10\.03\.2026/)).toBeVisible()
  await expect(page.getByText('nicht im Fahrtenbuch erfasst')).toHaveCount(0)

  // --- Abrechnung: 1,00 €/km; Konrad 1.000 − 450 = +550, Dennis −200, Samuel −350
  await page.goto('/#/abrechnung')
  await expect(page.getByText(/1,000\s€\/km/).first()).toBeVisible()
  const region = page.getByRole('region', { name: 'Salden je Person' })
  const balance = region.locator('table').first()
  const row = (n: string) => balance.locator(':scope > tbody > tr').filter({ has: page.getByRole('button', { name: new RegExp(`^${n}: Rechenweg`) }) })
  await expect(row('Konrad')).toContainText('550,00')
  await expect(row('Konrad')).toContainText('bekommt')
  await expect(row('Dennis')).toContainText('200,00')
  await expect(row('Samuel')).toContainText('350,00')
  await expect(page.getByText('Garmisch · Innsbruck').first()).toBeVisible()

  // Rechenweg Samuel: 400 km + halbe Rundreise nach km, 150 km übernommen, Aufteilung statt 150 € nur 100 €
  const way = region.locator('table table')
  await row('Samuel').click()
  await expect(way).toContainText(/550 km × 1,000\s€\/km/)
  await expect(way).toContainText('Übernommen von Konrad')
  await expect(way).toContainText('+150,00')
  await expect(way).toContainText(/Fahrt aufgeteilt auf/)
  await expect(way).toContainText(/300,00\s€ ÷ 3 = 100,00\s€ statt 150,00\s€ nach km/)
  await expect(way.locator('tfoot')).toContainText('−350,00')
  await row('Samuel').click()
  // Rechenweg Konrad: trägt 150 km für Samuel und ein Drittel der Rundreise, obwohl nicht mitgefahren
  await row('Konrad').click()
  await expect(way).toContainText('Übernommen für Samuel')
  await expect(way).toContainText('−150,00')
  await expect(way).toContainText(/nicht mitgefahren/)
  await expect(way.locator('tfoot')).toContainText('+550,00')
  await expectNoHorizontalOverflow(page)
  await expectAccessible(page, 'Abrechnung mit Aufteilung und Übernahme')

  // --- Meine Fahrten (Pro): volle Strecke, Kostenanteil inkl. Mitgetragenem
  await page.goto('/#/einstellungen')
  await page.getByRole('switch', { name: 'Pro-Modus' }).click()
  await page.goto('/#/pro/meine')
  // Maus auf einer Monatssäule, dann auf „alle Jahre“ wechseln: Der Tooltip darf nicht ins Leere zeigen (früher Absturz)
  await page.getByRole('img', { name: /^Mär: / }).first().hover()
  await page.getByRole('combobox', { name: 'Jahr' }).selectOption('all')
  // Kennzahl-Kacheln in fester Reihenfolge: Fahrten, Kilometer, Nächte im Bus, Kostenanteil
  const tiles = page.locator('.tabular.text-2xl')
  const value = (label: 'Kilometer' | 'Kostenanteil') => tiles.nth(label === 'Kilometer' ? 1 : 3)
  await expect(tiles).toHaveCount(4)
  await expect(value('Kilometer')).toHaveText('200 km') // Konrad selbst gefahren
  await expect(value('Kostenanteil')).toHaveText(/^450,00\s€$/)
  await page.getByRole('combobox', { name: 'Wessen Fahrten?' }).selectOption({ label: 'Dennis' })
  await expect(value('Kilometer')).toHaveText('400 km') // 100 km allein + volle 300 km der Rundreise
  await expect(value('Kostenanteil')).toHaveText(/^200,00\s€$/)
  await expectAccessible(page, 'Meine Fahrten')
  expect(errors).toEqual([])
})
