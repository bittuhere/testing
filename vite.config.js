import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// Arcade Hub — Vite configuration
// Build output goes to ./build for Cloudflare Pages (set that directory in the Pages project).
const DEFAULT_SITE_URL = 'https://bittuhere.pages.dev'

export default defineConfig(({ mode }) => {
  // Vite's HTML shell needs an absolute canonical/social origin for crawlers
  // that do not execute the SPA. Keep it aligned with the compiled VITE_SITE_URL.
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const siteUrl = String(env.VITE_SITE_URL || DEFAULT_SITE_URL).trim().replace(/\/+$/, '')

  return {
    plugins: [
      react(),
      {
        name: 'arcade-hub-site-origin',
        transformIndexHtml(html) {
          return html.replaceAll('__ARCADE_HUB_SITE_URL__', siteUrl)
        },
      },
    ],
    base: './', // relative assets support the root-hosted Cloudflare Pages site and HashRouter
    preview: { allowedHosts: true }, // accept any host (Cloudflare Pages preview / e2b proxy)
    server: { allowedHosts: true },
    resolve: {
      // Belt-and-braces against duplicate Firebase copies sneaking into the
      // dev-server pre-bundle — a mixed registry is what throws
      // "Component auth has not been registered yet".
      dedupe: ['firebase', '@firebase/app', '@firebase/auth', '@firebase/component', '@firebase/firestore', '@firebase/analytics'],
    },
    optimizeDeps: {
      // Pre-bundle the Firebase subpath imports together as one coherent set.
      include: ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/analytics', 'firebase/messaging'],
    },
    build: {
      outDir: 'build',
      emptyOutDir: true,
      chunkSizeWarningLimit: 2400, // pdf.js + firebase are big; that's expected
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('firebase')) return 'firebase'
            if (id.includes('react-dom') || id.includes('react-router') || id.match(/node_modules\/react\//)) return 'vendor'
          },
        },
      },
    },
  }
})
