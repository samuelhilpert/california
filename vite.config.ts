/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'

const git = (args: string) => {
  try {
    return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}

export default defineConfig(({ command }) => ({
  // Welche Fassung läuft? Wird in den Einstellungen und bei Fehlern angezeigt (siehe src/lib/version.ts)
  define: {
    __BUILD__: JSON.stringify({
      sha: git('rev-parse --short HEAD') || 'unbekannt',
      commitDate: git('log -1 --format=%cI'),
      dirty: git('status --porcelain') !== '',
      builtAt: new Date().toISOString(),
      // Nur der Build fürs Veröffentlichen (CI, Job „deploy“) gilt als veröffentlicht
      kind: command === 'serve' ? 'dev' : process.env.APP_RELEASE === 'true' ? 'release' : 'local',
    }),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'VW California – Fahrtenbuch & Abrechnung',
        short_name: 'California',
        description: 'Gemeinsames Fahrtenbuch und faire Kostenabrechnung',
        lang: 'de',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f5f4f2',
        theme_color: '#f5f4f2',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
        // Nur die Schriftschnitte für lateinische Zeichen vorab laden
        globIgnores: ['**/inter-{cyrillic,greek,vietnamese}*'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/__\//],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    rolldownOptions: {
      output: {
        // Bibliotheken getrennt cachen: App-Updates laden Firebase/React nicht neu
        codeSplitting: {
          groups: [
            { name: 'firebase', test: /node_modules[\\/](@firebase|firebase)[\\/]/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
    // Firebase (Auth + Firestore mit Offline-Cache) ist allein ~600 kB groß und wird beim Start benötigt
    chunkSizeWarningLimit: 800,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}))
