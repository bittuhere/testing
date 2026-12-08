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
}) {
  const frameRef = useRef(null)
  const [frameReady, setFrameReady] = useState(false)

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
      if (data?.type === 'ah-pacman-ready') setFrameReady(true)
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
  }, [onGameOver, onRunStart, onScore, onSoundChange, setPhase])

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

  return (
    <div className="pacman-embed-wrap">
      <iframe
        ref={frameRef}
        className="pacman-embed-frame"
        title="Pac-Man Arcade — Arcade Hub edition"
        src={`${import.meta.env.BASE_URL}games/pacman/index.html`}
        onLoad={requestReady}
        allow="autoplay"
      />
    </div>
  )
}
