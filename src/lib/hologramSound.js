/**
 * A hologram powering up, played as the Stan Lee trophy builds itself. Made
 * on the spot with Web Audio, no file: a recreation of a sci-fi "hologram
 * startup" effect, its parts squeezed to fit the statue's build.
 *
 * - **Whoosh:** a broad rush of air that sweeps up and peaks about a third of
 *   the way in, as the projection kicks on.
 * - **Hum:** a low electric buzz (a 23 Hz sawtooth, filtered), with a faint
 *   steady tone over it, held for the whole build.
 * - **Power-on:** a stuttering burst and a low thump as the statue completes.
 */

/** Overall level against the music: two thirds of where it was first set. */
const LEVEL = 0.67

/** White noise, made once per audio context. */
const noises = new WeakMap()

function noiseFor(context) {
  let buffer = noises.get(context)
  if (buffer) return buffer
  buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  noises.set(context, buffer)
  return buffer
}

function noise(context, start, stop) {
  const source = context.createBufferSource()
  source.buffer = noiseFor(context)
  source.loop = true
  source.start(start)
  source.stop(stop)
  return source
}

/**
 * Plays the effect into `destination`, starting now, for a build that takes
 * `seconds`; the power-on lands at `seconds`.
 */
export function playHologram(context, destination, seconds) {
  const now = context.currentTime
  const end = now + seconds
  const out = context.createGain()
  out.gain.value = LEVEL
  out.connect(destination)

  // Whoosh: noise through a band that sweeps up, swelling then settling.
  {
    const band = context.createBiquadFilter()
    band.type = 'bandpass'
    band.Q.value = 0.7
    band.frequency.setValueAtTime(300, now)
    band.frequency.exponentialRampToValueAtTime(4000, now + seconds * 0.35)
    band.frequency.exponentialRampToValueAtTime(2200, now + seconds * 0.7)
    const gain = context.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.32, now + seconds * 0.33)
    gain.gain.exponentialRampToValueAtTime(0.03, now + seconds * 0.65)
    gain.gain.exponentialRampToValueAtTime(0.0001, end)
    noise(context, now, end + 0.1).connect(band).connect(gain).connect(out)
  }

  // Hum: a low buzz with a slow flutter, and a faint tone riding on it.
  {
    const saw = context.createOscillator()
    saw.type = 'sawtooth'
    saw.frequency.value = 23.4
    const lowpass = context.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = 260
    const gain = context.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.07, now + seconds * 0.3)
    gain.gain.setValueAtTime(0.07, end)
    gain.gain.exponentialRampToValueAtTime(0.0001, end + 1.4)
    const flutter = context.createOscillator()
    flutter.frequency.value = 6
    const depth = context.createGain()
    depth.gain.value = 0.015
    flutter.connect(depth).connect(gain.gain)
    saw.connect(lowpass).connect(gain).connect(out)

    const tone = context.createOscillator()
    tone.type = 'sine'
    tone.frequency.value = 760
    const toneGain = context.createGain()
    toneGain.gain.setValueAtTime(0.0001, now)
    toneGain.gain.exponentialRampToValueAtTime(0.012, now + seconds * 0.4)
    toneGain.gain.setValueAtTime(0.012, end)
    toneGain.gain.exponentialRampToValueAtTime(0.0001, end + 0.8)
    tone.connect(toneGain).connect(out)

    for (const osc of [saw, flutter, tone]) {
      osc.start(now)
      osc.stop(end + 1.5)
    }
  }

  // Power-on: a stuttering burst of noise and a low thump as it locks in.
  {
    const band = context.createBiquadFilter()
    band.type = 'bandpass'
    band.Q.value = 0.5
    band.frequency.value = 3000
    const gain = context.createGain()
    gain.gain.setValueAtTime(0, end)
    for (let i = 0; i < 8; i++) {
      const at = end + i * 0.05
      const level = 0.2 * (1 - i / 9)
      gain.gain.setValueAtTime(level, at)
      gain.gain.setValueAtTime(0, at + 0.028)
    }
    noise(context, end, end + 0.5).connect(band).connect(gain).connect(out)

    const thump = context.createOscillator()
    thump.type = 'sine'
    thump.frequency.setValueAtTime(120, end)
    thump.frequency.exponentialRampToValueAtTime(45, end + 0.5)
    const thumpGain = context.createGain()
    thumpGain.gain.setValueAtTime(0.0001, end)
    thumpGain.gain.exponentialRampToValueAtTime(0.3, end + 0.01)
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, end + 0.8)
    thump.connect(thumpGain).connect(out)
    thump.start(end)
    thump.stop(end + 0.9)
  }
}
