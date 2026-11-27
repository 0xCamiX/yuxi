// @ts-check
import react from '@astrojs/react'
import vercel from '@astrojs/vercel'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'
import { fileURLToPath } from 'node:url'

// The page of a shared link draws with the same components as the desktop UI.
const desktopUi = fileURLToPath(new URL('../src', import.meta.url))

export default defineConfig({
  // Every route is rendered on demand: a link is checked each time it is opened.
  output: 'server',
  adapter: vercel(),
  integrations: [react()],
  server: { port: 4321, host: '127.0.0.1' },
  devToolbar: { enabled: false },
  // The API is called by the desktop app with a bearer key, not by forms with
  // cookies: Astro's same-origin check for form posts would only get in its way.
  security: { checkOrigin: false },
  vite: {
    plugins: [tailwindcss()],
    clearScreen: false,
    resolve: {
      alias: { '@': desktopUi },
      dedupe: ['react', 'react-dom', 'three', 'zustand'],
    },
    server: { fs: { allow: ['..'] } },
    build: { chunkSizeWarningLimit: 1500 },
  },
})
