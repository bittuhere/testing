// Arcade Hub — central configuration
// Every value can also be set via a .env file (see .env.example). Vite exposes VITE_* vars.

// Trim every VITE_* value — secrets pasted via GitHub's UI often carry a
// trailing newline, which silently breaks DOM id lookups and key comparisons.
const env = (key) => String(import.meta.env?.[key] ?? (typeof process !== 'undefined' ? process.env?.[key] : '') ?? '').trim()

export const CONFIG = {
  siteName: 'Arcade Hub',
  // Canonical production site URL, including GitHub Pages' /testing/ path.
  // Vite also injects it into static crawler metadata; dev uses the live origin.
  siteUrl: (env('VITE_SITE_URL') || (import.meta.env?.DEV && typeof window !== 'undefined' ? window.location.origin : 'https://bittuhere.github.io/testing')).replace(/\/+$/, ''),
  contactEmail: 'anurag670singh@gmail.com',

  // ── Firebase (client SDK) — Arcade Hub production project ──────────────
  // Web client keys are public by design (security lives in Firebase Auth +
  // Firestore rules), so they are embedded just like the Drive key. VITE_*
  // env vars still override them at build time if ever needed.
  firebase: {
    apiKey: env('VITE_FIREBASE_API_KEY') || 'AIzaSyDCxIwIqiYc2FxT8qq1fbAsm2ym5DaFmsw',
    authDomain: env('VITE_FIREBASE_AUTH_DOMAIN') || 'formywebfirebase.firebaseapp.com',
    databaseURL: env('VITE_FIREBASE_DATABASE_URL') || 'https://formywebfirebase-default-rtdb.firebaseio.com',
    projectId: env('VITE_FIREBASE_PROJECT_ID') || 'formywebfirebase',
    storageBucket: env('VITE_FIREBASE_STORAGE_BUCKET') || 'formywebfirebase.firebasestorage.app',
    messagingSenderId: env('VITE_FIREBASE_MESSAGING_SENDER_ID') || '451953941862',
    appId: env('VITE_FIREBASE_APP_ID') || '1:451953941862:web:b5f8394f99e17b232f3ca7',
    vapidKey: env('VITE_FIREBASE_VAPID_KEY') || '',
  },

  // ── Google Apps Script (email verification codes) ────────────────────────
  // Deploy apps-script/Code.gs as a Web App, paste the /exec URL here.
  appsScriptUrl: env('VITE_APPS_SCRIPT_URL') || '',

  // ── Google Drive (Fair Copies library) — API key is referrer-restricted ──
  driveApiKey: env('VITE_DRIVE_API_KEY') || 'AIzaSyAiGpkif9bDi5zq29vztuE3-A5iypkHa4w',
  driveRootId: env('VITE_DRIVE_ROOT_ID') || '1vGp2vyRvAAFxzF4cfrA4qHtGTjLlDrS9',
  fairCopiesCutoff: 'April 2027', // temporary viewer — removed manually after this date

  // ── Multiplayer backend (Node.js on Render) — see server/ ───────────────
  socketUrl: env('VITE_SOCKET_URL') || 'https://arcade-hub-bittuhere.onrender.com',

  // Optional Eaglercraft 26.4 native account/social gateway. When blank,
  // Eagler's built-in Friends & Messages controls stay signed out/hidden;
  // Arcade Hub's separate website friends/chat continue using Firebase + Render.
  eaglerZeusWorkerUrl: env('VITE_EAGLER_ZEUS_WORKER_URL'),

  // ── Monetisation ───────────────────────────────────────────────────────
  // Google AdSense (banners + optional H5 Games rewarded ads). Set
  // VITE_ADSENSE_CLIENT=ca-pub-… plus one VITE_ADSENSE_SLOT_* id per slot and
  // the units turn on automatically. Set nothing → every unit collapses.
  ads: {
    adsenseClient: env('VITE_ADSENSE_CLIENT'), // ca-pub-…
    adsenseSlots: {
      homeTop: env('VITE_ADSENSE_SLOT_HOME'),
      gameSide: env('VITE_ADSENSE_SLOT_GAME'),
      leaderboard: env('VITE_ADSENSE_SLOT_LEADERBOARD'),
    },
    // Master switch for the H5 Games Ads integration AND the ArcCoins
    // economy (revives, wallet, coin chips). '/^on$/i' — set VITE_H5_ADS=ON
    // (repo Variables or Secrets) to reveal it; anything else keeps it hidden.
    h5Ads: /^on$/i.test(env('VITE_H5_ADS')),
  },

  // ArcCoins economy: 1 watched ad = 5 coins; revive = 10 + 5 × revives per 30-min window.
  arc: { adReward: 5, reviveBase: 10, reviveStep: 5, maxAdGrantsPerDay: 40 },

}

// Is the app wired to a real Firebase project? When false, Arcade Hub runs in
// "Local Demo Mode": every feature works, but data is stored in this browser
// only (perfect for trying the build before Firebase is configured).
export const isFirebaseConfigured =
  !!CONFIG.firebase.apiKey && !CONFIG.firebase.apiKey.startsWith('YOUR')

export const isSocketConfigured =
  !!CONFIG.socketUrl && CONFIG.socketUrl.startsWith('http')

export default CONFIG
