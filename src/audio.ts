// Earshot audio. Every sound is synthesised in code (no audio files) and placed
// around the listener with an HRTF panner, so on headphones it comes from a direction.

import type { Round } from './game';

const STEP_GAP = 0.42;

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private ui!: GainNode;
  private noise!: AudioBuffer;
  uiMuted = false;

  /** Must be called from a user gesture (click / key). */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      this.master.connect(comp).connect(this.ctx.destination);
      this.ui = this.ctx.createGain();
      this.ui.gain.value = 0.35;
      this.ui.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  get now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  /** A panner fixed (or automated) around the listener. Returns its input node. */
  private spatial(angle: number, gain: number): { input: GainNode; panner: PannerNode; pinna: BiquadFilterNode } {
    const ctx = this.ctx!;
    const panner = new PannerNode(ctx, {
      panningModel: 'HRTF',
      distanceModel: 'inverse',
      refDistance: 1,
      rolloffFactor: 0.3,
    });
    this.place(panner, angle, this.now);
    const input = ctx.createGain();
    input.gain.value = gain;
    const pinna = ctx.createBiquadFilter();
    pinna.type = 'lowpass';
    pinna.Q.value = 0.5;
    this.shade(pinna, angle, this.now);
    input.connect(pinna).connect(panner).connect(this.master);
    return { input, panner, pinna };
  }

  private place(panner: PannerNode, angle: number, t: number, radius = 1.4): void {
    const rad = (angle * Math.PI) / 180;
    const x = Math.sin(rad) * radius;
    const z = -Math.cos(rad) * radius;
    if (panner.positionX) {
      panner.positionX.setValueAtTime(x, t);
      panner.positionY.setValueAtTime(0, t);
      panner.positionZ.setValueAtTime(z, t);
    } else {
      (panner as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(x, 0, z);
    }
  }

  /** Sounds behind the head lose their highs. 0 = front (open), 180 = behind (dull). */
  private shade(filter: BiquadFilterNode, angle: number, t: number): void {
    const back = (1 - Math.cos((angle * Math.PI) / 180)) / 2; // 0 front .. 1 behind
    filter.frequency.setValueAtTime(18000 * Math.pow(1800 / 18000, back), t);
  }

  /** Filtered noise burst with an optional low thump. The building block of steps and clicks. */
  private hit(dest: AudioNode, t: number, o: { f: number; q: number; dur: number; g: number; thump?: number }): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = o.f;
    bp.Q.value = o.q;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(o.g, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(bp).connect(env).connect(dest);
    src.start(t, Math.random() * 0.5, o.dur + 0.05);
    if (o.thump) {
      const osc = ctx.createOscillator();
      osc.frequency.setValueAtTime(o.thump, t);
      osc.frequency.exponentialRampToValueAtTime(o.thump * 0.5, t + 0.09);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(o.g * 0.9, t + 0.005);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      osc.connect(og).connect(dest);
      osc.start(t);
      osc.stop(t + 0.15);
    }
  }

  private step(dest: AudioNode, t: number, heavy: boolean): void {
    const jitter = 1 + (Math.random() - 0.5) * 0.18;
    // heel then toe, a few milliseconds apart
    this.hit(dest, t, { f: (heavy ? 600 : 1100) * jitter, q: 0.6, dur: 0.09, g: heavy ? 0.9 : 0.5, thump: heavy ? 95 : undefined });
    this.hit(dest, t + 0.05, { f: (heavy ? 3500 : 5000) * jitter, q: 0.7, dur: 0.07, g: heavy ? 0.6 : 0.35 });
    this.hit(dest, t + 0.07, { f: 7500 * jitter, q: 0.9, dur: 0.04, g: heavy ? 0.35 : 0.2 }); // grit
  }

  private reload(dest: AudioNode, t: number): number {
    this.hit(dest, t, { f: 2400, q: 6, dur: 0.05, g: 0.8 });            // mag out
    this.hit(dest, t + 0.05, { f: 700, q: 3, dur: 0.08, g: 0.5 });
    this.hit(dest, t + 0.55, { f: 1900, q: 7, dur: 0.06, g: 0.9 });     // mag in
    this.hit(dest, t + 0.95, { f: 3200, q: 5, dur: 0.12, g: 0.7 });     // slide back
    this.hit(dest, t + 1.1, { f: 2800, q: 8, dur: 0.05, g: 1.0, thump: 180 }); // snap
    return 1.25;
  }

  private door(dest: AudioNode, t: number): number {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, t);
    osc.frequency.linearRampToValueAtTime(320, t + 0.5);
    osc.frequency.linearRampToValueAtTime(240, t + 0.95);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 23;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 18;
    lfo.connect(lfoGain).connect(osc.frequency);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1100;
    bp.Q.value = 4;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.5, t + 0.08);
    env.gain.setValueAtTime(0.5, t + 0.85);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);
    osc.connect(bp).connect(env).connect(dest);
    osc.start(t); lfo.start(t);
    osc.stop(t + 1.1); lfo.stop(t + 1.1);
    this.hit(dest, t + 1.0, { f: 300, q: 1, dur: 0.15, g: 0.8, thump: 70 }); // door hits the frame
    return 1.2;
  }

  private chime(dest: AudioNode, t: number): void {
    const ctx = this.ctx!;
    [988, 1319].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.35, t + i * 0.09 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.35);
      o.connect(g).connect(dest);
      o.start(t + i * 0.09);
      o.stop(t + i * 0.09 + 0.4);
    });
  }

  /** Play a round's sound. Resolves the number of seconds it lasts. */
  playRound(round: Round): number {
    if (!this.ctx) return 0;
    const t = this.now + 0.08;
    const enemy = this.spatial(round.startAngle, round.gain);
    switch (round.kind) {
      case 'steps': {
        for (let i = 0; i < 6; i++) this.step(enemy.input, t + i * STEP_GAP, true);
        return 6 * STEP_GAP + 0.2;
      }
      case 'reload':
        return this.reload(enemy.input, t) + 0.1;
      case 'door':
        return this.door(enemy.input, t) + 0.1;
      case 'decoy': {
        const mate = this.spatial(round.decoyAngle ?? 0, round.gain * 0.9);
        this.chime(mate.input, t);
        for (let i = 0; i < 4; i++) {
          this.step(mate.input, t + 0.45 + i * STEP_GAP, false);
          this.step(enemy.input, t + 0.66 + i * STEP_GAP, true);
        }
        return 0.66 + 4 * STEP_GAP + 0.2;
      }
      case 'moving': {
        const n = 7;
        const span = signedSpan(round.startAngle, round.angle);
        for (let i = 0; i < n; i++) {
          const at = t + i * STEP_GAP;
          const a = round.startAngle + (span * i) / (n - 1);
          this.place(enemy.panner, a, at);
          this.shade(enemy.pinna, a, at);
          this.step(enemy.input, at, true);
        }
        return n * STEP_GAP + 0.2;
      }
    }
  }

  /** Headphone check: two steps each on the left, right, in front and behind (0.9 s apart). */
  calibrate(): number {
    if (!this.ctx) return 0;
    const t = this.now + 0.1;
    [270, 90, 0, 180].forEach((a, k) => {
      const src = this.spatial(a, 0.9);
      this.step(src.input, t + k * 0.9, true);
      this.step(src.input, t + k * 0.9 + 0.32, true);
    });
    return 3.7;
  }

  /** Non-spatial interface sounds. */
  blip(kind: 'tick' | 'lock' | 'good' | 'ok' | 'bad' | 'end'): void {
    if (!this.ctx || this.uiMuted) return;
    const ctx = this.ctx;
    const t = this.now;
    const notes: Record<string, number[]> = {
      tick: [1200], lock: [660], good: [880, 1320], ok: [660, 880], bad: [300, 220], end: [523, 659, 784, 1047],
    };
    notes[kind].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = kind === 'bad' ? 'triangle' : 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      const s = t + i * 0.08;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(kind === 'tick' ? 0.15 : 0.4, s + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, s + (kind === 'tick' ? 0.05 : 0.25));
      o.connect(g).connect(this.ui);
      o.start(s);
      o.stop(s + 0.3);
    });
  }
}

/** Shortest signed rotation from a to b, in degrees (-180..180]. */
export function signedSpan(a: number, b: number): number {
  let d = (((b - a) % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}
