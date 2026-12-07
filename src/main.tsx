import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/bricolage-grotesque'
import './index.css'
import App from './App'
import { applyTheme, watchSystemTheme } from './lib/theme'
import { reloadOnce } from './lib/reload'

applyTheme()
// Fehlen nach einer Veröffentlichung Dateien der alten Fassung, einmal neu laden (Vite meldet das vorab)
window.addEventListener('vite:preloadError', (e) => { if (reloadOnce()) e.preventDefault() })
watchSystemTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
