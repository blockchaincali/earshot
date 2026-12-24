import './style.css';
import { AudioEngine } from './audio';
import {
  ROUNDS, angleFromPoint, makeRun, mirror, rankFor, sanitiseTag, scoreRound, summarise, tipFor,
  type Round, type RoundResult, type RunSummary,
} from './game';
import { channel, clear, load, placeToday, save, top, type LiveMsg } from './store';

type State = 'attract' | 'check' | 'intro' | 'listen' | 'answer' | 'reveal' | 'results';

const ANSWER_SECONDS = 8;
const IDLE_RESET_MS = 20000;
const params = new URLSearchParams(location.search);
const BOT = params.has('bot'); // automated play for testing and recording

const canvas = document.getElementById('radar') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const hud = $('hud');
const dotsEl = $('dots');
const scoreEl = $('score');
const prompt = $('prompt');
const sub = $('sub');
const panel = $('panel');

const audio = new AudioEngine();
const bc = channel();

let state: State = 'attract';
let run: Round[] = [];
let results: RoundResult[] = [];
let clicks: (number | null)[] = [];
let idx = 0;
let total = 0;
let hover: number | null = null;
let click: number | null = null;
let stateAt = performance.now();
let answerEnds = 0;
let lastInput = performance.now();
let missStreak = 0;
let revealResult: RoundResult | null = null;
let timers: number[] = [];
let clearArmedAt = 0;
let summary: RunSummary | null = null;
let listening = false;

// ---------- helpers ----------

function later(ms: number, fn: () => void): void {
  timers.push(window.setTimeout(fn, ms));
}
function cancelTimers(): void {
  timers.forEach(clearTimeout);
  timers = [];
}
function setState(s: State): void {
  state = s;
  stateAt = performance.now();
  document.body.dataset.state = s;
}
function post(msg: LiveMsg): void {
  try { bc?.postMessage(msg); } catch { /* ignore */ }
}

let typeToken = 0;
function type(el: HTMLElement, text: string, cps = 55): Promise<void> {
  const token = ++typeToken;
  el.textContent = '';
  el.classList.add('typing');
  return new Promise((resolve) => {
    let i = 0;
    const tick = () => {
      if (token !== typeToken) return resolve();
      el.textContent = text.slice(0, ++i);
      if (i < text.length) window.setTimeout(tick, 1000 / cps);
      else { el.classList.remove('typing'); resolve(); }
    };
    tick();
  });
}

function countUp(el: HTMLElement, to: number, ms: number): void {
  const from = Number(el.dataset.v ?? 0);
  const start = performance.now();
  const step = (now: number) => {
    const k = Math.min(1, (now - start) / ms);
    const v = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    el.textContent = v.toLocaleString('en-US');
    if (k < 1) requestAnimationFrame(step);
    else el.dataset.v = String(to);
  };
  requestAnimationFrame(step);
}

function renderDots(): void {
  dotsEl.innerHTML = '';
  for (let i = 0; i < ROUNDS; i++) {
    const d = document.createElement('span');
    const r = results[i];
    d.className = 'dot' + (i === idx && state !== 'results' ? ' now' : '');
    if (r) d.classList.add(r.points >= 700 ? 'good' : r.points >= 250 ? 'ok' : 'bad');
    dotsEl.appendChild(d);
  }
}

// ---------- screens ----------

function showAttract(): void {
  cancelTimers();
  setState('attract');
  hud.classList.add('hidden');
  const board = top(load(), 3, new Date());
  const rows = board.length
    ? board.map((e, i) => `<li><b>${i + 1}</b><span>${e.tag}</span><em>${e.score.toLocaleString('en-US')}</em></li>`).join('')
    : '<li class="empty">No scores yet today. Be the first.</li>';
  panel.innerHTML = `
    <div class="card title">
      <div class="logo"><span class="ring r1"></span><span class="ring r2"></span><span class="ear"></span></div>
      <h1>EARSHOT</h1>
      <p class="tag" id="tagline"></p>
      <div class="cta">Put on the headset · <b>Click anywhere</b> to start</div>
      <div class="mini"><h3>Today's best ears</h3><ol>${rows}</ol></div>
    </div>`;
  panel.classList.remove('hidden');
  prompt.textContent = '';
  sub.textContent = '';
  type($('tagline'), 'Find the enemy by sound. Ten calls, one minute.', 40);
  post({ type: 'live', state: 'attract' });
}

