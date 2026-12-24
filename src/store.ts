// Booth leaderboard. Lives in this machine's localStorage: no server, no account, no Wi-Fi.
// The game and board.html (second monitor) talk through BroadcastChannel and storage events.

export interface Entry {
  tag: string;
  score: number;
  avgError: number;
  best: number;
  at: string; // ISO timestamp
}

export type LiveMsg =
  | { type: 'live'; state: 'attract' | 'playing' | 'results'; round?: number; score?: number }
  | { type: 'saved'; entry: Entry }
  | { type: 'cleared' };

const KEY = 'earshot.v1.scores';
const MAX = 500;

export function load(storage: Storage = localStorage): Entry[] {
  try {
    const raw = storage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Entry[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function save(entry: Entry, storage: Storage = localStorage): Entry[] {
  const list = [...load(storage), entry].slice(-MAX);
  try { storage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ }
  return list;
}

export function clear(storage: Storage = localStorage): void {
  try { storage.removeItem(KEY); } catch { /* ignore */ }
}

export function sameDay(iso: string, now: Date): boolean {
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

export function top(list: Entry[], n: number, now?: Date): Entry[] {
  return list
    .filter((e) => (now ? sameDay(e.at, now) : true))
    .sort((a, b) => b.score - a.score || a.avgError - b.avgError || a.at.localeCompare(b.at))
    .slice(0, n);
}

/** Where a score would place today (1-based). */
export function placeToday(list: Entry[], score: number, now: Date): number {
  return list.filter((e) => sameDay(e.at, now) && e.score > score).length + 1;
}

export function channel(): BroadcastChannel | null {
  try { return new BroadcastChannel('earshot'); } catch { return null; }
}
