// Arcade Hub — route table
import { Suspense, lazy } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/Layout.jsx'
import RequireAuth from './components/RequireAuth.jsx'
import LoadingScreen from './components/LoadingScreen.jsx'
import CONFIG from './config.js'

import Home from './pages/Home.jsx'
import Games from './pages/Games.jsx'
import Contact from './pages/Contact.jsx'
import About from './pages/About.jsx'
import Privacy from './pages/Privacy.jsx'
import Terms from './pages/Terms.jsx'
import License from './pages/License.jsx'
import ThirdPartyNotices from './pages/ThirdPartyNotices.jsx'
import Login from './pages/Login.jsx'
import Signup from './pages/Signup.jsx'
import CompleteProfile from './pages/CompleteProfile.jsx'
import NotFound from './pages/NotFound.jsx'
import AuthAction from './pages/AuthAction.jsx'
import FixAccount from './pages/FixAccount.jsx'

// Route-level code splitting for heavier screens and games.
const GamePlayer = lazy(() => import('./pages/GamePlayer.jsx'))
const Leaderboard = lazy(() => import('./pages/Leaderboard.jsx'))
const FairCopies = lazy(() => import('./pages/FairCopies.jsx'))
const Friends = lazy(() => import('./pages/Friends.jsx'))
const Notifications = lazy(() => import('./pages/Notifications.jsx'))
const DirectMessages = lazy(() => import('./pages/DirectMessages.jsx'))
const Profile = lazy(() => import('./pages/Profile.jsx'))
const PlayerProfile = lazy(() => import('./pages/PlayerProfile.jsx'))
const Admin = lazy(() => import('./pages/Admin.jsx'))
const Wallet = lazy(() => import('./pages/Wallet.jsx'))

export default function App() {
  return (
    <Layout>
      <Suspense fallback={<LoadingScreen />}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/games" element={<Games />} />
        <Route path="/game/:gameId" element={<GamePlayer />} />
        <Route path="/leaderboard" element={<Leaderboard />} />
        <Route path="/fair-copies" element={<RequireAuth><FairCopies /></RequireAuth>} />
        <Route path="/friends" element={<RequireAuth><Friends /></RequireAuth>} />
        <Route path="/notifications" element={<RequireAuth><Notifications /></RequireAuth>} />
        <Route path="/messages" element={<RequireAuth><DirectMessages /></RequireAuth>} />
        <Route path="/messages/:friendUid" element={<RequireAuth><DirectMessages /></RequireAuth>} />
        <Route path="/chat/*" element={<Navigate to="/messages" replace />} />
        <Route path="/profile" element={<RequireAuth><Profile /></RequireAuth>} />
        <Route path="/player/:uid" element={<RequireAuth><PlayerProfile /></RequireAuth>} />
        <Route path="/admin" element={<RequireAuth minimumRole="viewer"><Admin /></RequireAuth>} />
        <Route path="/contact" element={<Contact />} />
        <Route path="/about" element={<About />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/license" element={<License />} />
        <Route path="/third-party-notices" element={<ThirdPartyNotices />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/complete-profile" element={<CompleteProfile />} />
        <Route path="/auth/action" element={<AuthAction />} />
        <Route path="/fix-account" element={<FixAccount />} />
        <Route path="/arc" element={CONFIG.ads?.h5Ads ? <RequireAuth><Wallet /></RequireAuth> : <Wallet />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
    </Layout>
  )
}
