/**
 * A short burst of confetti for a return that saved.
 *
 * Hand-rolled on a canvas rather than pulled from a library: the whole thing is
 * smaller than the import would be, it carries the province's own colours
 * instead of a package's defaults, and it adds nothing to a bundle that already
 * ships Recharts and Firebase to a pastor on mobile data.
 *
 * Filing a return is a small weekly act of faithfulness by somebody who is
 * usually tired by Sunday evening. It costs nothing to make the moment land.
 */

/** Navy and gold off the RCCG seal, with white for lift against both. */
const COLORS = ['#233268', '#4055A0', '#C9A227', '#E4C662', '#FFFFFF']

interface Piece {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  tilt: number
  spin: number
  color: string
}

/** Roughly two seconds, which is long enough to register and short enough not to nag. */
const LIFETIME_MS = 2200

export function celebrate(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return

  // Someone who has asked their phone to stop animating things has asked for a
  // reason. The toast still tells them it worked.
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  // Above the page and the toasts, but never in the way of a tap: the whole
  // point is that the pastor can carry straight on to the next parish.
  canvas.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:80'

  const ctx = canvas.getContext('2d')
  if (!ctx) return
  document.body.appendChild(canvas)

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  let width = window.innerWidth
  let height = window.innerHeight

  function size() {
    width = window.innerWidth
    height = window.innerHeight
    canvas.width = Math.floor(width * dpr)
    canvas.height = Math.floor(height * dpr)
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  size()
  window.addEventListener('resize', size)

  // Two fountains from the lower corners, angled inward, so the burst reads as
  // celebratory rather than as something falling on the reader.
  const pieces: Piece[] = []
  const perSide = width < 480 ? 34 : 55
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < perSide; i++) {
      const angle = (Math.PI / 2) * (0.62 + Math.random() * 0.5)
      const speed = 11 + Math.random() * 13
      pieces.push({
        x: side === -1 ? 0 : width,
        y: height * 0.92,
        vx: Math.cos(angle) * speed * -side,
        vy: -Math.sin(angle) * speed,
        size: 5 + Math.random() * 6,
        tilt: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.32,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
      })
    }
  }

  const GRAVITY = 0.32
  const DRAG = 0.988
  const start = performance.now()
  let frame = 0

  function tick(now: number) {
    const elapsed = now - start
    if (elapsed > LIFETIME_MS) {
      window.removeEventListener('resize', size)
      canvas.remove()
      return
    }

    // Fade the last third rather than cutting to nothing.
    const fade = elapsed < LIFETIME_MS * 0.66 ? 1 : 1 - (elapsed - LIFETIME_MS * 0.66) / (LIFETIME_MS * 0.34)

    ctx!.clearRect(0, 0, width, height)
    ctx!.globalAlpha = Math.max(0, fade)

    for (const p of pieces) {
      p.vy += GRAVITY
      p.vx *= DRAG
      p.vy *= DRAG
      p.x += p.vx
      p.y += p.vy
      p.tilt += p.spin

      ctx!.save()
      ctx!.translate(p.x, p.y)
      ctx!.rotate(p.tilt)
      ctx!.fillStyle = p.color
      // Rectangles rather than circles: a spinning rectangle catches the eye as
      // paper, where a circle reads as a bubble.
      ctx!.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
      ctx!.restore()
    }

    frame = window.requestAnimationFrame(tick)
  }

  frame = window.requestAnimationFrame(tick)

  // A tab backgrounded mid-burst stops getting frames; when it comes back the
  // canvas would sit there frozen. Clear it either way.
  window.setTimeout(() => {
    window.cancelAnimationFrame(frame)
    window.removeEventListener('resize', size)
    canvas.remove()
  }, LIFETIME_MS + 400)
}
