import { type Quality } from './state';

const MUTE_KEY = 'whisperbrook.muted.v1';

class SoundEngine {
  private ctx?: AudioContext;
  private muted = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  isMuted() {
    return this.muted;
  }

  toggle() {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      // Ignore storage errors in restricted contexts.
    }
    if (!this.muted) this.click();
    return this.muted;
  }

  private context(): AudioContext | undefined {
    if (this.muted || typeof window === 'undefined') return undefined;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return undefined;
    if (!this.ctx) this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  private tone(freq: number, duration: number, type: OscillatorType, gainPeak: number, delay = 0, slideTo?: number) {
    const ctx = this.context();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click() {
    this.tone(520, 0.055, 'triangle', 0.06, 0, 660);
  }

  open() {
    this.tone(392, 0.08, 'triangle', 0.055, 0, 523);
    this.tone(587, 0.09, 'sine', 0.04, 0.045);
  }

  close() {
    this.tone(440, 0.07, 'triangle', 0.045, 0, 330);
  }

  work() {
    this.tone(220, 0.085, 'triangle', 0.075, 0, 140);
    this.tone(330, 0.05, 'sine', 0.035, 0.03);
  }

  seed() {
    this.tone(320, 0.05, 'sine', 0.045, 0, 460);
    this.tone(490, 0.055, 'triangle', 0.04, 0.04, 580);
  }

  water() {
    this.tone(420, 0.07, 'sine', 0.05, 0, 620);
    this.tone(560, 0.09, 'sine', 0.045, 0.055, 740);
  }

  sprinkler() {
    this.tone(520, 0.08, 'sine', 0.04, 0, 760);
    this.tone(680, 0.09, 'sine', 0.035, 0.05, 880);
    this.tone(780, 0.11, 'triangle', 0.03, 0.1, 980);
  }

  charge(tier: number) {
    const base = tier >= 2 ? 587 : 440;
    this.tone(base, 0.09, 'triangle', 0.055, 0, base * 1.25);
    this.tone(base * 1.5, 0.12, 'sine', 0.045, 0.045);
  }

  harvest(quality: Quality = 'normal') {
    this.tone(523, 0.07, 'triangle', 0.06, 0, 659);
    if (quality === 'silver') {
      this.tone(784, 0.12, 'sine', 0.055, 0.06);
    } else if (quality === 'gold') {
      this.tone(784, 0.09, 'sine', 0.06, 0.055);
      this.tone(1046, 0.18, 'triangle', 0.065, 0.115);
    }
  }

  coin() {
    this.tone(659, 0.08, 'triangle', 0.065, 0);
    this.tone(988, 0.16, 'sine', 0.06, 0.065);
  }

  clue() {
    this.tone(392, 0.12, 'sine', 0.06, 0);
    this.tone(440, 0.12, 'sine', 0.06, 0.09);
    this.tone(587, 0.24, 'triangle', 0.065, 0.18);
  }

  bite() {
    this.tone(523, 0.07, 'square', 0.045, 0, 784);
    this.tone(784, 0.11, 'triangle', 0.06, 0.065);
  }
}

export const sound = new SoundEngine();
