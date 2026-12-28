// Arcade Hub — Multi-burst confetti celebration overlay for Personal Best runs
import { useEffect, useRef } from 'react'
import { Trophy } from 'lucide-react'

const COLORS = ['#FFD34D', '#3BD6FF', '#FF5A7A', '#49E37F', '#B388FF', '#FFFFFF']

export default function ConfettiBurst({ active, delta = 0, label = 'NEW PERSONAL BEST!' }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    if (!active) return undefined
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let rafId = 0
    const resize = () => {
      canvas.width = window.innerWidth
      canvas.height = window.innerHeight
    }
    resize()
    window.addEventListener('resize', resize)

    const particles = []
    const spawnBurst = (originX, originY, count) => {
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4
        const speed = 4 + Math.random() * 9
        particles.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 4,
          size: 5 + Math.random() * 6,
          color: COLORS[i % COLORS.length],
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.25,
          life: 1,
          decay: 0.008 + Math.random() * 0.01,
        })
      }
    }

    spawnBurst(canvas.width * 0.5, canvas.height * 0.35, 55)
    const t1 = window.setTimeout(() => spawnBurst(canvas.width * 0.28, canvas.height * 0.4, 35), 220)
    const t2 = window.setTimeout(() => spawnBurst(canvas.width * 0.72, canvas.height * 0.4, 35), 420)

    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      let alive = false
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i]
        if (p.life <= 0) continue
        alive = true
        p.x += p.vx
        p.y += p.vy
        p.vy += 0.22
        p.vx *= 0.99
        p.rot += p.vrot
        p.life -= p.decay
        ctx.save()
        ctx.globalAlpha = Math.max(0, p.life)
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size * 0.5, -p.size * 0.3, p.size, p.size * 0.6)
        ctx.restore()
      }
      if (alive) rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)

    return () => {
      window.cancelAnimationFrame(rafId)
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.removeEventListener('resize', resize)
    }
  }, [active])

  if (!active) return null
  return (
    <div className="pb-celebration-overlay" role="status" aria-live="polite">
      <canvas ref={canvasRef} className="pb-confetti-canvas" aria-hidden="true" />
      <div className="pb-celebration-badge">
        <Trophy size={22} />
        <span>{label}</span>
        {delta > 0 && <strong className="pb-delta">+{Number(delta).toLocaleString()}</strong>}
      </div>
    </div>
  )
}
