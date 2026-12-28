import { describe, expect, it } from 'vitest'
import { MemoryStore } from './memoryStore'
import { addPerson, deleteTrip, findMemberPerson, linkMember, personUsage, restoreTrip, saveFuel, setPersonActive, saveExpense, savePayment, saveSettlementSnapshot, saveTrip, ValidationError } from './repo'
import { createBackup, parseBackup, planMerge, restoreBackup, BACKUP_APP_ID } from '../io/backup'
import { buildSettlement } from '../domain/settlement'
import { isSettled } from '../domain/balance'

describe('Repository', () => {
  it('Löschen und Rückgängig stellt die Fahrt unverändert wieder her', async () => {
    const db = new MemoryStore()
    const a = await addPerson('Anna', db)
    const t = await saveTrip({ startDate: '2026-01-01', endDate: '2026-01-01', km: 10, personIds: [a.id] }, undefined, db)
    const removed = await deleteTrip(t.id, db)
    expect(db.getData().trips).toHaveLength(0)
    await restoreTrip(removed!, db)
    expect(db.getData().trips).toEqual([t])
  })
  it('eine von Hand geänderte Festpreis-Zahlung bleibt mit der Fahrt verknüpft', async () => {
    const db = new MemoryStore()
    const guest = await addPerson('Gast', db)
    const a = await addPerson('Anna', db)
    const t = await saveTrip({ startDate: '2026-01-01', endDate: '2026-01-01', km: 10, personIds: [guest.id], fixedPriceCents: 1000, fixedPriceRecipientIds: [a.id] }, undefined, db, a.id)
    const { id, ...draft } = db.getData().payments[0]
    await savePayment({ kind: 'settlement', date: '2026-01-05', fromPersonId: draft.fromPersonId, toPersonId: draft.toPersonId, amountCents: draft.amountCents }, id, db)
    expect(db.getData().payments[0]).toMatchObject({ date: '2026-01-05', tripId: t.id })
    await deleteTrip(t.id, db)
    expect(db.getData().payments).toHaveLength(0)
  })
  it('erneutes Speichern der Fahrt behält eine von Hand geänderte Festpreis-Zahlung', async () => {
    const db = new MemoryStore()
    const guest = await addPerson('Gast', db)
    const a = await addPerson('Anna', db)
    const b = await addPerson('Ben', db)
    const trip = { startDate: '2026-01-01', endDate: '2026-01-01', km: 10, personIds: [guest.id], fixedPriceCents: 10000, fixedPriceRecipientIds: [a.id] }
    const { id } = await saveTrip(trip, undefined, db, a.id)
    const payment = () => db.getData().payments.map((p) => [p.date, p.amountCents, p.toPersonId, p.tripId])
    const edit = () => savePayment({ kind: 'settlement', date: '2026-01-20', fromPersonId: guest.id, toPersonId: a.id, amountCents: 6000 }, db.getData().payments[0].id, db)

    await edit()
    await saveTrip({ ...trip, note: 'nur Notiz' }, id, db, a.id)
    expect(payment()).toEqual([['2026-01-20', 6000, a.id, id]])
    await saveTrip({ ...trip, startDate: '2026-01-02', endDate: '2026-01-02' }, id, db, a.id)
    expect(payment()).toEqual([['2026-01-20', 6000, a.id, id]])

    // Anderer Festpreis oder Empfänger: neu berechnen
    await saveTrip({ ...trip, fixedPriceCents: 12000 }, id, db, a.id)
    expect(payment()).toEqual([['2026-01-01', 12000, a.id, id]])
    await edit()
    await saveTrip({ ...trip, fixedPriceCents: 12000 }, id, db, b.id)
    expect(payment()).toEqual([['2026-01-01', 12000, b.id, id]])
    // Doch nicht bezahlt: Zahlung entfällt
    await saveTrip({ ...trip, fixedPriceCents: 12000 }, id, db, null)
    expect(payment()).toEqual([])
  })
  it('unveränderte Festpreis-Zahlung folgt dem Startdatum der Fahrt', async () => {
    const db = new MemoryStore()
    const guest = await addPerson('Gast', db)
    const a = await addPerson('Anna', db)
    const trip = { startDate: '2026-01-01', endDate: '2026-01-05', km: 10, personIds: [guest.id], fixedPriceCents: 10000, fixedPriceRecipientIds: [a.id] }
    const { id } = await saveTrip(trip, undefined, db, a.id)
    await saveTrip({ ...trip, startDate: '2026-01-03' }, id, db, a.id)
    expect(db.getData().payments).toMatchObject([{ date: '2026-01-03', amountCents: 10000, note: 'Festpreis Fahrt 03.01.2026', tripId: id }])
  })
  it('Kosten ohne Fahrten: keine Überweisung, aber auch nicht ausgeglichen', async () => {
    const db = new MemoryStore()
    const a = await addPerson('Anna', db)
    await saveExpense({ title: 'Leasing', categoryId: 'leasing', amountCents: 40000, date: '2026-01-01', allocation: 'perKm', paidBy: a.id }, undefined, db)
    const { balance } = buildSettlement(db.getData(), { period: { kind: 'all' }, today: '2026-01-02' })
    expect(balance.transfers).toEqual([])
    expect(isSettled(balance)).toBe(false)
  })
  it('Tankbuch-Einträge zählen als Verwendung einer Person', async () => {
    const db = new MemoryStore()
    const a = await addPerson('Anna', db)
    await saveFuel({ date: '2026-01-01', amountCents: 5000, fullTank: true, personId: a.id }, undefined, db)
    expect(personUsage(a.id, db)).toEqual({ trips: 0, expenses: 0, payments: 0, other: 1 })
  })
  it('validiert Ausgleichszahlungen', async () => {
    const db = new MemoryStore()
    const a = await addPerson('Anna', db)
    await expect(savePayment({ date: '2026-01-01', fromPersonId: a.id, toPersonId: a.id, amountCents: 100 }, undefined, db)).rejects.toBeInstanceOf(ValidationError)
    await expect(savePayment({ date: '2026-01-01', fromPersonId: a.id, toPersonId: 'x', amountCents: 0 }, undefined, db)).rejects.toThrow(/positiven Betrag/)
  })
  it('speichert eine abgeschlossene Abrechnung als JSON-taugliche Momentaufnahme', async () => {
    const db = new MemoryStore()
    const a = await addPerson('Anna', db)
    await saveTrip({ startDate: '2026-01-01', endDate: '2026-01-01', km: 10, personIds: [a.id] }, undefined, db)
    await saveExpense({ title: 'Diesel', categoryId: 'fuel', amountCents: 1000, date: '2026-01-01', allocation: 'perKm', paidBy: a.id }, undefined, db)
    const s = buildSettlement(db.getData(), { period: { kind: 'all' }, today: '2026-10-27' })
    const snap = await saveSettlementSnapshot({ title: 'Januar', period: { kind: 'all' }, personNames: { [a.id]: 'Anna' }, categoryNames: {}, result: s }, db)
    expect(db.getData().settlements).toHaveLength(1)
    expect((snap.result as { distributedCents: number }).distributedCents).toBe(1000)
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap)
  })
  it('atomarer Commit: bei Fehler bleibt der Stand unverändert', async () => {
    const db = new MemoryStore()
    db.failNextCommit = new Error('offline')
    await expect(addPerson('Anna', db)).rejects.toThrow('offline')
    expect(db.getData().persons).toHaveLength(0)
  })
})

