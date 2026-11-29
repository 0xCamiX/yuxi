// @ts-check
import react from '@astrojs/react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'
import { fileURLToPath } from 'node:url'

// In a plain browser (no Tauri) the UI talks to the dev bridge: `npm run bridge`.
const bridge = 'http://127.0.0.1:4517'
// What the app shares with the page of a shared link (the viewer, the design system, the dictionaries)
// is the UI package, used in source form.
const ui = fileURLToPath(new URL('../../packages/ui/src', import.meta.url))
const src = fileURLToPath(new URL('./src', import.meta.url))

export default defineConfig({
  integrations: [react()],
  // Tauri serves the static build; every page mounts a client-only React screen.
  output: 'static',
  // `catalog.html` instead of `catalog/index.html`: links carry the file name, so they resolve the same
  // in `astro dev`, the dev bridge and Tauri's asset protocol.
  build: { format: 'file' },
  server: { port: 1420, host: '127.0.0.1' },
  devToolbar: { enabled: false },
  vite: {
    plugins: [tailwindcss()],
    clearScreen: false,
    resolve: {
      // `@yuxi/ui/...` names the package; `@/...` names the app's own source.
      alias: { '@yuxi/ui': ui, '@': src },
      dedupe: ['react', 'react-dom', 'three', 'zustand'],
    },
    server: {
      strictPort: true,
      // The package lives outside this folder.
      fs: { allow: ['../..'] },
      proxy: { '/api': bridge, '/upload': bridge, '/file': bridge },
      watch: { ignored: ['**/src-tauri/**', '**/target/**', '**/crates/**'] },
    },
    build: {
      // WebView2 on Windows, WKWebView from macOS 13.
      target: ['chrome110', 'safari16'],
      chunkSizeWarningLimit: 1500,
    },
  },
})
