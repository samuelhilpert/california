/**
 * Änderungslog: Jeder Schreibvorgang legt im selben Schritt einen Eintrag unter `books/<bookId>/log` ab – wer hat
 * wann was geändert, mit Stand vorher und nachher. In der App unsichtbar; auswerten mit `npm run log`.
 * Die Zugriffsregeln erlauben nur Hinzufügen, kein Ändern oder Löschen.
 */
import { versionText } from '../version'
import type { AppData, TableName, WriteOp } from './types'

/** Größere Vorgänge (Backup einspielen, alles löschen) werden nur gezählt. */
const MAX_CHANGES = 20
/** Firestore erlaubt 1 MiB je Dokument. Ein zu großer Eintrag würde sonst das Speichern selbst verhindern. */
const MAX_CHARS = 200_000

interface LogChange {
  table: TableName | 'members'
  id: string
  /** Datensatz als JSON – so spielt seine Struktur für Firestore keine Rolle. null = gab es nicht. */
  before: string | null
  after: string | null
}

export interface LogEntry {
  id: string
  /** Zeitpunkt auf dem Gerät – offline früher als das Eintreffen auf dem Server (`savedAt`). */
  at: string
  by: string
  app: string
  changes: LogChange[]
  /** Statt `changes` bei großen Vorgängen: Anzahl je Tabelle. */
  bulk?: Partial<Record<TableName, { put: number; delete: number }>>
}

function entry(by: string, changes: LogChange[]): LogEntry {
  return { id: crypto.randomUUID(), at: new Date().toISOString(), by, app: versionText(), changes }
}

/** Abgeschlossene Abrechnungen enthalten das ganze Ergebnis; es ist unveränderlich und steht im Datensatz selbst. */
function toJson(table: TableName, value: object, deleted: boolean): string {
  return JSON.stringify(table === 'settlements' && !deleted ? { ...value, result: undefined } : value)
}

/** @param data Stand vor dem Schreiben */
export function logEntry(ops: WriteOp[], data: AppData, by: string): LogEntry {
  if (ops.length <= MAX_CHANGES) {
    const changes = ops.map((op): LogChange => {
      const id = op.type === 'put' ? op.value.id : op.id
      const old = (data[op.table] as { id: string }[]).find((x) => x.id === id)
      return { table: op.table, id, before: old ? toJson(op.table, old, op.type === 'delete') : null, after: op.type === 'put' ? toJson(op.table, op.value, false) : null }
    })
    if (changes.reduce((n, c) => n + (c.before?.length ?? 0) + (c.after?.length ?? 0), 0) <= MAX_CHARS) return entry(by, changes)
  }
  const bulk: NonNullable<LogEntry['bulk']> = {}
  for (const op of ops) (bulk[op.table] ??= { put: 0, delete: 0 })[op.type]++
  return { ...entry(by, []), bulk }
}

export function memberLogEntry(before: string[], after: string[], by: string): LogEntry {
  return entry(by, [{ table: 'members', id: 'members', before: JSON.stringify(before), after: JSON.stringify(after) }])
}
