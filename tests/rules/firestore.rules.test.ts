import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'

let env: RulesTestEnvironment
const BOOK = 'books/california'

const user = (email: string, verified = true) =>
  env.authenticatedContext(email, { email, email_verified: verified }).firestore()

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-rules',
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  })
})
afterAll(async () => env?.cleanup())
beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    await setDoc(doc(db, BOOK), { name: 'VW California', memberEmails: ['anna@example.com', 'ben@example.com'] })
    await setDoc(doc(db, BOOK, 'trips', 't1'), { id: 't1', km: 10 })
  })
})

describe('Firestore-Regeln', () => {
  it('Mitglieder können lesen und schreiben', async () => {
    const db = user('anna@example.com')
    await assertSucceeds(getDoc(doc(db, BOOK)))
    await assertSucceeds(getDocs(collection(db, BOOK, 'trips')))
    await assertSucceeds(setDoc(doc(db, BOOK, 'trips', 't2'), { id: 't2', km: 5 }))
    await assertSucceeds(deleteDoc(doc(db, BOOK, 'trips', 't1')))
    // Tankbuch (Pro-Modus) ist eine eigene Sammlung
    await assertSucceeds(setDoc(doc(db, BOOK, 'fuel', 'f1'), { id: 'f1', amountCents: 9000 }))
    await assertSucceeds(getDocs(collection(db, BOOK, 'fuel')))
    // Kalender (Pro-Modus) ebenfalls
    await assertSucceeds(setDoc(doc(db, BOOK, 'plans', 'p1'), { id: 'p1', startDate: '2027-05-01', personIds: [] }))
    // Unbekannte Sammlungen bleiben gesperrt
    await assertFails(setDoc(doc(db, BOOK, 'sonstiges', 'x'), { id: 'x' }))
  })
  it('E-Mail-Groß-/Kleinschreibung spielt keine Rolle', async () => {
    await assertSucceeds(getDoc(doc(user('Ben@Example.com'), BOOK, 'trips', 't1')))
  })
  it('Nicht-Mitglieder haben keinen Zugriff', async () => {
    const db = user('fremd@example.com')
    await assertFails(getDoc(doc(db, BOOK)))
    await assertFails(getDocs(collection(db, BOOK, 'trips')))
    await assertFails(setDoc(doc(db, BOOK, 'trips', 'x'), { id: 'x' }))
  })
  it('unbestätigte E-Mail-Adressen haben keinen Zugriff – auch nicht mit Mitglieds-Adresse', async () => {
    await assertFails(getDoc(doc(user('anna@example.com', false), BOOK, 'trips', 't1')))
  })
  it('ohne Anmeldung kein Zugriff', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), BOOK, 'trips', 't1')))
  })
  it('Mitglieder können Mitglieder verwalten, aber die Liste nicht leeren', async () => {
    const db = user('anna@example.com')
    await assertSucceeds(updateDoc(doc(db, BOOK), { memberEmails: ['anna@example.com', 'ben@example.com', 'clara@example.com'] }))
    await assertFails(updateDoc(doc(db, BOOK), { memberEmails: [] }))
    await assertFails(updateDoc(doc(user('fremd@example.com'), BOOK), { memberEmails: ['fremd@example.com'] }))
  })
  it('Änderungslog: nur unter eigenem Namen hinzufügen, nie ändern oder löschen', async () => {
    const db = user('Anna@Example.com')
    const ref = doc(db, BOOK, 'log', 'l1')
    const entry = { id: 'l1', at: '2027-01-10T10:00:00.000Z', by: 'anna@example.com', changes: [], savedAt: serverTimestamp() }
    await assertFails(setDoc(ref, { ...entry, by: 'ben@example.com' }))
    await assertFails(setDoc(ref, { ...entry, savedAt: new Date('2020-01-01') }))
    await assertSucceeds(setDoc(ref, entry))
    await assertSucceeds(setDoc(ref, entry)) // doppelte Übertragung desselben Eintrags
    await assertFails(updateDoc(ref, { at: '2020-01-01T00:00:00.000Z' }))
    await assertFails(setDoc(ref, { ...entry, changes: ['x'] }))
    await assertFails(deleteDoc(ref))
    await assertFails(setDoc(doc(user('ben@example.com'), BOOK, 'log', 'l1'), entry))
    await assertSucceeds(getDocs(collection(user('ben@example.com'), BOOK, 'log')))
    await assertFails(getDocs(collection(user('fremd@example.com'), BOOK, 'log')))
    await assertFails(setDoc(doc(user('fremd@example.com'), BOOK, 'log', 'l2'), { ...entry, by: 'fremd@example.com' }))
  })
  it('wer sich selbst entfernt, wird noch protokolliert', async () => {
    const db = user('ben@example.com')
    const batch = writeBatch(db)
    batch.update(doc(db, BOOK), { memberEmails: ['anna@example.com'] })
    batch.set(doc(db, BOOK, 'log', 'l3'), { id: 'l3', by: 'ben@example.com', savedAt: serverTimestamp() })
    await assertSucceeds(batch.commit())
  })
  it('ein bestehendes Buch kann nicht übernommen werden; ein neues nur mit sich selbst als Mitglied', async () => {
    await assertFails(setDoc(doc(user('fremd@example.com'), BOOK), { memberEmails: ['fremd@example.com'] }))
    await assertFails(setDoc(doc(user('neu@example.com'), 'books/anderes'), { memberEmails: ['jemand@example.com'] }))
    await assertSucceeds(setDoc(doc(user('neu@example.com'), 'books/anderes'), { memberEmails: ['neu@example.com'] }))
    await assertFails(setDoc(doc(user('neu@example.com', false), 'books/drittes'), { memberEmails: ['neu@example.com'] }))
  })
  it('Bücher können nicht gelöscht oder aufgelistet werden; unbekannte Sammlungen sind gesperrt', async () => {
    const db = user('anna@example.com')
    await assertFails(deleteDoc(doc(db, BOOK)))
    await assertFails(getDocs(collection(db, 'books')))
    await assertFails(setDoc(doc(db, BOOK, 'geheim', 'x'), { a: 1 }))
    await assertFails(setDoc(doc(db, 'anderes', 'x'), { a: 1 }))
  })
})
