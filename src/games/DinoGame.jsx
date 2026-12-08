// Chromium offline T-Rex Runner, bundled locally from wayou/t-rex-runner.
// Upstream BSD-3-Clause license and original game files live in public/games/dino-runner/.
import { useEffect, useRef, useState } from 'react'

export default function DinoGame({ phase, setPhase, onScore, onGameOver, registerReset, reviveNonce = 0, startNonce = 0 }) {
  const frameRef = useRef(null)
  const restartRef = useRef(() => {})
  const [frameReady, setFrameReady] = useState(false)

  useEffect(() => {
    const onMessage = (event) => {
      if (event.origin !== window.location.origin || event.source !== frameRef.current?.contentWindow) return
      const data = event.data
      if (data?.type === 'ah-dino-score') onScore?.(data.score || 0)
      if (data?.type === 'ah-dino-start') setPhase?.('playing')
      if (data?.type === 'ah-dino-over') { setPhase?.('over'); onScore?.(data.score || 0); onGameOver?.(data.score || 0) }
    }
    window.addEventListener('message', onMessage)
    restartRef.current = () => frameRef.current?.contentWindow?.postMessage({ type: 'ah-dino-restart' }, window.location.origin)
    registerReset?.(restartRef.current)
    return () => window.removeEventListener('message', onMessage)
  }, [onScore, onGameOver, registerReset, setPhase])

  useEffect(() => {
    if (frameReady && startNonce > 0) frameRef.current?.contentWindow?.postMessage({ type: 'ah-dino-start' }, window.location.origin)
  }, [frameReady, startNonce])

  // Forward gameplay keys when the website (rather than the iframe) owns focus.
  // The iframe also listens natively when it is focused, so those events do not
  // bubble here and cannot be applied twice.
  useEffect(() => {
    if (phase !== 'playing') return undefined
    const keyCodes = { Space: 32, ArrowUp: 38, ArrowDown: 40 }
    const send = (kind, event) => {
      if (!keyCodes[event.code]) return
      if (event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || event.target.isContentEditable)) return
      event.preventDefault()
      frameRef.current?.contentWindow?.postMessage({ type: `ah-dino-${kind}`, code: event.code }, window.location.origin)
    }
    const down = (event) => send('keydown', event)
    const up = (event) => send('keyup', event)
    window.addEventListener('keydown', down, { passive: false })
    window.addEventListener('keyup', up, { passive: false })
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [phase])

  useEffect(() => {
    if (reviveNonce) frameRef.current?.contentWindow?.postMessage({ type: 'ah-dino-revive' }, window.location.origin)
  }, [reviveNonce])

  return (
    <iframe
      ref={frameRef}
      className="dino-original-frame"
      title="Original Chromium Dino Runner"
      src={`${import.meta.env.BASE_URL}games/dino-runner/index.html`}
      allow="autoplay"
      onLoad={() => setFrameReady(true)}
    />
  )
}
