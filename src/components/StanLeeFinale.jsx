import { useEffect, useRef, useState } from 'react'
import { createTrophyScene, loadTrophy } from '../lib/trophyScene.js'
import { portraitFor } from '../lib/portraits.js'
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
 * and the two finalists step up either side of it.
 *
 * Stages, each one a class on the root so the CSS can choreograph:
 *   'dark'     the fade to black is under way
 *   'build'    rays up, the statue materialising
 *   'title'    the statue is whole; the title lands with a flash
 *   'finalists' the two left standing step in
 */
export default function StanLeeFinale({ season, finalists, onReplay }) {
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
        scene = mesh && createTrophyScene(glRef.current, fxRef.current, mesh)
      } catch {
        scene = null
      }
      if (!scene) setFallback(true)

      setStage('build')
      if (scene && !reduced) await scene.play()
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
  }, [])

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

      <div className="fn-finalists">
        {finalists.map((manager, index) => {
          const portrait = portraitFor(manager.name)
          return (
            <figure
              key={manager.id}
              className={`fn-finalist ${index === 0 ? 'is-left' : 'is-right'}`}
            >
              <div className="fn-halo" aria-hidden="true" />
              {portrait ? (
                <img className="fn-face" src={portrait} alt="" />
              ) : (
                <span className="fn-face" aria-hidden="true" />
              )}
              <figcaption className="fn-plate">{firstName(manager.name)}</figcaption>
            </figure>
          )
        })}
      </div>

      <p className="fn-caption">One of them takes it home.</p>

      <button type="button" className="fn-replay" onClick={onReplay}>
        Replay
      </button>
    </div>
  )
}