describe('Backup zusammenführen', () => {
  it('ergänzt neue Datensätze, behält neuere Fassungen, legt gleichnamige Personen zusammen, löscht nichts', async () => {
    const shared = new MemoryStore()
    const a = await addPerson('Anna', shared)
    const t1 = await saveTrip({ startDate: '2026-01-01', endDate: '2026-01-01', km: 10, personIds: [a.id] }, undefined, shared)

    // „Anderes Gerät“: eigener Stand mit Anna (andere ID!) und eigener Fahrt
    const phone = new MemoryStore()
    const a2 = await addPerson('anna', phone)
    const b = await addPerson('Ben', phone)
    await saveTrip({ startDate: '2026-02-01', endDate: '2026-02-01', km: 20, personIds: [a2.id, b.id] }, undefined, phone)
    const phoneBackup = createBackup(phone)

    // Auf dem gemeinsamen Stand inzwischen neuere Änderung an t1
    await saveTrip({ startDate: '2026-01-01', endDate: '2026-01-01', km: 15, personIds: [a.id] }, t1.id, shared)

    const plan = planMerge(shared.getData(), phoneBackup)
    expect(plan.removed).toBe(0)
    await restoreBackup(phoneBackup, shared, 'merge')
    const d = shared.getData()
    expect(d.persons.map((p) => p.name).sort()).toEqual(['Anna', 'Ben'])
    expect(d.trips).toHaveLength(2)
    expect(d.trips.find((t) => t.id === t1.id)!.km).toBe(15)
    const imported = d.trips.find((t) => t.id !== t1.id)!
    expect(imported.personIds).toEqual([a.id, b.id]) // auf vorhandene Anna umgeschlüsselt
    // zweites Zusammenführen ändert nichts
    const again = planMerge(shared.getData(), phoneBackup)
    expect(again.added + again.updated).toBe(0)
  })
  it('liest Sicherungen der lokalen Version (Schema 1)', () => {
    const v1 = { app: BACKUP_APP_ID, schemaVersion: 1, exportedAt: 'x', data: { persons: [], trips: [], expenses: [], categories: [], settings: [{ key: 'theme', value: 'dark' }] } }
    const b = parseBackup(JSON.stringify(v1))
    expect(b.data.settings).toEqual([{ id: 'theme', value: 'dark' }])
    expect(b.data.payments).toEqual([])
  })
  it('Ersetzen entfernt Datensätze, die nicht in der Sicherung sind', async () => {
    const db = new MemoryStore()
    await addPerson('Weg', db)
    const empty = createBackup(new MemoryStore())
    const plan = await restoreBackup(empty, db, 'replace')
    expect(plan.removed).toBe(1)
    expect(db.getData().persons).toHaveLength(0)
    expect(db.getData().categories.length).toBeGreaterThan(0)
  })
})

