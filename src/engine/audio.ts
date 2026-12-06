export type SynthPresetId =
  | 'ceramic_knock'
  | 'bronze_bell'
  | 'bridge_bell'
  | 'guard_alert'
  | 'player_call'

let audioCtx: AudioContext | null = null
const playCounts: Record<SynthPresetId, number> = {
  ceramic_knock: 0,
  bronze_bell: 0,
  bridge_bell: 0,
  guard_alert: 0,
  player_call: 0,
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext
  if (!Ctor) return null
  if (!audioCtx) {
    try {
      audioCtx = new Ctor()
    } catch {
      return null
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {})
  }
  return audioCtx
}

export function getSynthPlayCount(presetId: SynthPresetId): number {
  return playCounts[presetId]
}

export function resetSynthPlayCounts() {
  playCounts.ceramic_knock = 0
  playCounts.bronze_bell = 0
  playCounts.bridge_bell = 0
  playCounts.guard_alert = 0
  playCounts.player_call = 0
}

// L1 Primitive #11: Procedural Web Audio synthesized SFX with limiter protection
export function playPresetSynth(presetId: SynthPresetId): void {
  playCounts[presetId] += 1
  const ctx = getAudioContext()
  if (!ctx) return

  const now = ctx.currentTime
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.setValueAtTime(-12, now)
  limiter.ratio.setValueAtTime(12, now)
  limiter.connect(ctx.destination)

  if (presetId === 'player_call') {
    const voice = ctx.createOscillator()
    const gain = ctx.createGain()
    voice.type = 'triangle'
    voice.frequency.setValueAtTime(310, now)
    voice.frequency.exponentialRampToValueAtTime(220, now + 0.3)
    gain.gain.setValueAtTime(0.17, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32)
    voice.connect(gain)
    gain.connect(limiter)
    voice.start(now)
    voice.stop(now + 0.32)
    return
  }

  if (presetId === 'ceramic_knock') {
    const body = ctx.createOscillator()
    const bodyGain = ctx.createGain()
    body.type = 'triangle'
    body.frequency.setValueAtTime(540, now)
    body.frequency.exponentialRampToValueAtTime(290, now + 0.14)
    bodyGain.gain.setValueAtTime(0.32, now)
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19)
    body.connect(bodyGain)
    bodyGain.connect(limiter)
    body.start(now)
    body.stop(now + 0.2)

    const overtone = ctx.createOscillator()
    const overtoneGain = ctx.createGain()
    overtone.type = 'sine'
    overtone.frequency.setValueAtTime(1180, now)
    overtone.frequency.exponentialRampToValueAtTime(860, now + 0.08)
    overtoneGain.gain.setValueAtTime(0.18, now)
    overtoneGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1)
    overtone.connect(overtoneGain)
    overtoneGain.connect(limiter)
    overtone.start(now)
    overtone.stop(now + 0.11)
    return
  }

  if (presetId === 'bronze_bell' || presetId === 'bridge_bell') {
    const freqs =
      presetId === 'bridge_bell'
        ? ([659.25, 1318.5, 1975.5] as const)
        : ([784, 1568, 2349] as const)
    for (const [idx, freq] of freqs.entries()) {
      const amp = idx === 0 ? 0.22 : idx === 1 ? 0.11 : 0.06
      const dur = idx === 0 ? 0.55 : idx === 1 ? 0.42 : 0.28
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now)
      gain.gain.setValueAtTime(amp, now)
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur)
      osc.connect(gain)
      gain.connect(limiter)
      osc.start(now)
      osc.stop(now + dur + 0.02)
    }
    return
  }

  for (const offset of [0, 0.11]) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'square'
    osc.frequency.setValueAtTime(260, now + offset)
    osc.frequency.exponentialRampToValueAtTime(180, now + offset + 0.07)
    gain.gain.setValueAtTime(0.12, now + offset)
    gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.08)
    osc.connect(gain)
    gain.connect(limiter)
    osc.start(now + offset)
    osc.stop(now + offset + 0.09)
  }
}
