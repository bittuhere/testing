// Arcade Hub — app shell: navbar, banners, footer
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Coins,
  Bell, Menu, X, LogOut, UserRound, ShieldCheck, Gamepad2, ChevronDown,
  Info, Wrench, FlaskConical, Home, Trophy, Users, Library, MessageCircle,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import { useArc } from '../context/ArcContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import { sfx } from '../services/sfx.js'
import { listenForForegroundPush } from '../services/fcm.js'
import Avatar from './Avatar.jsx'
import LoadingScreen from './LoadingScreen.jsx'
import HomeMessageToast from './HomeMessageToast.jsx'
import CookieConsent from './CookieConsent.jsx'
import AdUnit from './AdUnit.jsx'
import CONFIG from '../config.js'

function Logo({ size = 40 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#FFB400" />
      <rect x="2" y="2" width="60" height="60" rx="14" fill="none" stroke="#101018" strokeWidth="4" />
      <path d="M18 26h28a8 8 0 0 1 8 8v10a6 6 0 0 1-10.6 4L40 44H24l-3.4 4A6 6 0 0 1 10 44V34a8 8 0 0 1 8-8z" fill="#101018" />
      <circle cx="24" cy="35" r="3.4" fill="#3BD6FF" />
      <circle cx="32" cy="35" r="3.4" fill="#FF4D8D" />
      <rect x="39.5" y="31" width="3" height="9" rx="1.2" fill="#F5F5FA" />
      <rect x="36.5" y="34" width="9" height="3" rx="1.2" fill="#F5F5FA" />
    </svg>
  )
}

// Icon-only bottom navigation for phones (no room for text labels)
function BottomNav({ profile }) {
  const items = [
    { to: '/', label: 'Home', Icon: Home },
    { to: '/games', label: 'Games', Icon: Gamepad2 },
    { to: '/leaderboard', label: 'Leaderboard', Icon: Trophy },
    ...(profile ? [{ to: '/messages', label: 'Messages', Icon: MessageCircle }] : []),
    { to: '/fair-copies', label: 'Fair Copies', Icon: Library },
  ]
  return (
    <nav className="bottom-nav" aria-label="Quick navigation">
      {items.map(({ to, label, Icon }) => (
        <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `bottom-nav-item${isActive ? ' active' : ''}`} aria-label={label} title={label}>
          <Icon size={23} strokeWidth={2} aria-hidden="true" />
        </NavLink>
      ))}
    </nav>
  )
}

