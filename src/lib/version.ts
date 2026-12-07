import { formatStamp } from './format'

type BuildInfo = typeof __BUILD__

/**
 * Welche Fassung der App läuft – z. B. „Version 7972a95 vom 07.12.2026, 22:51“ (veröffentlicht) oder
 * „Lokale Entwicklung · Stand 7972a95 + nicht committete Änderungen“.
 */
export function versionText(b: BuildInfo = __BUILD__): string {
  const date = b.commitDate ? ` vom ${formatStamp(b.commitDate)}` : ''
  const dirty = b.dirty ? ' + nicht committete Änderungen' : ''
  if (b.kind === 'release') return `Version ${b.sha}${date}`
  if (b.kind === 'local') return `Lokaler Build · Stand ${b.sha}${date}${dirty}`
  return `Lokale Entwicklung · Stand ${b.sha}${date}${dirty}`
}

export const isPublished = (b: BuildInfo = __BUILD__) => b.kind === 'release'
