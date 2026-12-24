// Earshot game rules. Pure functions only: no DOM, no audio, no clock.
// Angles are degrees, 0 = straight ahead, clockwise positive (90 = right, 180 = behind).

export type SoundKind = 'steps' | 'reload' | 'door' | 'decoy' | 'moving';

export interface Round {
  index: number;          // 0-based
  kind: SoundKind;
  angle: number;          // where the enemy sound ends up (the answer)
  startAngle: number;     // for 'moving': where it starts; otherwise equal to angle
  gain: number;           // 0..1 loudness
  decoyAngle?: number;    // teammate position for 'decoy' rounds
  line: string;           // one-line intro shown before the sound
}

export interface RoundResult {
  error: number;          // degrees off, 0..180
  points: number;         // 0..1000
  flip: boolean;          // front/back confusion
  hitDecoy: boolean;      // clicked the teammate
  missed: boolean;        // no answer in time
}

export const ROUNDS = 10;
export const MAX_POINTS = 1000;

/** Small seeded PRNG (mulberry32) so every run can be replayed from its seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function norm(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Smallest angle between two directions, 0..180. */
export function angDiff(a: number, b: number): number {
  const d = Math.abs(norm(a) - norm(b));
  return d > 180 ? 360 - d : d;
}

/** Front/back mirror: the direction a listener confuses with this one most often. */
export function mirror(deg: number): number {
  return norm(180 - deg);
}

/** Angle of a point relative to the radar centre, with screen-up as "front". */
export function angleFromPoint(dx: number, dy: number): number {
  return norm((Math.atan2(dx, -dy) * 180) / Math.PI);
}

const PLAN: { kind: SoundKind; gain: number; line: string }[] = [
  { kind: 'steps', gain: 1.0, line: 'Footsteps. Somewhere close.' },
  { kind: 'steps', gain: 0.95, line: 'Again. Trust your ears.' },
  { kind: 'reload', gain: 0.9, line: 'Someone is reloading.' },
  { kind: 'steps', gain: 0.6, line: 'Quieter now.' },
  { kind: 'door', gain: 0.8, line: 'A door. Listen.' },
  { kind: 'steps', gain: 0.42, line: 'Barely there.' },
  { kind: 'decoy', gain: 0.85, line: 'Two sets of steps. The chime is your teammate. Find the enemy.' },
  { kind: 'decoy', gain: 0.55, line: 'Teammate again. Ignore the chime.' },
  { kind: 'reload', gain: 0.35, line: 'A quiet reload. Far off.' },
  { kind: 'moving', gain: 0.8, line: 'They are moving. Click where they stop.' },
];

/** Build a full run from a seed. Consecutive answers are kept at least 50° apart. */
export function makeRun(seed: number): Round[] {
  const r = rng(seed);
  const rounds: Round[] = [];
  let prev = -999;
  PLAN.forEach((p, index) => {
    let angle = 0;
    for (let tries = 0; tries < 50; tries++) {
      angle = Math.round(r() * 359);
      if (prev < -900 || angDiff(angle, prev) >= 50) break;
    }
    const round: Round = { index, kind: p.kind, angle, startAngle: angle, gain: p.gain, line: p.line };
    if (p.kind === 'decoy') {
      // teammate is 90..180 degrees away from the enemy
      const sep = 90 + Math.round(r() * 90);
      round.decoyAngle = norm(angle + (r() < 0.5 ? sep : -sep));
    }
    if (p.kind === 'moving') {
      const sweep = 60 + Math.round(r() * 60);
      round.startAngle = norm(angle + (r() < 0.5 ? sweep : -sweep));
    }
    rounds.push(round);
    prev = angle;
  });
  return rounds;
}

/** Score one answer. click is null when the player ran out of time. */
export function scoreRound(round: Round, click: number | null): RoundResult {
  if (click === null) {
    return { error: 180, points: 0, flip: false, hitDecoy: false, missed: true };
  }
  const error = Math.round(angDiff(round.angle, click));
  if (round.decoyAngle !== undefined && angDiff(round.decoyAngle, click) < error) {
    return { error, points: 0, flip: false, hitDecoy: true, missed: false };
  }
  let points = 0;
  if (error <= 5) points = MAX_POINTS;
  else if (error < 90) points = Math.round(MAX_POINTS * Math.pow(1 - (error - 5) / 85, 1.6));
  // Front/back confusion is the most common hearing error. Name it and give partial credit.
  const flip = error > 45 && angDiff(mirror(round.angle), click) <= 20;
  if (flip) points = Math.max(points, 250);
  return { error, points, flip, hitDecoy: false, missed: false };
}

export interface Rank { title: string; min: number; note: string }

export const RANKS: Rank[] = [
  { title: 'RADAR', min: 9000, note: 'Pro-level sound reads.' },
  { title: 'EARSHOT', min: 8000, note: 'You hear the fight before you see it.' },
  { title: 'TRACKER', min: 6500, note: 'Solid reads. Tighten the angles.' },
  { title: 'SOUND READER', min: 5000, note: 'You know the side. Now find the spot.' },
  { title: 'ROOKIE EARS', min: 3000, note: 'Turn your head less, listen more.' },
  { title: 'EARPLUGS IN', min: 0, note: 'Headset on? Try again.' },
];

export function rankFor(score: number): Rank {
  return RANKS.find((r) => score >= r.min) ?? RANKS[RANKS.length - 1];
}

export interface RunSummary {
  score: number;
  avgError: number;   // over answered rounds
  best: number;       // smallest error
  flips: number;
  decoysHit: number;
  missed: number;
}

export function summarise(results: RoundResult[]): RunSummary {
  const answered = results.filter((r) => !r.missed);
  const score = results.reduce((s, r) => s + r.points, 0);
  const avgError = answered.length ? Math.round(answered.reduce((s, r) => s + r.error, 0) / answered.length) : 180;
  const best = answered.length ? Math.min(...answered.map((r) => r.error)) : 180;
  return {
    score,
    avgError,
    best,
    flips: results.filter((r) => r.flip).length,
    decoysHit: results.filter((r) => r.hitDecoy).length,
    missed: results.length - answered.length,
  };
}

/** One coaching tip based on the run, shown on the results screen. */
export function tipFor(s: RunSummary): string {
  if (s.missed >= 3) return 'Click as soon as you have a read. A fast guess beats no call.';
  if (s.flips >= 2) return `You flipped front and back ${s.flips} times. Sounds behind you are duller and softer.`;
  if (s.decoysHit >= 1) return 'You clicked your teammate. Listen for the chime, then find the other set of steps.';
  if (s.avgError > 40) return 'Pick the side first (left or right), then narrow it down.';
  if (s.avgError > 20) return 'Good sides. Now split the difference between front and back.';
  return 'Sharp. Try it again and beat your best round.';
}

export function sanitiseTag(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
}