async function startRun(): Promise<void> {
  await audio.unlock();
  cancelTimers();
  run = makeRun((Date.now() ^ (Math.random() * 1e9)) >>> 0);
  results = [];
  clicks = [];
  idx = 0;
  total = 0;
  missStreak = 0;
  summary = null;
  scoreEl.dataset.v = '0';
  scoreEl.textContent = '0';
  panel.classList.add('hidden');
  hud.classList.remove('hidden');
  renderDots();
  setState('check');
  sub.textContent = '';
  type(prompt, 'Headset check. Hear how each side sounds.');
  const d = audio.calibrate();
  const order = ['lr-left', 'lr-right', 'lr-front', 'lr-back'];
  const words = ['Left.', 'Right.', 'In front: clear and bright.', 'Behind: duller.'];
  order.forEach((c, k) => later(100 + k * 900, () => {
    document.body.classList.remove(...order);
    document.body.classList.add(c);
    sub.textContent = words[k];
  }));
  later(d * 1000 + 300, () => { document.body.classList.remove(...order); sub.textContent = ''; nextRound(); });
}

function nextRound(): void {
  if (idx >= ROUNDS) return showResults();
  click = null;
  revealResult = null;
  renderDots();
  setState('intro');
  const round = run[idx];
  sub.textContent = `Call ${idx + 1} of ${ROUNDS}`;
  post({ type: 'live', state: 'playing', round: idx + 1, score: total });
  type(prompt, round.line, 60).then(() => {
    if (state !== 'intro') return;
    later(250, () => {
      setState('answer');
      listening = true;
      prompt.textContent = round.kind === 'moving' ? 'Listening… click where they stop.' : 'Listening… click when you know.';
      const dur = audio.playRound(round);
      answerEnds = performance.now() + dur * 1000 + ANSWER_SECONDS * 1000;
      later(dur * 1000, () => {
        listening = false;
        if (state !== 'answer') return;
        prompt.textContent = 'Where was it? Click the radar.';
        audio.blip('tick');
        if (BOT) later(500 + Math.random() * 700, () => answer(botGuess(round)));
        later(ANSWER_SECONDS * 1000, () => { if (state === 'answer' && click === null && run[idx] === round) answer(null); });
      });
    });
  });
}

function botGuess(r: Round): number {
  const noise = (Math.random() - 0.5) * 50;
  return (r.angle + noise + 360) % 360;
}

function answer(angle: number | null): void {
  if (state !== 'answer') return;
  click = angle;
  const round = run[idx];
  const res = scoreRound(round, angle);
  results[idx] = res;
  clicks[idx] = angle;
  revealResult = res;
  total += res.points;
  missStreak = res.missed ? missStreak + 1 : 0;
  setState('reveal');
  countUp(scoreEl, total, 700);
  renderDots();
  let line: string;
  if (res.missed) line = 'Too slow. The call was there.';
  else if (res.hitDecoy) line = 'That was your teammate.';
  else if (res.flip) line = `Front and back flipped. ${res.error}° off.`;
  else if (res.error <= 5) line = `Dead on. ${res.error}° off.`;
  else line = `${res.error}° off.`;
  prompt.textContent = line;
  sub.textContent = `+${res.points}`;
  audio.blip(res.points >= 700 ? 'good' : res.points >= 250 ? 'ok' : 'bad');
  if (missStreak >= 3) { later(1500, showAttract); return; } // walked away mid-run
  const hold = res.flip || res.hitDecoy ? 2300 : 1700;
  later(hold, () => { idx++; nextRound(); });
}

