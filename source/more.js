// The graphs at the bottom of the page. Each function redraws one graph inside its element.
import { h, s, showTip, hideTip, heat, niceTicks, timeTicks, evenTicks, timeLabel } from './charts.js';

const box = (width, height, label) => s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label });
const text = (x, y, words, anchor = 'middle', kind = 'tick') => s('text', { x, y, class: kind, 'text-anchor': anchor }, words);
const utc = (o) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' });
const LONG = utc({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), MONTH = utc({ month: 'short' }), MONTH_YEAR = utc({ month: 'long', year: 'numeric' });

// ---------- one square per day ----------
export function dayGrid(el, days, { pct, money, full = 8 }) {
  const width = el.clientWidth;
  if (!width) return;
  const list = width < 680 ? days.slice(-182) : days; // a phone shows the last six months, so squares stay big enough to touch
  const left = width < 680 ? 0 : 44, top = 26, monday = (d) => (new Date(d).getUTCDay() + 6) % 7;
  const lead = monday(list[0].date), weeks = Math.ceil((lead + list.length) / 7), pitch = Math.min(26, (width - left) / weeks), size = pitch - 3;
  const root = box(width, top + pitch * 7, `The portfolio's gain or loss on each of the past ${list.length} days, one square per day.`);
  if (left) [['Mon', 0], ['Wed', 2], ['Fri', 4], ['Sun', 6]].forEach(([d, r]) => root.append(text(0, top + r * pitch + size / 2 + 5, d, 'start')));
  let lastLabel = -Infinity;
  const cells = list.map((d, i) => {
    const at = lead + i, x = left + Math.floor(at / 7) * pitch, y = top + (at % 7) * pitch;
    if (d.date.endsWith('-01') && x - lastLabel > 40 && x < width - 26) { root.append(text(x, 14, MONTH.format(Date.parse(d.date)), 'start')); lastLabel = x; }
    const cell = s('rect', { x, y, width: size, height: size, rx: 3, fill: heat(d.pct, full, el).fill, class: 'day' });
    root.append(cell);
    return cell;
  });
  let lit;
  const light = (cell) => { lit?.classList.remove('lit'); lit = cell; cell?.classList.add('lit'); };
  root.onpointermove = (e) => {
    const b = root.getBoundingClientRect(), i = Math.floor((e.clientX - b.left - left) / pitch) * 7 + Math.floor((e.clientY - b.top - top) / pitch) - lead, d = list[i];
    if (!d || e.clientY - b.top < top) { light(); return hideTip(); }
    light(cells[i]);
    showTip(e.clientX, e.clientY, `${LONG.format(Date.parse(d.date))}${d.partial ? ', so far' : ''}`, [{ value: pct(d.pct), name: money(d.change) }]);
  };
  root.onpointerleave = () => { light(); hideTip(); };
  el.replaceChildren(root);
}

// ---------- one bar per month ----------
export const monthName = (m) => MONTH_YEAR.format(Date.parse(`${m.month}-01`)) + (m.partial ? ', so far' : '');
export function monthBars(el, months, { pct, money, height }) {
  const width = el.clientWidth;
  if (!width) return;
  const list = months.slice(width < 460 ? -7 : -12), pad = { t: 26, b: 56 }, slot = width / list.length, wide = Math.min(58, slot - 8);
  const hi = Math.max(0, ...list.map((m) => m.pct)), lo = Math.min(0, ...list.map((m) => m.pct));
  const y = (v) => pad.t + ((hi - v) / (hi - lo || 1)) * (height - pad.t - pad.b);
  const root = box(width, height, `Gain or loss in each month: ${list.map((m) => `${monthName(m)} ${pct(m.pct, 0)}`).join(', ')}.`);
  list.forEach((m, i) => {
    const up = m.pct >= 0, x = i * slot + (slot - wide) / 2, zero = y(0), end = y(m.pct), tall = Math.max(2, Math.abs(end - zero)), r = Math.min(4, tall), dir = up ? -1 : 1;
    const bar = s('path', { d: `M${x} ${zero}v${dir * (tall - r)}q0 ${dir * r} ${r} ${dir * r}h${wide - 2 * r}q${r} 0 ${r} ${-dir * r}v${-dir * (tall - r)}z`, fill: `var(--${up ? 'up' : 'down'})`, class: 'month' });
    const hit = s('rect', { x: i * slot, y: 0, width: slot, height, fill: 'transparent' });
    hit.onpointermove = (e) => { bar.classList.add('lit'); showTip(e.clientX, e.clientY, monthName(m), [{ value: pct(m.pct), name: money(m.change) }]); };
    hit.onpointerleave = () => { bar.classList.remove('lit'); hideTip(); };
    root.append(bar, text(x + wide / 2, up ? zero - tall - 8 : zero + tall + 19, pct(m.pct, 0), 'middle', 'mark'), text(x + wide / 2, height - 6, MONTH.format(Date.parse(`${m.month}-01`))), hit);
  });
  root.append(s('line', { x1: 0, x2: width, y1: y(0), y2: y(0), class: 'base' }));
  el.replaceChildren(root);
}

// ---------- how the mix changed, always adding up to 100% ----------
export function mixChart(el, times, series, { height }) {
  const width = el.clientWidth;
  if (!width) return;
  const pad = { l: 50, r: 4, t: 8, b: 34 }, n = times.length;
  const x = (t) => pad.l + ((t - times[0]) / (times[n - 1] - times[0])) * (width - pad.l - pad.r), y = (v) => pad.t + (1 - v / 100) * (height - pad.t - pad.b);
  const root = box(width, height, `Each coin's share of the total over the past year. Now: ${series.map((c) => `${c.name} ${c.line[n - 1].toFixed(0)}%`).join(', ')}.`);
  let base = new Array(n).fill(0);
  for (const c of series) {
    const over = base.map((v, i) => v + c.line[i]), go = (line, i) => `${x(times[i]).toFixed(1)} ${y(line[i]).toFixed(1)}`;
    const forward = times.map((_, i) => go(over, i)), back = times.map((_, i) => go(base, n - 1 - i));
    root.append(s('path', { d: `M${forward.join('L')}L${back.join('L')}Z`, fill: c.color, class: 'layer' }));
    base = over;
  }
  for (const v of [0, 25, 50, 75, 100]) root.append(text(pad.l - 10, y(v) + 5, `${v}%`, 'end'));
  for (const [t, words] of evenTicks(timeTicks(times[0], times[n - 1], 365), x, pad.l + 14, width - 18, 72)) root.append(text(x(t), height - 8, words));
  const cross = s('line', { y1: pad.t, y2: height - pad.b, class: 'mix-cross', visibility: 'hidden' });
  root.append(cross);
  root.onpointermove = (e) => {
    const px = e.clientX - root.getBoundingClientRect().left, i = Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / (width - pad.l - pad.r)) * (n - 1))));
    cross.setAttribute('x1', x(times[i])); cross.setAttribute('x2', x(times[i])); cross.setAttribute('visibility', 'visible');
    showTip(e.clientX, e.clientY, timeLabel(times[i], 365), [...series].reverse().map((c) => ({ value: `${c.line[i].toFixed(1)}%`, name: c.name, color: c.color })));
  };
  root.onpointerleave = () => { cross.setAttribute('visibility', 'hidden'); hideTip(); };
  el.replaceChildren(root);
}