export default function Layout({ children }) {
  const { profile, role, isOperator, canAccessAdmin, logout, unreadNotif, settings, mode } = useAuth()
  const { coins } = useArc()
  const { confirm } = useUI()
  const { authReady } = useAuth()
  const [menuOpen, setMenuOpen] = useState(false)
  const [dropOpen, setDropOpen] = useState(false)
  const [announceDismissed, setAnnounceDismissed] = useState(() => sessionStorage.getItem('ah.announce.dismissed') === '1')
  const dropRef = useRef(null)
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => { setMenuOpen(false); setDropOpen(false); window.scrollTo(0, 0) }, [location.pathname])

  useEffect(() => {
    if (!profile?.uid) return undefined
    let cancelled = false
    let unsubscribe = () => {}
    listenForForegroundPush().then((stop) => {
      if (cancelled) stop()
      else unsubscribe = stop
    }).catch((error) => console.warn('[fcm] foreground listener unavailable:', error?.message))
    return () => { cancelled = true; unsubscribe() }
  }, [profile?.uid])

  // Close avatar dropdown on outside click
  useEffect(() => {
    const onClick = (e) => { if (dropRef.current && !dropRef.current.contains(e.target)) setDropOpen(false) }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  const handleLogout = async () => {
    const yes = await confirm({ title: 'Leaving so soon?', message: 'You will be signed out of Arcade Hub on this device.', confirmText: 'Log out', tone: 'danger' })
    if (yes) { await logout(); sfx.click(); navigate('/') }
  }

  // Maintenance mode: regular players see a splash; operator keeps access
  if (settings?.maintenance && !isOperator && location.pathname !== '/contact') {
    return (
      <div className="maintenance-screen">
        <Logo size={84} />
        <h1>Arcade Hub is down for maintenance</h1>
        <p>The operator is tuning the cabinets. We&apos;ll be back online very soon — grab a coin and check back later.</p>
        <Link className="btn btn-primary" to="/contact">Contact the operator</Link>
      </div>
    )
  }

  // Auth still resolving — show the arcade splash instead of a flash of logged-out UI
  if (!authReady) return <LoadingScreen />

  const navLink = (to, label) => (
    <NavLink key={to} to={to} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>{label}</NavLink>
  )

  return (
    <div className="app-shell">
      {/* Local demo banner */}
      {mode === 'local' && (
        <div className="demo-banner" role="status">
          <FlaskConical size={15} />
          <span><strong>Local demo mode</strong> — everything works, but data stays in this browser. Connect Firebase to go live (see README).</span>
        </div>
      )}
      {/* Operator: maintenance mode is ON */}
      {settings?.maintenance && isOperator && (
        <div className="maintenance-banner" role="status"><Wrench size={15} /><span><strong>Maintenance mode is ON.</strong> Regular players see a splash screen. Toggle it off in the Admin Panel.</span></div>
      )}
      {/* Operator announcement */}
      {settings?.announcement && !announceDismissed && (
        <div className="announce-banner" role="status">
          <Info size={15} />
          <span>{settings.announcement}</span>
          <button aria-label="Dismiss announcement" onClick={() => { sessionStorage.setItem('ah.announce.dismissed', '1'); setAnnounceDismissed(true) }}><X size={14} /></button>
        </div>
      )}

      <header className="navbar">
        <div className="container nav-inner">
          <Link to="/" className="brand" aria-label="Arcade Hub — home">
            <Logo size={42} />
            <span className="brand-text">Arcade<em>Hub</em></span>
          </Link>

          <nav className="nav-links" aria-label="Main navigation">
            {navLink('/', 'Home')}
            {navLink('/games', 'Games')}
            {navLink('/leaderboard', 'Leaderboard')}
            {profile && navLink('/messages', 'Messages')}
            {navLink('/fair-copies', 'Fair Copies')}
          </nav>

          <div className="nav-actions">
            {/* Right side order: Notification → Options (hamburger) → Account */}
            {profile && CONFIG.ads?.h5Ads && (
              <NavLink to="/arc" className="coin-chip" aria-label={`ArcCoins: ${coins} — open your wallet`} title="ArcCoins — tap to open your wallet">
                <Coins size={16} aria-hidden="true" />
                <span>{coins}</span>
              </NavLink>
            )}
            {profile && (
              <NavLink to="/notifications" className="icon-btn" aria-label={`Notifications (${unreadNotif} unread)`}>
                <Bell size={20} />
                {unreadNotif > 0 && <span className="badge">{unreadNotif > 99 ? '99+' : unreadNotif}</span>}
              </NavLink>
            )}
            <button className="icon-btn hamburger" onClick={() => setMenuOpen((v) => !v)} aria-label="Toggle menu" aria-expanded={menuOpen}>
              {menuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
            {profile ? (
              <>
                <div className="avatar-wrap" ref={dropRef}>
                  <button className="avatar-btn" onClick={() => setDropOpen((v) => !v)} aria-haspopup="true" aria-expanded={dropOpen}>
                    <Avatar name={profile.username} color={profile.avatarColor} size={38} role={role} />
                    <ChevronDown size={15} className={`chev ${dropOpen ? 'open' : ''}`} />
                  </button>
                  {dropOpen && (
                    <div className="avatar-menu" role="menu">
                      <div className="avatar-menu-head">
                        <Avatar name={profile.username} color={profile.avatarColor} size={44} role={role} />
                        <div>
                          <strong>@{profile.username}</strong>
                        </div>
                      </div>
                      {CONFIG.ads?.h5Ads && <button role="menuitem" onClick={() => navigate('/arc')}><Coins size={17} /> ArcCoins · {coins}</button>}
                      <button role="menuitem" onClick={() => navigate('/profile')}><UserRound size={17} /> My Profile</button>
                      <button role="menuitem" onClick={() => navigate('/notifications')}><Bell size={17} /> Notifications</button>
                      <button role="menuitem" onClick={() => navigate('/messages')}><MessageCircle size={17} /> Friend Messages</button>
                      <button role="menuitem" onClick={() => navigate('/friends')}><Users size={17} /> Friends</button>
                      {canAccessAdmin && <button role="menuitem" className="menu-admin" onClick={() => navigate('/admin')}><ShieldCheck size={17} /> Admin Panel</button>}
                      <button role="menuitem" className="menu-danger" onClick={handleLogout}><LogOut size={17} /> Log out</button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="auth-actions">
                <NavLink to="/login" className="btn btn-ghost btn-sm">Log in</NavLink>
                <NavLink to="/signup" className="btn btn-primary btn-sm">Play free</NavLink>
              </div>
            )}
          </div>
        </div>

        {/* Mobile panel */}
        {menuOpen && (
          <div className="mobile-panel">
            <Link to="/"><Home size={17} /> Home</Link>
            <Link to="/games"><Gamepad2 size={17} /> Games</Link>
            <Link to="/leaderboard"><Trophy size={17} /> Leaderboard</Link>
            <Link to="/fair-copies"><Library size={17} /> Fair Copies</Link>
            <Link to="/friends"><Users size={17} /> Friends</Link>
            {profile ? (
              <>
                <Link to="/messages"><MessageCircle size={17} /> Friend Messages</Link>
                {CONFIG.ads?.h5Ads && <Link to="/arc"><Coins size={17} /> ArcCoins · {coins}</Link>}
                <Link to="/profile"><UserRound size={17} /> My Profile</Link>
                {canAccessAdmin && <Link to="/admin"><ShieldCheck size={17} /> Admin Panel</Link>}
                <button className="mobile-logout" onClick={handleLogout}><LogOut size={17} /> Log out</button>
              </>
            ) : (
              <>
                <Link to="/login">Log in</Link>
                <Link to="/signup" className="mobile-cta">Create free account</Link>
              </>
            )}
          </div>
        )}
      </header>

      <main className="app-main">{children}</main>
      {!location.pathname.startsWith('/game/') && !location.pathname.startsWith('/messages') && (
        <HomeMessageToast />
      )}
      <CookieConsent />

      <footer className="footer">
        <div className="container footer-grid">
          <div className="footer-brand">
            <Link to="/" className="brand"><Logo size={36} /><span className="brand-text">Arcade<em>Hub</em></span></Link>
            <p>Free arcade games, real competitions, genuine community. Play Flappy Bird, Pac-Man, Snake, Dino Run and Minecraft 26.3 — climb the global leaderboard.</p>
            <div className="footer-badges">
              <span className="mini-badge"><Gamepad2 size={12} /> 8 games</span>
              <span className="mini-badge"><Trophy size={12} /> 4 leaderboards</span>
            </div>
          </div>
          <nav aria-label="Play">
            <h4>Play</h4>
            <Link to="/games">All games</Link>
            <Link to="/game/flappy">Flappy Bird</Link>
            <Link to="/game/pacman">Pac-Man</Link>
            <Link to="/game/snake">Snake</Link>
            <Link to="/game/dino">Dino Run</Link>
            <Link to="/game/minecraft">Minecraft 26.3</Link>
          </nav>
          <nav aria-label="Community">
            <h4>Community</h4>
            <Link to="/leaderboard">Global leaderboard</Link>
            <Link to="/messages">Friend messages</Link>
            <Link to="/friends">Friends</Link>
            <Link to="/fair-copies">Fair Copies (PDF library)</Link>
            <Link to="/notifications">Notifications</Link>
          </nav>
          <nav aria-label="Company">
            <h4>Company</h4>
            <Link to="/about">About Arcade Hub</Link>
            <Link to="/contact">Contact us</Link>
            <Link to="/privacy">Privacy policy</Link>
            <Link to="/terms">Terms of use</Link>
            <Link to="/license">Source license</Link>
            <Link to="/third-party-notices">Third-party notices</Link>
          </nav>
        </div>
        <div className="container footer-ad"><AdUnit slot="homeTop" /></div>
        <div className="footer-bottom">
          <div className="container footer-bottom-inner">
            <span>© {new Date().getFullYear()} bittuhere · Arcade Hub. All rights reserved.</span>
            <span>Contact: <a href="mailto:anurag670singh@gmail.com">anurag670singh@gmail.com</a></span>
          </div>
        </div>
      </footer>

      <BottomNav profile={profile} />
    </div>
  )
}
