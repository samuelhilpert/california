import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, Copy, RefreshCw } from 'lucide-react'
import { versionText } from '../lib/version'
import { isChunkLoadError, reloadOnce } from '../lib/reload'
import { Button } from './ui'

interface State {
  error: Error | null
  stack?: string
  copied: boolean
}

/**
 * Fängt Abstürze beim Anzeigen ab: statt einer weißen Seite ein Hinweis mit „Neu laden“ und der
 * Fehlermeldung zum Kopieren (samt Version). Fehlen nach einem Update Dateien, wird einmal neu geladen.
 * Mit `resetKey` (z. B. die Seite) verschwindet der Fehler beim Wechsel auf eine andere Seite.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, State> {
  state: State = { error: null, copied: false }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isChunkLoadError(error) && reloadOnce()) return
    this.setState({ stack: info.componentStack ?? undefined })
    console.error(error)
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null, stack: undefined, copied: false })
  }

  private report(): string {
    const e = this.state.error!
    return [`${e.name}: ${e.message}`, `Seite: ${location.hash || '/'}`, versionText(), `Zeit: ${new Date().toLocaleString('de-DE')}`, `Browser: ${navigator.userAgent}`, '', e.stack ?? '', this.state.stack ?? ''].join('\n').trim()
  }

  private copy = async () => {
    try {
      await navigator.clipboard.writeText(this.report())
      this.setState({ copied: true })
    } catch {
      /* Zwischenablage nicht verfügbar – der Text steht ja auf der Seite */
    }
  }

  render() {
    const { error, copied } = this.state
    if (!error) return this.props.children
    return (
      <div role="alert" className="mx-auto my-6 max-w-xl rounded-card border border-red-200 bg-surface p-6 shadow-card">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-semibold text-slate-900">Etwas ist schiefgelaufen</h1>
            <p className="mt-1 text-sm text-slate-600">
              Diese Seite konnte nicht angezeigt werden. Eure Daten sind davon nicht betroffen. Meist hilft Neuladen – sonst die Fehlermeldung kopieren und weitergeben.
            </p>
            <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-700">{error.name}: {error.message}{'\n'}{versionText()}</pre>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => location.reload()}>Neu laden</Button>
              <Button icon={<Copy className="h-4 w-4" />} onClick={() => void this.copy()}>{copied ? 'Kopiert' : 'Fehlermeldung kopieren'}</Button>
            </div>
          </div>
        </div>
      </div>
    )
  }
}
