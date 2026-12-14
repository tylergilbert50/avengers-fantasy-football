/**
 * The snap: a card breaks into dust and blows away.
 *
 * How it works:
 *
 * 1. **Redraw the card as pixels.** The card is painted onto a hidden canvas
 *    by hand — portrait, rings, name plate — at the exact positions its pieces
 *    sit on the page, and every pixel's colour is read back. Drawing it
 *    ourselves rather than screenshotting the DOM is simpler and dependable on
 *    phones; the cost is that `drawCard` has to follow the card's CSS.
 * 2. **Swap the card for particles.** Every SAMPLE-th pixel becomes a small
 *    square of that colour, placed exactly where it was, and the real card is
 *    hidden in the same frame — so for a moment nothing seems to change.
 * 3. **Let them drift.** Each square waits a delay set by how far across the
 *    card it sits, plus some randomness, so the card goes left to right. Then
 *    it drifts right and upward, picking up speed like it's caught in wind,
 *    and fades until it's gone.
 * 4. **One shared canvas.** Every particle is drawn on a single fixed,
 *    full-screen, transparent canvas — one canvas redrawing small squares
 *    stays smooth on a phone where thousands of elements would not.
 */

/** Pixel spacing between samples. 2 is finer dust and more particles. */
const SAMPLE = 3

/** How long the left-to-right sweep across a card takes, in ms. */
const SWEEP_MS = 1700

/** Random extra delay per particle, so the edge of the sweep is ragged. */
const SCATTER_MS = 450

let layer = null

/** The shared canvas, created on first use. */
function dustLayer() {
  if (layer) return layer

  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    // The visible screen, not 100vw/100vh: on a phone 100vh is taller than
    // what's showing whenever the browser's bars are out.
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '50',
  })
  document.body.appendChild(canvas)

  layer = { canvas, ctx: canvas.getContext('2d'), particles: [], frame: 0, last: 0 }
  resizeLayer()
  window.addEventListener('resize', resizeLayer)
  return layer
}

function resizeLayer() {
  if (!layer) return
  const dpr = window.devicePixelRatio || 1
  layer.canvas.width = Math.round(window.innerWidth * dpr)
  layer.canvas.height = Math.round(window.innerHeight * dpr)
  layer.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
}

/** Tears the shared canvas down — for when the page that uses it unmounts. */
export function disposeDust() {
  if (!layer) return
  cancelAnimationFrame(layer.frame)
  window.removeEventListener('resize', resizeLayer)
  layer.canvas.remove()
  layer = null
}

function tick(now) {
  const { ctx, particles } = layer
  const dt = Math.min(48, now - (layer.last || now)) / 16.67 // in 60fps frames
  layer.last = now

  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
  // Particles live in document coordinates, so scrolling mid-snap doesn't
  // leave the dust hanging where the card used to be on screen.
  const sx = window.scrollX
  const sy = window.scrollY

  let alive = 0
  for (const p of particles) {
    if (p.alpha <= 0) continue
    alive += 1

    if (now >= p.startAt) {
      p.vx *= 1 + 0.035 * dt
      p.vy *= 1 + 0.03 * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.alpha -= p.fade * dt
      if (p.alpha <= 0) continue
    }

    ctx.globalAlpha = p.alpha
    ctx.fillStyle = p.color
    ctx.fillRect(p.x - sx, p.y - sy, p.size, p.size)
  }
  ctx.globalAlpha = 1

  if (alive === 0) {
    layer.particles = []
    layer.frame = 0
    layer.last = 0
    return
  }
  layer.frame = requestAnimationFrame(tick)
}

/**
 * Paints a manager card onto a canvas the size of the card, piece by piece at
 * the positions the browser laid them out in. Mirrors .rv-face / .rv-name in
 * StanLeeRevealPage.css.
 */