// ---------- worth now, inside worth at the highest price ----------
export function peakBars(el, items, { money, onOpen }) {
  const most = Math.max(...items.map((d) => d.peak));
  el.replaceChildren(...items.map((d) => {
    const high = h('i', { class: 'high' }), now = h('i', { class: 'now' });
    high.style.width = `${Math.max(0.6, (d.peak / most) * 100)}%`; now.style.width = `max(3px, ${(d.value / most) * 100}%)`;
    return h('button', { type: 'button', class: 'peak', onclick: () => onOpen(d.line) },
      h('span', { class: 'peak-words' }, h('b', {}, d.ticker), h('span', {}, h('b', {}, money(d.peak)), ` then, ${money(d.value)} now`)),
      h('span', { class: 'peak-track' }, high, now));
  }));
}

// ---------- which coins move together ----------
export function togetherGrid(el, { names, grid }) {
  const tone = (v) => { const k = Math.round(Math.max(0, v) ** 1.6 * 100); return `background:color-mix(in srgb, var(--yellow) ${k}%, var(--wash));color:${k > 48 ? 'var(--black)' : 'var(--ink)'}`; };
  el.replaceChildren(h('table', { class: 'together' },
    h('thead', {}, h('tr', {}, h('td', {}), names.map((n) => h('th', { scope: 'col' }, n)))),
    h('tbody', {}, names.map((n, a) => h('tr', {}, h('th', { scope: 'row' }, n), names.map((other, b) => {
      if (a === b) return h('td', { class: 'same' });
      const cell = h('td', {}, String(Math.round(grid[a][b] * 100)));
      cell.style.cssText = tone(grid[a][b]);
      return cell;
    }))))));
}
