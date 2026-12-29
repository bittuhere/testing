// Arcade Hub — Firebase initialization (only when configured)
// One single Firebase copy lives in this bundle (npm firebase). Never mix it
// with the CDN <script> build — two copies = separate component registries,
// which is exactly what throws "Component auth has not been registered yet".
import { initializeApp } from 'firebase/app'
import { getAuth, GoogleAuthProvider, connectAuthEmulator } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore'
import CONFIG, { isFirebaseConfigured } from './config.js'

let app = null
let auth = null
let db = null
let googleProvider = null

if (isFirebaseConfigured) {
  app = initializeApp(CONFIG.firebase)
  auth = getAuth(app)
  db = getFirestore(app)
  googleProvider = new GoogleAuthProvider()
  googleProvider.setCustomParameters({ prompt: 'select_account' })

  // Opt-in local integration testing only. Production deployments never switch
  // to emulators unless this explicit Vite flag is enabled.
  if (import.meta.env?.VITE_USE_FIREBASE_EMULATOR === 'true') {
    const host = String(import.meta.env?.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1')
    const authPort = Number(import.meta.env?.VITE_AUTH_EMULATOR_PORT || 9099)
    const firestorePort = Number(import.meta.env?.VITE_FIRESTORE_EMULATOR_PORT || 8080)
    connectAuthEmulator(auth, `http://${host}:${authPort}`, { disableWarnings: true })
    connectFirestoreEmulator(db, host, firestorePort)
  }
}

export { app, auth, db, googleProvider, isFirebaseConfigured }

