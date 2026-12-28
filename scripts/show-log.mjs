/**
 * Änderungslog lesbar ausgeben, mit Auswirkung auf die Salden: `npm run log` (letzte 20) oder `npm run log -- 100`.
 * Liest nur. Standard sind die laufenden Emulatoren; ein echtes Projekt nur mit LOG_PROJECT und LOG_TOKEN.
 */
import { runnerImport } from 'vite'

const { LOG_PROJECT, LOG_TOKEN, LOG_BOOK = 'california', LOG_EMULATOR = 'http://127.0.0.1:8080' } = process.env
if (LOG_PROJECT && !LOG_TOKEN) throw new Error('LOG_TOKEN fehlt.')
const base = `${LOG_PROJECT ? 'https://firestore.googleapis.com' : LOG_EMULATOR}/v1/projects/${LOG_PROJECT ?? 'demo-california'}/databases/(default)/documents/books/${LOG_BOOK}`
const limit = Number(process.argv[2] ?? 20)

function decode(v) {
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, decode(x)]))
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(decode)
  if ('integerValue' in v) return Number(v.integerValue)
  if ('nullValue' in v) return null
  return Object.values(v)[0]
}

async function load(table) {
  const out = []
  let pageToken = ''
  do {
    const res = await fetch(`${base}/${table}?pageSize=300${pageToken && `&pageToken=${encodeURIComponent(pageToken)}`}`, { headers: { Authorization: `Bearer ${LOG_PROJECT ? LOG_TOKEN : 'owner'}` } })
    if (!res.ok) throw new Error(`${table}: ${res.status} ${await res.text()}`)
    const page = await res.json()
    for (const d of page.documents ?? []) out.push({ ...decode({ mapValue: d }), id: d.name.split('/').at(-1) })
    pageToken = page.nextPageToken ?? ''
  } while (pageToken)
  return out
}

const { module: { buildSettlement } } = await runnerImport('./src/lib/domain/settlement.ts')
const { module: { TABLES } } = await runnerImport('./src/lib/store/types.ts')
const { module: { formatEuro, formatStamp } } = await runnerImport('./src/lib/format.ts')

const log = (await load('log')).sort((a, b) => a.at.localeCompare(b.at))
let data = Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await load(t)])))
const names = new Map(data.persons.map((p) => [p.id, p.name]))
const LABEL = { persons: 'Person', trips: 'Fahrt', expenses: 'Ausgabe', categories: 'Kategorie', payments: 'Zahlung', settlements: 'Abgeschlossene Abrechnung', settings: 'Einstellung', fuel: 'Tankfüllung', plans: 'Geplante Fahrt', members: 'Mitgliederliste' }
const HIDDEN = new Set(['id', 'createdAt', 'updatedAt', 'updatedBy'])

const show = (key, v) => {
  if (v === undefined) return '–'
  if (key.endsWith('Cents')) return formatEuro(v)
  return JSON.stringify(v, (_, x) => (typeof x === 'string' ? (names.get(x) ?? x) : x))
}
const balances = (state, at) => {
  const today = at.slice(0, 10)
  const { balance } = buildSettlement(state, { period: { kind: 'until', to: today }, today })
  return new Map(balance.balances.map((b) => [b.personId, b.balanceCents]))
}
/** Stand vor dem Eintrag, aus dem Stand danach. */
const undo = (state, entry) => {
  const prev = { ...state }
  for (const c of [...entry.changes].reverse()) {
    if (c.table === 'members') continue
    prev[c.table] = prev[c.table].filter((x) => x.id !== c.id)
    if (c.before) prev[c.table].push(JSON.parse(c.before))
  }
  return prev
}

// Vom heutigen Stand rückwärts. Vor einem großen Vorgang (nur gezählt) ist der Stand nicht mehr bekannt.
const blocks = []
for (const e of log.toReversed().slice(0, limit)) {
  const lines = [`${formatStamp(e.at)} · ${e.by} · ${e.app}`]
  for (const c of e.changes) {
    const before = c.before && JSON.parse(c.before)
    const after = c.after && JSON.parse(c.after)
    const x = after ?? before
    if (c.table === 'members') {
      lines.push(`  ${LABEL.members}: ${before.join(', ')} → ${after.join(', ')}`)
      continue
    }
    for (const p of [before, after]) if (c.table === 'persons' && p) names.set(p.id, names.get(p.id) ?? p.name)
    lines.push(`  ${LABEL[c.table]} ${!before ? 'angelegt' : !after ? 'gelöscht' : 'geändert'}: ${[x.title ?? x.name ?? x.note, x.startDate ?? x.date].filter(Boolean).join(', ') || c.id}`)
    for (const k of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
      if (HIDDEN.has(k) || JSON.stringify(before?.[k]) === JSON.stringify(after?.[k])) continue
      lines.push(before && after ? `    ${k}: ${show(k, before[k])} → ${show(k, after[k])}` : `    ${k}: ${show(k, x[k])}`)
    }
  }
  if (e.bulk) {
    lines.push(`  Großer Vorgang (z. B. Backup): ${Object.entries(e.bulk).map(([t, n]) => `${LABEL[t]} ${n.put} geschrieben, ${n.delete} gelöscht`).join('; ')}`)
    data = null
  }
  if (data) {
    const prev = undo(data, e)
    const [a, b] = [balances(prev, e.at), balances(data, e.at)]
    const diff = [...new Set([...a.keys(), ...b.keys()])].filter((id) => (a.get(id) ?? 0) !== (b.get(id) ?? 0))
    lines.push(diff.length ? '  Auswirkung auf den Saldo (Stand dieses Tages):' : '  Keine Auswirkung auf die Salden.')
    for (const id of diff) lines.push(`    ${names.get(id) ?? id}: ${formatEuro(a.get(id) ?? 0)} → ${formatEuro(b.get(id) ?? 0)}`)
    data = prev
  }
  blocks.push(lines.join('\n'))
}
console.log(blocks.reverse().join('\n\n') || 'Noch keine Einträge.')
