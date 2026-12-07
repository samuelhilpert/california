/** Wird beim Bauen bzw. beim Start des Dev-Servers gesetzt (vite.config.ts). */
declare const __BUILD__: {
  /** Kurzer Commit-Hash, z. B. „7972a95“. */
  sha: string
  /** Datum des Commits (ISO), leer ohne Git. */
  commitDate: string
  /** Es gab nicht committete Änderungen. */
  dirty: boolean
  builtAt: string
  /** release = von der CI veröffentlicht (APP_RELEASE), local = lokaler bzw. Test-Build, dev = Dev-Server. */
  kind: 'release' | 'local' | 'dev'
}
