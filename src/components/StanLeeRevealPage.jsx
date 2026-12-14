import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLeague } from '../hooks/useEspn.js'
import { portraitFor } from '../lib/portraits.js'
import { disposeDust, snap } from '../lib/dust.js'
import { loadTrophy } from '../lib/trophyScene.js'
import StanLeeFinale from './StanLeeFinale.jsx'
import './comic.css'
import './PollPage.css'
import './StanLeePollPage.css'
import './StanLeeRevealPage.css'

/**
 * Placeholder finalists while the screen is being built. Once it's ready these
 * come from the award votes — the two managers with the most.
 */
const FINALISTS = ['Josh Hartless', 'Daniel Dixon']

/** Time between one card starting to dust and the next, in ms. */
const SNAP_GAP_MS = 2000

function firstName(name) {
  return String(name ?? '').split(/\s+/)[0] || 'Unknown'
}

function initials(name) {
  return String(name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('')
}

const isFinalist = (name) =>
  FINALISTS.some((finalist) => finalist.toLowerCase() === String(name).toLowerCase())

function shuffle(list) {
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export default function StanLeeRevealPage() {
  const { data, error, refresh } = useLeague()
  const managers = useMemo(
    () =>
      (data?.managers ?? [])
        .filter((manager) => manager.teamId != null)
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name)),
    [data],
  )

  // 'ready' → 'snapping' → 'remain' → 'finale'. `run` remounts the wall on a replay, which
  // is what puts the dusted cards back.
  const [phase, setPhase] = useState('ready')
  const [run, setRun] = useState(0)
  const [dusted, setDusted] = useState(() => new Set())
  const cards = useRef(new Map())
  const cancelled = useRef(false)

  useEffect(() => {
    cancelled.current = false
    // The trophy is a couple of megabytes; start on it while the snap plays.
    loadTrophy().catch(() => {})
    return () => {
      cancelled.current = true
      disposeDust()
    }
  }, [])

  const start = useCallback(async () => {
    setPhase('snapping')
    // It's a show from here: take the whole screen if the browser allows.
    document.documentElement.requestFullscreen?.().catch(() => {})
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const victims = shuffle(managers.filter((manager) => !isFinalist(manager.name)))

    for (const manager of victims) {
      if (cancelled.current) return
      const card = cards.current.get(manager.id)
      const markDusted = () => setDusted((current) => new Set(current).add(manager.id))
      if (!card) continue
      if (reduced) {
        card.style.visibility = 'hidden'
        markDusted()
        await wait(700)
      } else {
        snap(card, { onHidden: markDusted })
        await wait(SNAP_GAP_MS)
      }
    }

    if (cancelled.current) return
    await wait(reduced ? 0 : 1200)
    if (cancelled.current) return
    setPhase('remain')
    await wait(reduced ? 600 : 2200)
    if (!cancelled.current) setPhase('finale')
  }, [managers])

  const replay = useCallback(() => {
    setDusted(new Set())
    setRun((value) => value + 1)
    setPhase('ready')
  }, [])

  return (
    <div className="page-shell is-poll is-stan-lee">
      <div className="page-inner">
        <header className="page-head">
          <div className="title-block">
            <h1 className="title">
              <span className="title-small">And the winner is</span> Stan Lee Award
            </h1>
          </div>
        </header>

        {error && (
          <div className="state state-error" role="alert">
            <p className="state-title">Couldn’t load the managers.</p>
            <p className="state-detail">{error.message}</p>
            <button type="button" className="retry" onClick={refresh}>
              Try again
            </button>
          </div>
        )}

        {managers.length > 0 && (
          <ul className="rv-wall" key={run}>
            {managers.map((manager) => {
              const portrait = portraitFor(manager.name)
              return (
                <li
                  key={manager.id}
                  className={`rv-slot${dusted.has(manager.id) ? ' is-dusted' : ''}`}
                >
                  <span className="rv-ghost" aria-hidden="true" />
                  <div
                    className="rv-card"
                    ref={(el) => {
                      if (el) cards.current.set(manager.id, el)
                      else cards.current.delete(manager.id)
                    }}
                  >
                    {portrait ? (
                      <img className="rv-face" src={portrait} alt="" />
                    ) : (
                      <span className="rv-face rv-face-empty" aria-hidden="true">
                        {initials(manager.name)}
                      </span>
                    )}
                    <span className="rv-name">{firstName(manager.name)}</span>
                  </div>
                  <span className="sr-only">
                    {manager.name}
                    {dusted.has(manager.id) ? ', gone' : ''}
                  </span>
                </li>
              )
            })}
          </ul>
        )}

        <div className="rv-actions" role="status">
          {phase === 'ready' && managers.length > 0 && (
            <button type="button" className="pp-submit rv-snap" onClick={start}>
              Snap
            </button>
          )}
          {(phase === 'remain' || phase === 'finale') && (
            <p className="rv-remain">Two remain.</p>
          )}
        </div>
      </div>

      {phase === 'finale' && (
        <StanLeeFinale
          season={data?.season}
          finalists={managers.filter((manager) => isFinalist(manager.name))}
          onReplay={replay}
        />
      )}
    </div>
  )
}
