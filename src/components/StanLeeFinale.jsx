import { useEffect, useRef, useState } from 'react'
import { createTrophyScene, loadTrophy, TROPHY_BUILD_MS } from '../lib/trophyScene.js'
import stanLeeArt from '../assets/awards/stan-lee.webp'
import './StanLeeFinale.css'

const TITLE = 'STAN LEE AWARD'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function firstName(name) {
  return String(name ?? '').split(/\s+/)[0] || 'Unknown'
}

/**
 * The finale: the site goes dark — the same night behind the comic's cover —
 * and the trophy builds itself out of molten gold, then the title slams in
 * and the winner is congratulated by name.
 *
 * Stages, each one a class on the root so the CSS can choreograph:
 *   'dark'     the fade to black is under way
 *   'build'    rays up, the statue materialising
 *   'title'    the statue is whole; the title lands with a flash
 *   'finalists' the congratulations fades in
 */
/**
 * @param {{ season?: number, winner?: string, onBuild?: (seconds: number) => void }} props
 *   `onBuild` is called as the statue starts forming, with how long it takes.
 */
export default function StanLeeFinale({ season, winner, onBuild }) {
  const glRef = useRef(null)
  const fxRef = useRef(null)
  const [stage, setStage] = useState('dark')
  const [fallback, setFallback] = useState(false)

  useEffect(() => {
    let cancelled = false
    let scene = null
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    ;(async () => {
      let mesh = null
      try {
        // Already on its way — the reveal page starts the download on arrival.
        ;[mesh] = await Promise.all([loadTrophy(), wait(reduced ? 300 : 2200)])
      } catch {
        // No model, no 3D: the award art stands in below.
      }
      if (cancelled) return

      try {
        scene = mesh && createTrophyScene(glRef.current, fxRef.current, mesh, { plaqueName: winner })
      } catch {
        scene = null
      }
      if (!scene) setFallback(true)

      setStage('build')
      if (scene && !reduced) {
        onBuild?.(TROPHY_BUILD_MS / 1000)
        await scene.play()
      }
      else {
        scene?.showNow()
        await wait(reduced ? 200 : 1600)
      }
      if (cancelled) return

      setStage('title')
      await wait(reduced ? 200 : 2000)
      if (!cancelled) setStage('finalists')
    })()

    return () => {
      cancelled = true
      scene?.destroy()
    }
  }, [winner, onBuild])

  return (
    <div className={`fn-root is-${stage}`} role="dialog" aria-modal="true" aria-label="Stan Lee Award">
      <div className="fn-rays" aria-hidden="true" />
      <div className="fn-glow" aria-hidden="true" />
      <div className="fn-floor" aria-hidden="true" />

      <canvas className="fn-gl" ref={glRef} aria-hidden="true" />
      {fallback && <img className="fn-fallback" src={stanLeeArt} alt="" />}
      <canvas className="fn-fx" ref={fxRef} aria-hidden="true" />

      <div className="fn-flash" aria-hidden="true" />

      <h2 className="fn-title">
        <span className="fn-season">{season ?? ''}</span>
        <span className="fn-name" aria-label={TITLE}>
          {[...TITLE].map((char, index) => (
            <span
              key={index}
              className="fn-letter"
              aria-hidden="true"
              style={{ '--i': index }}
            >
              {char === ' ' ? ' ' : char}
            </span>
          ))}
        </span>
      </h2>

      <p className="fn-caption">Congratulations, {firstName(winner)}!</p>
    </div>
  )
}
