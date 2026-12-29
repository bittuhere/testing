// Arcade Hub adapter for Nicolas de Moura's MIT-licensed Pac-Man Arcade.
// The game itself remains locally bundled in public/games/pacman and communicates
// through a same-origin message contract for HUD, leaderboard, sound and revive flow.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { sfx } from '../services/sfx.js'

const hubScore = (value) => {
  const score = Number(value)
  return Math.min(10_000_000, Math.max(0, Math.floor(Number.isFinite(score) ? score : 0)))
}

export default function PacMan({
  phase,
  setPhase,
  onScore,
  onGameOver,
  registerReset,
  reviveNonce = 0,
  startNonce = 0,
  sfxMuted = false,
  onSoundChange,
  onRunStart,
  onStageClear,
}) {
  const frameRef = useRef(null)
  const [frameReady, setFrameReady] = useState(false)
  const [cacheReady, setCacheReady] = useState(false)
  const [cacheProgress, setCacheProgress] = useState({ done: 0, total: 0 })
  const [frameLoaded, setFrameLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const gameBasePath = `${import.meta.env.BASE_URL}games/pacman/`
  const src = new URL('index.html', new URL(gameBasePath, window.location.href)).href

  useEffect(() => { 
    const gameBase = new URL(gameBasePath, window.location.href)
    let active = true
    const localDev = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(window.location.hostname)
    const finish = () => { if (active) setCacheReady(true) }
    if (!('serviceWorker' in navigator) || localDev) { finish(); return undefined }

    let timer = null
    const safetyTimer = setTimeout(finish, 10_000)
    const onWorkerMessage = (event) => {
      if (!active || event.data?.type !== 'pacman-cache-progress') return
      const done = Math.max(0, Number(event.data.done) || 0)
      const total = Math.max(0, Number(event.data.total) || 0)
      setCacheProgress((current) => ({ done: Math.max(current.done, done), total: Math.max(current.total, total) }))
    }
    navigator.serviceWorker.addEventListener('message', onWorkerMessage)

    ;(async () => {
      try {
        const workerUrl = new URL('sw.js?v=hub-v2', gameBase)
        const registration = await navigator.serviceWorker.register(workerUrl.href, { scope: gameBase.pathname })
        const worker = registration.installing || registration.waiting || registration.active
        if (!worker || worker.state === 'activated') { finish(); return }
        await new Promise((resolve) => {
          const onStateChange = () => {
            if (worker.state === 'activated' || worker.state === 'redundant') {
              worker.removeEventListener('statechange', onStateChange)
              resolve()
            }
          }
          worker.addEventListener('statechange', onStateChange)
          onStateChange()
          timer = setTimeout(() => {
            worker.removeEventListener('statechange', onStateChange)
            resolve()
          }, 9_000)
        })
      } catch (error) {
        console.info('[pacman] offline cache unavailable; continuing with network loading:', error?.message)
      } finally {
        finish()
      }
    })()

    return () => {
      active = false
      clearTimeout(safetyTimer)
      if (timer) clearTimeout(timer)
      navigator.serviceWorker.removeEventListener('message', onWorkerMessage)
    }
  }, [gameBasePath])

  useEffect(() => {
    if (!cacheReady || frameReady) return undefined
    const timer = setTimeout(() => setLoadError(true), 35_000)
    return () => clearTimeout(timer)
  }, [cacheReady, frameReady, loadAttempt])

  const retryLoad = useCallback(() => {
    setFrameReady(false)
    setFrameLoaded(false)
    setLoadError(false)
    setLoadAttempt((attempt) => attempt + 1)
  }, [])

  const send = useCallback((action, extra = {}) => {
    if (!frameReady) return
    frameRef.current?.contentWindow?.postMessage(
      { type: `ah-pacman-${action}`, ...extra },
      window.location.origin,
    )
  }, [frameReady])
  const requestReady = useCallback(() => {
    frameRef.current?.contentWindow?.postMessage({ type: 'ah-pacman-ping' }, window.location.origin)
  }, [])

  useLayoutEffect(() => {
    const onMessage = (event) => {
      if (event.origin !== window.location.origin || event.source !== frameRef.current?.contentWindow) return
      const data = event.data
      if (data?.type === 'ah-pacman-ready') {
        setFrameReady(true)
        setFrameLoaded(true)
        setLoadError(false)
      }
      if (data?.type === 'ah-pacman-score') onScore?.(hubScore(data.score))
      if (data?.type === 'ah-pacman-start') {
        onScore?.(hubScore(data.score))
        onRunStart?.({
          mode: data.mode,
          difficulty: data.difficulty,
          startStage: Number(data.startStage ?? data.level ?? 1),
          levelReached: Number(data.levelReached ?? data.level ?? 1),
          ranked: data.ranked !== false,
          revived: data.revived === true,
        })
        setPhase?.('playing')
      }
      if (data?.type === 'ah-pacman-stage-clear') {
        onStageClear?.({ mode: data.mode, level: Number(data.level) || 0 })
      }
      if (data?.type === 'ah-pacman-menu') setPhase?.('idle')
      if (data?.type === 'ah-pacman-sound') {
        const muted = !!data.muted
        if (sfx.muted !== muted) sfx.toggle()
        onSoundChange?.(muted)
      }
      if (data?.type === 'ah-pacman-over') {
        const finalScore = hubScore(data.score)
        setPhase?.('over')
        onScore?.(finalScore)
        onGameOver?.(finalScore, {
          ranked: data.ranked !== false,
          result: data.result || 'gameover',
          mode: data.mode,
          difficulty: data.difficulty,
          startStage: Number(data.startStage ?? data.level ?? 1),
          levelReached: Number(data.levelReached ?? data.level ?? 1),
          revived: data.revived === true,
        })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [onGameOver, onRunStart, onScore, onSoundChange, onStageClear, setPhase])

  // Arcade Hub is the source of truth for the shared sound toggle.
  useEffect(() => {
    if (frameReady) send('set-sound', { muted: !!sfxMuted })
  }, [frameReady, send, sfxMuted])

  useEffect(() => {
    if (frameReady && startNonce > 0) send('open-setup')
  }, [frameReady, send, startNonce])

  useEffect(() => {
    if (frameReady && reviveNonce > 0) send('revive')
  }, [frameReady, reviveNonce, send])

  useEffect(() => {
    registerReset?.(() => send('restart'))
  }, [registerReset, send])

  // If focus is on the parent page (for example after using the Hub toolbar), route
  // gameplay keys to the embedded game. Native iframe key handling remains untouched.
  useEffect(() => {
    const directions = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD'])
    const shortcuts = new Set(['Space', 'KeyP', 'KeyM', 'Enter', 'NumpadEnter'])
    const onKeyDown = (event) => {
      if (!directions.has(event.code) && !shortcuts.has(event.code)) return
      if (event.target?.closest?.('button, a, input, textarea, select, [contenteditable="true"]')) return
      event.preventDefault()
      send('keydown', { code: event.code })
    }
    const onKeyUp = (event) => {
      if (!directions.has(event.code)) return
      send('keyup', { code: event.code })
    }
    window.addEventListener('keydown', onKeyDown, { passive: false })
    window.addEventListener('keyup', onKeyUp, { passive: false })
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [phase, send])

  const cachePercent = cacheProgress.total
    ? Math.min(58, Math.round((cacheProgress.done / cacheProgress.total) * 58))
    : 0
  const loadPercent = frameReady ? 100 : frameLoaded ? 90 : cacheReady ? Math.max(66, cachePercent) : Math.max(4, cachePercent)
  const loadMessage = loadError
    ? 'The Pac-Man cabinet did not finish starting. Check your connection, then retry.'
    : !cacheReady
      ? cacheProgress.total
        ? `Saving offline game files · ${cacheProgress.done} of ${cacheProgress.total}`
        : 'Preparing the offline game cache…'
      : !frameLoaded
        ? 'Opening the maze and loading its game assets…'
        : 'Starting the Arcade Hub game bridge…'

  return (
    <div className="pacman-embed-wrap">
      {cacheReady && (
        <iframe
          key={loadAttempt}
          ref={frameRef}
          className="pacman-embed-frame"
          title="Pac-Man Arcade — Arcade Hub edition"
          src={src}
          onLoad={() => { setFrameLoaded(true); requestReady() }}
          onError={() => setLoadError(true)}
          allow="autoplay"
        />
      )}
      {!frameReady && (
        <div className={`pacman-loading-screen${loadError ? ' is-error' : ''}`} role={loadError ? 'alert' : 'status'} aria-live="polite">
          <svg className="pacman-loading-mark" viewBox="0 0 48 48" aria-hidden="true">
            <path d="M24 4a20 20 0 1 0 18.7 27.1L25 24l17.7-7.1A20 20 0 0 0 24 4Z" />
            <circle cx="27" cy="13" r="2.2" />
          </svg>
          <span className="pacman-loading-kicker">Arcade Hub · Pac-Man</span>
          <h3>{loadError ? 'CABINET OFFLINE' : 'LOADING THE MAZE'}</h3>
          <p>{loadMessage}</p>
          <div className="pacman-loading-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={loadPercent} aria-label="Pac-Man loading progress">
            <span style={{ width: `${loadPercent}%` }} />
          </div>
          <div className="pacman-loading-meta"><span>{!cacheReady ? 'OFFLINE CACHE' : !frameLoaded ? 'GAME ASSETS' : 'GAME READY CHECK'}</span><b>{loadPercent}%</b></div>
          {loadError
            ? <button type="button" className="btn btn-secondary pacman-load-retry" onClick={retryLoad}>Retry loading</button>
            : <small>First visit saves the maze and game files for faster, offline-ready launches next time.</small>}
        </div>
      )}
    </div>
  )
}