function drawCard(card) {
  const box = card.getBoundingClientRect()
  const canvas = document.createElement('canvas')
  // Padded so the rings and drop shadows, which sit outside the elements'
  // own boxes, aren't cropped.
  const pad = 12
  canvas.width = Math.ceil(box.width + pad * 2)
  canvas.height = Math.ceil(box.height + pad * 2)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const at = (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.left - box.left + pad, y: r.top - box.top + pad, w: r.width, h: r.height }
  }

  const face = card.querySelector('.rv-face')
  if (face) {
    const f = at(face)
    const cx = f.x + f.w / 2
    const cy = f.y + f.h / 2
    const r = f.w / 2
    const style = getComputedStyle(face)
    const gold = style.getPropertyValue('--gold').trim() || '#ffcb2b'

    // Offset shadow, gold ring, ink border, then the portrait inside it.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
    ctx.beginPath()
    ctx.arc(cx + 5, cy + 5, r + 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = gold
    ctx.beginPath()
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#0b0b0b'
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()

    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, r - 4, 0, Math.PI * 2)
    ctx.clip()
    ctx.fillStyle = '#000'
    ctx.fillRect(f.x, f.y, f.w, f.h)
    if (face.tagName === 'IMG' && face.complete && face.naturalWidth > 0) {
      ctx.drawImage(face, f.x + 4, f.y + 4, f.w - 8, f.h - 8)
    } else {
      ctx.fillStyle = gold
      ctx.font = `${Math.round(r * 0.6)}px ${style.fontFamily}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(face.textContent ?? '', cx, cy)
    }
    ctx.restore()
  }

  const name = card.querySelector('.rv-name')
  if (name) {
    const n = at(name)
    const style = getComputedStyle(name)
    const radius = n.h / 2

    ctx.fillStyle = '#0b0b0b'
    ctx.beginPath()
    ctx.roundRect(n.x + 3, n.y + 3, n.w, n.h, radius)
    ctx.fill()
    ctx.beginPath()
    ctx.roundRect(n.x + 1.5, n.y + 1.5, n.w - 3, n.h - 3, radius)
    ctx.fillStyle = style.backgroundColor
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#0b0b0b'
    ctx.stroke()

    ctx.fillStyle = style.color
    ctx.font = `${style.fontSize} ${style.fontFamily}`
    ctx.letterSpacing = style.letterSpacing
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText((name.textContent ?? '').toUpperCase(), n.x + n.w / 2, n.y + n.h / 2 + 1)
  }

  return { canvas, ctx, pad, box }
}

/**
 * Snaps one card to dust. Hides `card` (visibility, so the grid keeps its
 * shape) in the same frame the dust appears, and resolves once its dust has
 * all blown away.
 *
 * @param {HTMLElement} card
 * @param {{ onHidden?: () => void }} [options]
 * @returns {Promise<void>}
 */
export function snap(card, { onHidden } = {}) {
  const dust = dustLayer()
  const { canvas, ctx, pad, box } = drawCard(card)
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)

  const originX = box.left + window.scrollX - pad
  const originY = box.top + window.scrollY - pad
  const now = performance.now()
  let lastStart = now

  for (let y = 0; y < height; y += SAMPLE) {
    for (let x = 0; x < width; x += SAMPLE) {
      const i = (y * width + x) * 4
      const a = data[i + 3]
      if (a < 24) continue

      const startAt = now + (x / width) * SWEEP_MS + Math.random() * SCATTER_MS
      lastStart = Math.max(lastStart, startAt)
      dust.particles.push({
        x: originX + x,
        y: originY + y,
        size: SAMPLE,
        color: `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`,
        alpha: a / 255,
        startAt,
        // Drifts right and up, each grain a little differently.
        vx: 0.5 + Math.random() * 1.1,
        vy: -(0.25 + Math.random() * 0.9),
        fade: 0.008 + Math.random() * 0.012,
      })
    }
  }

  card.style.visibility = 'hidden'
  onHidden?.()

  if (!dust.frame) dust.frame = requestAnimationFrame(tick)

  // The last grain to move needs about 1/fade frames to vanish.
  const settle = lastStart - now + 2200
  return new Promise((resolve) => setTimeout(resolve, settle))
}