function showResults(): void {
  setState('results');
  hud.classList.add('hidden');
  summary = summarise(results);
  const s = summary;
  const rank = rankFor(s.score);
  const place = placeToday(load(), s.score, new Date());
  renderDots();
  prompt.textContent = '';
  sub.textContent = '';
  audio.blip('end');
  panel.innerHTML = `
    <div class="card results">
      <div class="eyebrow">Your ears</div>
      <div class="big" id="final">0</div>
      <div class="rank">${rank.title}</div>
      <p class="note">${rank.note}</p>
      <div class="chips">
        <span><b>${s.avgError}°</b> average miss</span>
        <span><b>${s.best}°</b> best call</span>
        <span><b>${s.flips}</b> front/back flips</span>
      </div>
      <p class="tip">${tipFor(s)}</p>
      <div class="place">${place <= 10 ? `That's <b>#${place}</b> today. Leave your tag.` : 'Leave your tag on the board.'}</div>
      <div class="tagin" id="tagin"><span>A</span><span>A</span><span>A</span></div>
      <button id="save">Save · Enter</button>
    </div>`;
  panel.classList.remove('hidden');
  countUp($('final'), s.score, 1400);
  post({ type: 'live', state: 'results', score: s.score });
  initTagEntry();
  if (BOT) later(1800, () => commitTag('BOT'));
}

// ---------- tag entry ----------

let tagChars = ['A', 'A', 'A'];
let tagPos = 0;
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function initTagEntry(): void {
  tagChars = ['A', 'A', 'A'];
  tagPos = 0;
  drawTag();
  $('save').addEventListener('click', (e) => { e.stopPropagation(); commitTag(tagChars.join('')); });
}
function drawTag(): void {
  const el = document.getElementById('tagin');
  if (!el) return;
  el.innerHTML = tagChars.map((c, i) => `<span class="${i === tagPos ? 'on' : ''}">${c}</span>`).join('');
}
function shiftChar(dir: number): void {
  const i = ALPHA.indexOf(tagChars[tagPos]);
  tagChars[tagPos] = ALPHA[(i + dir + ALPHA.length) % ALPHA.length];
  drawTag();
}
function commitTag(raw: string): void {
  if (state !== 'results' || !summary) return;
  const tag = sanitiseTag(raw) || '???';
  const entry = { tag, score: summary.score, avgError: summary.avgError, best: summary.best, at: new Date().toISOString() };
  save(entry);
  post({ type: 'saved', entry });
  summary = null;
  const btn = document.getElementById('save');
  if (btn) { btn.textContent = 'Saved. Next player!'; btn.setAttribute('disabled', ''); }
  later(2200, showAttract);
}

// ---------- input ----------

function radarGeom() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const side = (state === 'attract' || state === 'results') && w > 900;
  const R = Math.min(side ? w * 0.6 : w, h) * (side ? 0.34 : 0.3);
  return { w, h, R, cx: side ? w * 0.31 : w / 2, cy: h / 2 - (side ? 0 : h * 0.025) };
}

function pointerAngle(e: PointerEvent): number {
  const { cx, cy } = radarGeom();
  const rect = canvas.getBoundingClientRect();
  return angleFromPoint(e.clientX - rect.left - cx, e.clientY - rect.top - cy);
}

window.addEventListener('pointermove', (e) => {
  lastInput = performance.now();
  if (state === 'answer') hover = pointerAngle(e);
});
window.addEventListener('pointerdown', (e) => {
  lastInput = performance.now();
  if (state === 'attract') { startRun(); return; }
  if (state === 'answer' && e.target === canvas && !(listening && run[idx]?.kind === 'moving')) { listening = false; audio.blip('lock'); answer(pointerAngle(e)); }
});
window.addEventListener('keydown', (e) => {
  lastInput = performance.now();
  const k = e.key;
  if (k === 'f' || k === 'F') {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.();
    return;
  }
  if (k === 'Escape') { showAttract(); return; }
  if (e.ctrlKey && e.shiftKey && (k === 'X' || k === 'x')) {
    const now = Date.now();
    if (now - clearArmedAt < 3000) { clear(); post({ type: 'cleared' }); showAttract(); clearArmedAt = 0; }
    else { clearArmedAt = now; sub.textContent = 'Press Ctrl+Shift+X again to clear today\'s board.'; }
    return;
  }
  if (state === 'attract' && (k === ' ' || k === 'Enter')) { startRun(); return; }
  if (state === 'results') {
    if (/^[a-z0-9]$/i.test(k)) { tagChars[tagPos] = k.toUpperCase(); tagPos = Math.min(2, tagPos + 1); drawTag(); }
    else if (k === 'ArrowUp') shiftChar(1);
    else if (k === 'ArrowDown') shiftChar(-1);
    else if (k === 'ArrowLeft') { tagPos = Math.max(0, tagPos - 1); drawTag(); }
    else if (k === 'ArrowRight') { tagPos = Math.min(2, tagPos + 1); drawTag(); }
    else if (k === 'Backspace') { tagPos = Math.max(0, tagPos - 1); tagChars[tagPos] = 'A'; drawTag(); }
    else if (k === 'Enter') commitTag(tagChars.join(''));
    if (k.startsWith('Arrow') || k === ' ') e.preventDefault();
  }
});
window.addEventListener('wheel', (e) => { if (state === 'results') shiftChar(e.deltaY > 0 ? -1 : 1); }, { passive: true });

// ---------- drawing ----------

const COL = { sky: '#5cc8ff', enemy: '#ff4d5e', amber: '#ffb547', mate: '#3ee6b0', ink: '#e8eef8', dim: 'rgba(160,180,210,' };

function resize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = canvas.clientWidth * dpr;
  canvas.height = canvas.clientHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [cx + Math.sin(a) * r, cy - Math.cos(a) * r];
}
function arcPath(cx: number, cy: number, r: number, from: number, to: number): void {
  let d = to - from;
  d = ((d % 360) + 540) % 360 - 180;
  const a0 = ((from - 90) * Math.PI) / 180;
  const a1 = ((from + d - 90) * Math.PI) / 180;
  ctx.beginPath();
  ctx.arc(cx, cy, r, a0, a1, d < 0);
}
function marker(x: number, y: number, color: string, size: number, glow = 18): void {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = glow;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size); ctx.lineTo(x + size, y); ctx.lineTo(x, y + size); ctx.lineTo(x - size, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
function label(text: string, x: number, y: number, color: string, size = 13, weight = 600): void {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function draw(now: number): void {
  const { w, h, R, cx, cy } = radarGeom();
  const t = (now - stateAt) / 1000;
  ctx.clearRect(0, 0, w, h);

  // backdrop
  const bg = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, Math.max(w, h) * 0.8);
  bg.addColorStop(0, '#0d1a2e');
  bg.addColorStop(1, '#04060b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // rings and spokes
  for (let i = 1; i <= 3; i++) {
    ctx.strokeStyle = COL.dim + (i === 3 ? '0.35)' : '0.14)');
    ctx.lineWidth = i === 3 ? 1.5 : 1;
    ctx.beginPath(); ctx.arc(cx, cy, (R * i) / 3, 0, Math.PI * 2); ctx.stroke();
  }
  for (let a = 0; a < 360; a += 30) {
    const [x0, y0] = polar(cx, cy, R * 0.96, a);
    const [x1, y1] = polar(cx, cy, R * (a % 90 === 0 ? 1.06 : 1.02), a);
    ctx.strokeStyle = COL.dim + (a % 90 === 0 ? '0.6)' : '0.3)');
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }
  const lab = R * 1.16;
  const on = (c: string) => document.body.classList.contains(c);
  label('FRONT', cx, cy - lab, on('lr-front') ? COL.sky : COL.dim + '0.75)', on('lr-front') ? 22 : 12, 800);
  label('BACK', cx, cy + lab, on('lr-back') ? COL.sky : COL.dim + '0.55)', on('lr-back') ? 22 : 12, 800);
  label('L', cx - lab, cy, document.body.classList.contains('lr-left') ? COL.sky : COL.dim + '0.55)', document.body.classList.contains('lr-left') ? 30 : 14, 800);
  label('R', cx + lab, cy, document.body.classList.contains('lr-right') ? COL.sky : COL.dim + '0.55)', document.body.classList.contains('lr-right') ? 30 : 14, 800);

  // sonar pulses: non-directional, so spectators see "listening" without a giveaway
  if (listening || state === 'attract' || state === 'check') {
    const speed = listening ? 1.1 : 0.35;
    for (let k = 0; k < 3; k++) {
      const p = ((now / 1000) * speed + k / 3) % 1;
      ctx.strokeStyle = `rgba(92,200,255,${(1 - p) * (listening ? 0.5 : 0.18)})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, 18 + p * R, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // answer countdown ring
  if (state === 'answer') {
    const left = listening ? 1 : Math.max(0, Math.min(1, (answerEnds - now) / (ANSWER_SECONDS * 1000)));
    ctx.strokeStyle = left < 0.34 ? COL.amber : COL.sky;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, R + 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left); ctx.stroke();
    if (hover !== null) {
      ctx.save();
      const [hx, hy] = polar(cx, cy, R, hover);
      const g = ctx.createLinearGradient(cx, cy, hx, hy);
      g.addColorStop(0, 'rgba(232,238,248,0)');
      g.addColorStop(1, 'rgba(232,238,248,0.85)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.fillStyle = 'rgba(232,238,248,0.07)';
      ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, ((hover - 6 - 90) * Math.PI) / 180, ((hover + 6 - 90) * Math.PI) / 180);
      ctx.closePath(); ctx.fill();
      const [px, py] = polar(cx, cy, R * 0.85, hover);
      ctx.strokeStyle = COL.ink; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, py, 9, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  }

  // reveal
  if (state === 'reveal' && revealResult) {
    const round = run[idx];
    const k = Math.min(1, t / 0.35);
    const rr = R * 0.85;
    if (round.kind === 'moving') {
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = 'rgba(255,77,94,0.55)';
      ctx.lineWidth = 2;
      arcPath(cx, cy, rr, round.startAngle, round.angle); ctx.stroke();
      ctx.setLineDash([]);
      const [sx, sy] = polar(cx, cy, rr, round.startAngle);
      ctx.fillStyle = 'rgba(255,77,94,0.5)';
      ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2); ctx.fill();
    }
    if (round.decoyAngle !== undefined) {
      const [dx, dy] = polar(cx, cy, rr, round.decoyAngle);
      marker(dx, dy, COL.mate, 8 * k, 12);
      label('TEAMMATE', dx, dy - 20, COL.mate, 11, 700);
    }
    if (click !== null) {
      ctx.strokeStyle = COL.amber;
      ctx.lineWidth = 3;
      ctx.globalAlpha = k;
      arcPath(cx, cy, rr, click, round.angle); ctx.stroke();
      ctx.globalAlpha = 1;
      const [px, py] = polar(cx, cy, rr, click);
      ctx.fillStyle = COL.ink;
      ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill();
      const mid = click + (((round.angle - click) % 360 + 540) % 360 - 180) / 2;
      const [lx, ly] = polar(cx, cy, rr + 26, mid);
      label(`${revealResult.error}°`, lx, ly, COL.amber, 16, 800);
    }
    if (revealResult.flip) {
      const [mx, my] = polar(cx, cy, rr, mirror(round.angle));
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = COL.dim + '0.6)';
      ctx.beginPath(); ctx.arc(mx, my, 10, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    const [ex, ey] = polar(cx, cy, rr, round.angle);
    marker(ex, ey, COL.enemy, 11 * (0.4 + 0.6 * k) + (1 - k) * 10, 26);
    // burst
    if (t < 0.6) {
      ctx.strokeStyle = `rgba(255,77,94,${0.8 * (1 - t / 0.6)})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(ex, ey, 10 + t * 70, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // results: every call on one radar, each on its own ring (call 1 inside, call 10 outside)
  if (state === 'results') {
    const k = Math.min(1, t / 1.2);
    results.forEach((res, i) => {
      if (i / ROUNDS > k) return;
      const round = run[i];
      const rr = R * (0.4 + (i / (ROUNDS - 1)) * 0.55);
      const c = clicks[i];
      if (c !== null && c !== undefined) {
        ctx.strokeStyle = res.points >= 700 ? COL.mate : res.points >= 250 ? COL.amber : COL.enemy;
        ctx.lineWidth = 2.5;
        arcPath(cx, cy, rr, c, round.angle); ctx.stroke();
        const [px, py] = polar(cx, cy, rr, c);
        ctx.fillStyle = COL.ink;
        ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill();
      }
      const [ex, ey] = polar(cx, cy, rr, round.angle);
      marker(ex, ey, COL.enemy, 5, 8);
    });
  }

  // attract: drifting ghost calls
  if (state === 'attract') {
    for (let i = 0; i < 4; i++) {
      const a = (now / 90 + i * 97) % 360;
      const p = ((now / 1000 + i * 0.7) % 3) / 3;
      const [x, y] = polar(cx, cy, R * (0.55 + i * 0.1), a);
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.7;
      marker(x, y, i % 3 === 2 ? COL.mate : COL.enemy, 6, 14);
      ctx.globalAlpha = 1;
    }
  }

  // listener in the middle
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#0b1424';
  ctx.strokeStyle = COL.sky;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = COL.sky;
  ctx.beginPath(); ctx.moveTo(0, -24); ctx.lineTo(6, -15); ctx.lineTo(-6, -15); ctx.closePath(); ctx.fill();
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(-15, 0, 5, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
  ctx.beginPath(); ctx.arc(15, 0, 5, -Math.PI * 0.5, Math.PI * 0.5); ctx.stroke();
  ctx.restore();

  // idle reset on results and after abandoned runs
  if (state === 'results' && now - Math.max(lastInput, stateAt) > IDLE_RESET_MS) {
    if (summary) commitTag('???'); else showAttract();
    lastInput = now;
  }

  requestAnimationFrame(draw);
}

resize();
showAttract();
requestAnimationFrame(draw);

// Expose a tiny hook for automated checks (no effect on play).
(window as unknown as { earshot: object }).earshot = {
  get state() { return state; },
  get total() { return total; },
  get round() { return idx; },
};
