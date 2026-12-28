/**
 * Beispieldaten für die lokale Testumgebung: `npm run emulators`, `npm run dev:emulator`, dann `npm run seed`.
 * Ersetzt den Inhalt der Emulatoren. Spricht ausschließlich mit 127.0.0.1 – nie mit dem echten Projekt.
 */
const PROJECT = 'demo-california'
const AUTH = 'http://127.0.0.1:9099'
const FS = 'http://127.0.0.1:8080'
const DOCS = `projects/${PROJECT}/databases/(default)/documents`
const PASSWORD = 'geheim-1234'
const at = new Date().toISOString()
const year = new Date().getFullYear()

async function call(url, method, body) {
  const res = await fetch(url, { method, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`)
  return res.json()
}

function encode(v) {
  if (typeof v === 'string') return { stringValue: v }
  if (typeof v === 'boolean') return { booleanValue: v }
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } }
  return { mapValue: { fields: fields(v) } }
}
const fields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, encode(v)]))

const persons = ['Dennis', 'Konrad', 'Samuel'].map((name) => ({ id: `p-${name.toLowerCase()}`, name, email: `${name.toLowerCase()}@california.test`, active: true, createdAt: at, updatedAt: at }))
const [D, K, S] = persons.map((p) => p.id)
const percents = { [D]: 40, [K]: 40, [S]: 20 }

const category = (id, name, color, more = {}) => ({ id, name, color, builtin: true, ...more })
const expense = (id, title, categoryId, amountCents, date, paidBy, more) => ({ id, title, categoryId, amountCents, date, paidBy, createdAt: at, updatedAt: at, ...more })
const trip = (id, day, km, personIds, to, odoStart) => ({ id, startDate: `${year}-${day}`, endDate: `${year}-${day}`, from: 'Hannover', to, km, odoStart, odoEnd: odoStart + km, personIds, createdAt: at, updatedAt: at })
const byPercent = { allocation: 'direct', directPersonIds: [D, K, S], directPercents: percents }

const tables = {
  persons,
  categories: [
    category('leasing', 'Leasingrate', '#48484a'),
    category('insurance', 'Versicherung', '#2563eb', { defaultPercents: percents }),
    category('fuel', 'Kraftstoff', '#d97706'),
    category('maintenance', 'Wartung & Reparaturen', '#7c3aed'),
    category('tax', 'Steuer', '#64748b', { defaultPercents: percents }),
    category('other', 'Sonstige Fahrzeugkosten', '#db2777'),
    category('registration', 'Zulassung', '#0891b2', { builtin: false, defaultPercents: percents }),
  ],
  expenses: [
    expense('e-leasing', 'Leasingrate', 'leasing', 40000, `${year}-01-02`, K, { allocation: 'perKm' }),
    expense('e-insurance', 'Versicherung', 'insurance', 60000, `${year}-01-02`, K, byPercent),
    expense('e-tax', 'Kfz-Steuer', 'tax', 30000, `${year}-01-02`, D, byPercent),
    expense('e-registration', 'Zulassung', 'registration', 10000, `${year}-01-02`, S, byPercent),
    expense('e-train', 'Zugfahrt', 'other', 4500, `${year}-01-02`, S, { allocation: 'direct', directPersonIds: [D, K, S] }),
  ],
  trips: [
    trip('t-1', '01-03', 500, [K], 'Hamburg', 10),
    trip('t-2', '01-04', 300, [D], 'Berlin', 510),
    trip('t-3', '01-05', 200, [S], 'Bremen', 810),
  ],
}

try {
  await fetch(FS)
  await fetch(AUTH)
} catch {
  console.error('Die Emulatoren laufen nicht. Bitte zuerst „npm run emulators“ starten.')
  process.exit(1)
}

await call(`${FS}/emulator/v1/${DOCS}`, 'DELETE')
await call(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, 'DELETE')
for (const p of persons) {
  await call(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts`, 'POST', { email: p.email, password: PASSWORD, displayName: p.name, emailVerified: true })
}
const writes = [
  { update: { name: `${DOCS}/books/california`, fields: fields({ name: 'VW California', memberEmails: persons.map((p) => p.email), createdAt: at, createdBy: persons[2].email }) } },
  ...Object.entries(tables).flatMap(([table, rows]) => rows.map((r) => ({ update: { name: `${DOCS}/books/california/${table}/${r.id}`, fields: fields(r) } }))),
]
await call(`${FS}/v1/${DOCS}:commit`, 'POST', { writes })
console.log(`Beispieldaten eingespielt. Anmelden mit ${persons.map((p) => p.email).join(', ')} – Passwort ${PASSWORD}`)
