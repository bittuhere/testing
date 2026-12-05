// Chromium offline T-Rex Runner, bundled locally from wayou/t-rex-runner.
// Upstream BSD-3-Clause license and original game files live in public/games/dino-runner/.
import { useEffect, useRef } from 'react'

export default function DinoGame({ phase, setPhase, onScore, onGameOver, registerReset, reviveNonce = 0 }) {
  const frameRef = useRef(null)
  const restartRef = useRef(() => {})
  useEffect(() => {
    const onMessage = (event) => {
      if (event.source !== frameRef.current?.contentWindow) return
      const data = event.data
      if (data?.type === 'ah-dino-score') onScore?.(data.score || 0)
      if (data?.type === 'ah-dino-start') setPhase?.('playing')
      if (data?.type === 'ah-dino-over') { setPhase?.('over'); onScore?.(data.score || 0); onGameOver?.(data.score || 0) }
    }
    window.addEventListener('message', onMessage)
    restartRef.current = () => frameRef.current?.contentWindow?.postMessage({ type: 'ah-dino-restart' }, window.location.origin)
    registerReset?.(restartRef.current)
    return () => { window.removeEventListener('message', onMessage) }
  }, [onScore, onGameOver, registerReset, setPhase])
  useEffect(() => {
    if (reviveNonce) frameRef.current?.contentWindow?.postMessage({ type: 'ah-dino-revive' }, window.location.origin)
  }, [reviveNonce])
  return <iframe ref={frameRef} className="dino-original-frame" title="Original Chromium Dino Runner" src={`${import.meta.env.BASE_URL}games/dino-runner/index.html`} allow="autoplay" />
}
