import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLeague } from '../hooks/useEspn.js'
import { portraitFor } from '../lib/portraits.js'
import { disposeDust, snap } from '../lib/dust.js'
import { loadTrophy } from '../lib/trophyScene.js'
import StanLeeFinale from './StanLeeFinale.jsx'
import musicUrl from '../assets/stan-lee-portals.mp3'
import { playHologram } from '../lib/hologramSound.js'
import './comic.css'
import './PollPage.css'
import './StanLeePollPage.css'
import './StanLeeRevealPage.css'

/**
 * Everyone who got a vote, most votes first. This is the count as of
 * 2026-12-14 with voting still open: once it closes, replace it with the final
 * count from the database (the query is in docs/poll.md).
 *
 * The managers dissolve from the bottom of this list up, and the top two are
 * the finalists left standing. Anyone in the league who isn't listed got no
 * votes, and they dissolve first, in a random order.
 */
const RANKING = ['Josh Hartless', 'Danny Stiles', 'Andrew Casazza']

/** How many are left standing for the finale. */
const FINALIST_COUNT = 2

/** Time between one card starting to dust and the next, in ms. */
const SNAP_GAP_MS = 3200

/**
 * The reveal after SHOW RESULTS: one slow cross fade, the button out and the
 * whole wall in together. Passed to the CSS as a custom property, so the two
 * can't disagree.
 */
const CROSSFADE_MS = 3000

/** How long the wall sits there, once it's in, before the first goes. */
const WALL_REST_MS = 1500

/** From SHOW RESULTS to the first dissolve. */
const WALL_HOLD_MS = CROSSFADE_MS + WALL_REST_MS

/** The two finalists gliding together to the middle, in ms. */
const GATHER_MS = 1600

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

/** A manager's place in RANKING (0 = most votes), or -1 if they aren't in it. */
const rankOf = (name) =>
  RANKING.findIndex((ranked) => ranked.toLowerCase() === String(name).toLowerCase())

const isFinalist = (name) => {
  const rank = rankOf(name)
  return rank >= 0 && rank < FINALIST_COUNT
}