describe('Konto ↔ Person', () => {
  it('übernimmt eine gleichnamige Person ohne Konto (z. B. aus einem Backup)', async () => {
    const db = new MemoryStore()
    const ben = await addPerson('Ben', db)
    const p = await linkMember('Ben@Example.com', 'ben', db)
    expect(p.id).toBe(ben.id)
    expect(p.email).toBe('ben@example.com')
    expect(db.getData().persons).toHaveLength(1)
    expect(findMemberPerson(db.getData().persons, 'BEN@example.com')?.id).toBe(ben.id)
  })
  it('legt sonst eine neue Person an – auf zwei Geräten mit derselben ID', async () => {
    const a = new MemoryStore()
    const b = new MemoryStore()
    const p1 = await linkMember('anna@example.com', 'Anna', a)
    const p2 = await linkMember('anna@example.com', 'Anna', b)
    expect(p1.id).toBe(p2.id)
    expect(p1).toMatchObject({ name: 'Anna', email: 'anna@example.com', active: true })
  })
  it('ist wiederholbar und aktiviert eine deaktivierte Person wieder', async () => {
    const db = new MemoryStore()
    const p = await linkMember('anna@example.com', 'Anna', db)
    await setPersonActive(p.id, false, db)
    const again = await linkMember('anna@example.com', 'egal', db)
    expect(again).toMatchObject({ id: p.id, name: 'Anna', active: true })
    expect(db.getData().persons).toHaveLength(1)
  })
  it('übernimmt keine Person, die schon zu einem anderen Konto gehört', async () => {
    const db = new MemoryStore()
    await linkMember('ben@example.com', 'Ben', db)
    await expect(linkMember('ben2@example.com', 'Ben', db)).rejects.toThrow(/anderen Konto/)
    await expect(linkMember('x@example.com', '  ', db)).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('Tankbuch im Backup', () => {
  it('Zusammenführen ordnet Tankfüllungen gleichnamigen Personen zu', async () => {
    const { saveFuel } = await import('./repo')
    const a = new MemoryStore()
    const anna = await addPerson('Anna', a)
    await saveFuel({ date: '2026-01-01', amountCents: 9000, liters: 50, odometer: 1000, fullTank: true, personId: anna.id, place: '  Aral Würzburg ' }, undefined, a)
    await expect(saveFuel({ date: '2026-01-02', amountCents: 100, fullTank: true, place: 'x'.repeat(121) }, undefined, a)).rejects.toBeInstanceOf(ValidationError)
    const backup = parseBackup(JSON.stringify(createBackup(a)))
    const b = new MemoryStore()
    const anna2 = await addPerson('Anna', b)
    await restoreBackup(backup, b, 'merge')
    expect(b.getData().fuel).toHaveLength(1)
    expect(b.getData().fuel[0].personId).toBe(anna2.id)
    expect(b.getData().fuel[0].place).toBe('Aral Würzburg')
    // Tankfüllungen fließen nicht in die Abrechnung
    expect(buildSettlement(b.getData(), { period: { kind: 'all' }, today: '2026-12-31' }).totalCostCents).toBe(0)
  })
})
