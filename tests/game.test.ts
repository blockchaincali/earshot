import { describe, expect, it } from 'vitest';
import {
  ROUNDS, angDiff, angleFromPoint, makeRun, mirror, norm, rankFor, rng, sanitiseTag, scoreRound, summarise, tipFor,
  type Round,
} from '../src/game';
import { signedSpan } from '../src/audio';
import { load, placeToday, save, top, type Entry } from '../src/store';

const base: Round = { index: 0, kind: 'steps', angle: 90, startAngle: 90, gain: 1, line: '' };

describe('angles', () => {
  it('normalises into 0..360', () => {
    expect(norm(-10)).toBe(350);
    expect(norm(370)).toBe(10);
  });
  it('measures the short way round', () => {
    expect(angDiff(350, 10)).toBe(20);
    expect(angDiff(0, 180)).toBe(180);
    expect(angDiff(90, 90)).toBe(0);
  });
  it('mirrors front and back but keeps the side', () => {
    expect(mirror(30)).toBe(150);   // front-right <-> back-right
    expect(mirror(300)).toBe(240);  // front-left <-> back-left
    expect(mirror(90)).toBe(90);    // straight right stays right
  });
  it('reads radar clicks with screen-up as front', () => {
    expect(angleFromPoint(0, -10)).toBe(0);
    expect(angleFromPoint(10, 0)).toBe(90);
    expect(angleFromPoint(0, 10)).toBe(180);
    expect(angleFromPoint(-10, 0)).toBe(270);
  });
  it('rotates the short way for moving sounds', () => {
    expect(signedSpan(350, 20)).toBe(30);
    expect(signedSpan(20, 350)).toBe(-30);
  });
});

describe('runs', () => {
  it('is deterministic for a seed', () => {
    expect(makeRun(42)).toEqual(makeRun(42));
    expect(makeRun(42)).not.toEqual(makeRun(43));
  });
  it('has ten calls that ramp up and end with a moving enemy', () => {
    const run = makeRun(7);
    expect(run).toHaveLength(ROUNDS);
    expect(run[0].gain).toBeGreaterThan(run[5].gain);
    expect(run[9].kind).toBe('moving');
    expect(angDiff(run[9].startAngle, run[9].angle)).toBeGreaterThanOrEqual(60);
  });
  it('never repeats a direction straight away', () => {
    for (let seed = 1; seed < 200; seed++) {
      const run = makeRun(seed);
      for (let i = 1; i < run.length; i++) expect(angDiff(run[i].angle, run[i - 1].angle)).toBeGreaterThanOrEqual(50);
    }
  });
  it('keeps the teammate well away from the enemy', () => {
    for (let seed = 1; seed < 200; seed++) {
      for (const r of makeRun(seed).filter((x) => x.kind === 'decoy')) {
        expect(angDiff(r.angle, r.decoyAngle!)).toBeGreaterThanOrEqual(90);
      }
    }
  });
  it('rng stays in 0..1', () => {
    const r = rng(1);
    for (let i = 0; i < 1000; i++) { const v = r(); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); }
  });
});

describe('scoring', () => {
  it('gives full marks within 5 degrees', () => {
    expect(scoreRound(base, 94).points).toBe(1000);
  });
  it('falls off with error and hits zero at 120 degrees', () => {
    const a = scoreRound(base, 110).points;
    const b = scoreRound(base, 140).points;
    expect(a).toBeGreaterThan(b);
    expect(scoreRound(base, 215).points).toBe(0);
    expect(scoreRound(base, 180).points).toBeGreaterThan(0);
  });
  it('names a front/back flip and gives partial credit', () => {
    const r: Round = { ...base, angle: 30, startAngle: 30 };
    const res = scoreRound(r, 150);
    expect(res.flip).toBe(true);
    expect(res.points).toBe(400);
  });
  it('gives nothing for clicking the teammate', () => {
    const r: Round = { ...base, kind: 'decoy', angle: 0, startAngle: 0, decoyAngle: 180 };
    const res = scoreRound(r, 175);
    expect(res.hitDecoy).toBe(true);
    expect(res.points).toBe(0);
  });
  it('treats a timeout as a miss', () => {
    expect(scoreRound(base, null)).toMatchObject({ missed: true, points: 0 });
  });
});

describe('results', () => {
  it('summarises a run and picks a rank', () => {
    const results = [scoreRound(base, 90), scoreRound(base, 100), scoreRound(base, null)];
    const s = summarise(results);
    expect(s.missed).toBe(1);
    expect(s.best).toBe(0);
    expect(s.avgError).toBe(5);
    expect(rankFor(9500).title).toBe('RADAR');
    expect(rankFor(0).title).toBe('EARPLUGS IN');
    expect(tipFor({ ...s, missed: 3 })).toMatch(/fast guess/);
  });
  it('cleans tags to three letters or digits', () => {
    expect(sanitiseTag('a.b!c9')).toBe('ABC');
    expect(sanitiseTag('')).toBe('');
  });
});

describe('leaderboard', () => {
  class Mem implements Storage {
    m = new Map<string, string>();
    get length() { return this.m.size; }
    clear() { this.m.clear(); }
    getItem(k: string) { return this.m.get(k) ?? null; }
    key(i: number) { return [...this.m.keys()][i] ?? null; }
    removeItem(k: string) { this.m.delete(k); }
    setItem(k: string, v: string) { this.m.set(k, v); }
  }
  const now = new Date('2026-12-24T12:00:00');
  const e = (tag: string, score: number, at = '2026-12-24T10:00:00'): Entry => ({ tag, score, avgError: 10, best: 2, at });

  it('stores entries and ranks today only', () => {
    const s = new Mem();
    save(e('AAA', 5000), s);
    save(e('BBB', 8000), s);
    save(e('OLD', 9900, '2026-12-23T10:00:00'), s);
    expect(load(s)).toHaveLength(3);
    expect(top(load(s), 10, now).map((x) => x.tag)).toEqual(['BBB', 'AAA']);
    expect(top(load(s), 1)[0].tag).toBe('OLD');
    expect(placeToday(load(s), 6000, now)).toBe(2);
  });
  it('survives corrupt storage', () => {
    const s = new Mem();
    s.setItem('earshot.v1.scores', '{not json');
    expect(load(s)).toEqual([]);
  });
});
