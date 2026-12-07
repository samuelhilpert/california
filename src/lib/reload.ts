/**
 * Nach einer Veröffentlichung fehlen auf dem Server die Dateien der alten Fassung. Wer die App noch offen
 * hat, bekommt beim Nachladen einer Seite dann diesen Fehler – ein Neuladen holt die neue Fassung.
 */
export function isChunkLoadError(e: unknown): boolean {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e)
  return /dynamically imported module|Importing a module script failed|module script|ChunkLoadError|Unable to preload CSS/i.test(msg)
}

const KEY = 'reload-after-update'

/** Lädt einmal neu; schlägt es kurz danach wieder fehl, nicht erneut (sonst Endlosschleife). Ergibt true beim Neuladen. */
export function reloadOnce(storage: Pick<Storage, 'getItem' | 'setItem'> = sessionStorage, now = Date.now(), reload = () => location.reload()): boolean {
  try {
    const last = Number(storage.getItem(KEY) ?? 0)
    if (now - last < 30_000) return false
    storage.setItem(KEY, String(now))
  } catch {
    return false
  }
  reload()
  return true
}