function shuffle(list) {
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * Everyone but the finalists, in the order they dissolve: the no-votes first,
 * shuffled, then the rest last in the vote first.
 */
function dissolveOrder(managers) {
  const unranked = shuffle(managers.filter((manager) => rankOf(manager.name) < 0))
  const ranked = managers
    .filter((manager) => rankOf(manager.name) >= FINALIST_COUNT)
    .sort((a, b) => rankOf(b.name) - rankOf(a.name))
  return [...unranked, ...ranked]
}

/**
 * The finalists, alphabetically — not in vote order, so which side each one
 * stands on in the finale doesn't give the winner away.
 */
function finalistsOf(managers) {
  return managers.filter((manager) => isFinalist(manager.name))
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Slides the finalists' cards from wherever they are on the wall to its
 * middle, side by side. Transforms only, so the grid underneath doesn't
 * move. Returns where the pair's bottom edge ends up (viewport y), so the
 * line under them can follow.
 */
function gather(wall, cards, ms) {
  if (!wall || cards.length === 0) return null
  const area = wall.getBoundingClientRect()
  const centreX = area.left + area.width / 2
  const centreY = area.top + area.height / 2
  let bottom = centreY
  cards.forEach((card, index) => {
    const box = card.getBoundingClientRect()
    const spread = box.width * 0.6
    const side = cards.length === 1 ? 0 : index === 0 ? -1 : 1
    const dx = centreX + side * spread - (box.left + box.width / 2)
    const dy = centreY - (box.top + box.height / 2)
    card.style.transition = `transform ${ms}ms cubic-bezier(0.65, 0, 0.35, 1)`
    card.style.transform = `translate(${dx}px, ${dy}px)`
    bottom = Math.max(bottom, centreY + box.height / 2)
  })
  return bottom
}

/** The music: half the track's own volume, faded up from silence. */
const MUSIC_GAIN = 0.5
/** On the trophy screen the music eases down a little, over a few seconds. */
const MUSIC_FINALE_GAIN = 0.38
const MUSIC_EASE_S = 3
const MUSIC_FADE_IN_S = 7
/** Where the track should be when the trophy screen starts, in seconds. */
const MUSIC_AT_FINALE_S = 60

/**
 * Gets the music ready ahead of time. `music(startAt)` fades the track in
 * from `startAt` seconds. Without Web Audio it falls back to a plain <audio>
 * element, with no fade.
 */
function loadRevealAudio() {
  const Context = window.AudioContext || window.webkitAudioContext

  const track = new Audio(musicUrl)
  track.preload = 'auto'
  const seekAndPlay = (startAt) => {
    const go = () => {
      track.currentTime = startAt
      track.play().catch(() => {})
    }
    // Seeking before the file's length is known can be ignored, so wait for it.
    if (track.readyState >= 1) go()
    else track.addEventListener('loadedmetadata', go, { once: true })
  }

  if (!Context) {
    track.volume = MUSIC_GAIN
    return {
      music: seekAndPlay,
      hologram: () => {},
      ease: () => {
        track.volume = MUSIC_FINALE_GAIN
      },
      close: () => track.pause(),
    }
  }

  // On an iPhone, Web Audio counts as "ambient" sound by default, which the
  // silent switch mutes. Marking it as playback (like a video) makes it play
  // with the switch on. Safari 16.4+; elsewhere this does nothing.
  if (navigator.audioSession) {
    try {
      navigator.audioSession.type = 'playback'
    } catch {
      // Not allowed here: it just follows the switch.
    }
  }

  const context = new Context()

  // The music streams from its <audio> element but plays through the context,
  // so its volume can be faded smoothly (an element's own volume can't be set
  // at all on an iPhone).
  const musicGain = context.createGain()
  musicGain.gain.value = 0
  musicGain.connect(context.destination)
  context.createMediaElementSource(track).connect(musicGain)

  return {
    hologram(seconds) {
      playHologram(context, context.destination, seconds)
    },
    ease() {
      const now = context.currentTime
      musicGain.gain.cancelScheduledValues(now)
      musicGain.gain.setValueAtTime(musicGain.gain.value, now)
      musicGain.gain.linearRampToValueAtTime(MUSIC_FINALE_GAIN, now + MUSIC_EASE_S)
    },
    music(startAt) {
      // Browsers hold an audio context suspended until a click; this is one.
      context.resume().catch(() => {})
      const now = context.currentTime
      musicGain.gain.cancelScheduledValues(now)
      musicGain.gain.setValueAtTime(0, now)
      musicGain.gain.linearRampToValueAtTime(MUSIC_GAIN, now + MUSIC_FADE_IN_S)
      seekAndPlay(startAt)
    },
    close() {
      track.pause()
      context.close().catch(() => {})
    },
  }
}

/**
 * Keeps the screen from dimming or locking until `release()`. While the
 * music plays a phone stays awake on its own; once the track ends it would
 * go dark on the finale. The browser drops the lock when the tab is hidden,
 * so it's taken again on coming back.
 */
function keepAwake() {
  let lock = null
  let released = false
  const take = () => {
    if (released || document.visibilityState !== 'visible') return
    navigator.wakeLock
      ?.request('screen')
      .then((next) => {
        if (released) next.release().catch(() => {})
        else lock = next
      })
      .catch(() => {})
  }
  document.addEventListener('visibilitychange', take)
  take()
  return {
    release() {
      released = true
      document.removeEventListener('visibilitychange', take)
      lock?.release().catch(() => {})
    },
  }
}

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

  // 'ready' → 'snapping' → 'remain' → 'finale'.
  const [phase, setPhase] = useState('ready')
  const [dusted, setDusted] = useState(() => new Set())
  const cards = useRef(new Map())
  const wallRef = useRef(null)
  const actionsRef = useRef(null)
  const cancelled = useRef(false)
  // Loaded on arrival so the sound starts the instant SHOW RESULTS is pressed.
  const sound = useRef(null)
  const awake = useRef(null)

  useEffect(() => {
    cancelled.current = false
    sound.current = loadRevealAudio()
    // The trophy is a couple of megabytes; start on it while the wall plays.
    loadTrophy().catch(() => {})
    return () => {
      cancelled.current = true
      sound.current?.close()
      awake.current?.release()
      disposeDust()
    }
  }, [])

  // The trophy powering up like a hologram, under the music. Stable, so the
  // finale doesn't restart when this page re-renders.
  const playTrophySound = useCallback((seconds) => sound.current?.hologram(seconds), [])

  const start = useCallback(async () => {
    setPhase('snapping')
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const victims = dissolveOrder(managers)

    // Start the music on the click, so it plays through the reveal, and early
    // enough in the track that it reaches 1:00 just as the trophy screen
    // begins: the reveal and rest, one gap per manager, then the beats before
    // the finale (the same waits as below).
    const holdMs = reduced ? 600 : WALL_HOLD_MS
    const untilFinale = reduced
      ? (holdMs + victims.length * 700 + 0 + 0 + 600) / 1000
      : (holdMs + victims.length * SNAP_GAP_MS + 1200 + GATHER_MS + 2200) / 1000
    sound.current?.music(Math.max(0, MUSIC_AT_FINALE_S - untilFinale))
    // From here to the finale and after, the screen stays on.
    awake.current?.release()
    awake.current = keepAwake()

    // On a phone or tablet, take the whole screen if the browser allows. Not
    // on desktop: there the window stays as the viewer has it.
    if (window.matchMedia('(pointer: coarse)').matches) {
      document.documentElement.requestFullscreen?.().catch(() => {})
    }

    // The wall only mounts now: let it fade in, then rest, before the snap.
    await wait(holdMs)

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
    // The two left standing come together in the middle.
    const finalistCards = finalistsOf(managers)
      .map((manager) => cards.current.get(manager.id))
      .filter(Boolean)
    const pairBottom = gather(wallRef.current, finalistCards, reduced ? 0 : GATHER_MS)
    // "And the winner is…" goes just under the pair, wherever the wall's
    // middle is. On a phone the wall is four rows tall, so its usual place
    // below the wall would leave it near the bottom of the screen.
    const line = actionsRef.current
    if (line && pairBottom != null) {
      const gap = window.innerWidth > 560 ? 44 : 24
      line.style.transform = `translateY(${pairBottom + gap - line.getBoundingClientRect().top}px)`
    }
    await wait(reduced ? 0 : GATHER_MS)
    if (cancelled.current) return
    setPhase('remain')
    await wait(reduced ? 600 : 2200)
    if (cancelled.current) return
    sound.current?.ease()
    setPhase('finale')
  }, [managers])

  // Before the reveal the screen is a single button, and nothing else.
  if (phase === 'ready') {
    return (
      <div className="page-shell is-poll is-stan-lee rv-start">
        {error ? (
          <div className="state state-error" role="alert">
            <p className="state-title">Couldn’t load the managers.</p>
            <p className="state-detail">{error.message}</p>
            <button type="button" className="retry" onClick={refresh}>
              Try again
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="pp-submit rv-reveal"
            onClick={start}
            disabled={managers.length === 0}
          >
            Show results
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="page-shell is-poll is-stan-lee" style={{ '--crossfade': `${CROSSFADE_MS}ms` }}>
      {/* The button, fading out over the wall as it fades in. */}
      <div className="rv-start rv-start-out" aria-hidden="true">
        <span className="pp-submit rv-reveal">Show results</span>
      </div>

      <div className="page-inner rv-stage">
        {/* No visible heading: the wall is the whole screen. */}
        <h1 className="sr-only">Stan Lee Award</h1>

        {managers.length > 0 && (
          <ul className="rv-wall" ref={wallRef}>
            {managers.map((manager) => {
              const portrait = portraitFor(manager.name)
              return (
                <li
                  key={manager.id}
                  className={`rv-slot${dusted.has(manager.id) ? ' is-dusted' : ''}`}
                >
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

        <div className="rv-actions" role="status" ref={actionsRef}>
          {(phase === 'remain' || phase === 'finale') && (
            <p className="rv-remain">And the winner is…</p>
          )}
        </div>
      </div>

      {phase === 'finale' && (
        <StanLeeFinale
          season={data?.season}
          winner={RANKING[0]}
          onBuild={playTrophySound}
        />
      )}
    </div>
  )
}
