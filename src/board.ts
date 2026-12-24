import './style.css';
import { channel, load, top, sameDay, type Entry, type LiveMsg } from './store';

const $ = (id: string) => document.getElementById(id)!;
let lastSavedAt = '';

function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

function render(): void {
  const all = load();
  const now = new Date();
  const today = all.filter((e) => sameDay(e.at, now));
  const best = top(all, 10, now);
  const list = $('top');
  list.innerHTML = best.length
    ? best.map((e, i) => `
        <li class="${e.at === lastSavedAt ? 'fresh' : ''}">
          <span class="pos">${i + 1}</span>
          <span class="who">${e.tag}</span>
          <span class="err">${e.avgError}° avg</span>
          <span class="pts">${fmt(e.score)}</span>
        </li>`).join('')
    : '<li class="empty">No scores yet today. The first player sets the bar.</li>';

  const sharp = [...today].sort((a, b) => a.avgError - b.avgError)[0];
  $('sharp').textContent = sharp ? `${sharp.avgError}°` : '–';
  $('sharpby').textContent = sharp ? `average miss · ${sharp.tag}` : '';
  const last: Entry | undefined = today[today.length - 1];
  $('last').textContent = last ? fmt(last.score) : '–';
  $('lastby').textContent = last ? last.tag : '';
  $('count').textContent = String(today.length);
  const ever = top(all, 1)[0];
  $('alltime').textContent = ever ? fmt(ever.score) : '–';
  $('alltimeby').textContent = ever ? ever.tag : '';
}

const bc = channel();
bc?.addEventListener('message', (ev: MessageEvent<LiveMsg>) => {
  const m = ev.data;
  const live = $('live');
  if (m.type === 'live') {
    if (m.state === 'playing') { live.textContent = `Now playing · call ${m.round} of 10 · ${fmt(m.score ?? 0)}`; live.className = 'live on'; }
    else if (m.state === 'results') { live.textContent = `Run finished · ${fmt(m.score ?? 0)}`; live.className = 'live on'; }
    else { live.textContent = 'Waiting for the next player'; live.className = 'live'; }
  }
  if (m.type === 'saved') { lastSavedAt = m.entry.at; render(); }
  if (m.type === 'cleared') render();
});
window.addEventListener('storage', render);
window.setInterval(render, 30000); // also rolls the board over at midnight
render();
