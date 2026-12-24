// Hand-built charts. Each function redraws one chart inside its element.
import { treemap as layout } from './math.js';

const SVG = 'http://www.w3.org/2000/svg';
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

// ---------- tooltip ----------
const tip = document.getElementById('tip');
export function showTip(x, y, title, rows) {
  tip.replaceChildren(h('p', { class: 'tip-title' }, title), ...rows.map((r) => h('p', { class: 'tip-row' },
    r.color ? Object.assign(h('i'), { style: `background:${r.color}` }) : null, h('b', {}, r.value), h('span', {}, r.name))));
  (document.querySelector('dialog[open]') ?? document.body).append(tip); // a dialog sits above everything outside it
  tip.hidden = false;
  const box = tip.getBoundingClientRect(), pad = 14;
  const left = x + pad + box.width > innerWidth - 8 ? x - pad - box.width : x + pad;
  const top = Math.min(Math.max(8, y - box.height - pad), innerHeight - box.height - 8);
  tip.style.transform = `translate(${Math.round(Math.max(8, left))}px, ${Math.round(top)}px)`;
}
export const hideTip = () => { tip.hidden = true; };
addEventListener('scroll', hideTip, { passive: true });

// ---------- axes ----------
export function niceTicks(min, max, count) {
  const span = max - min || Math.abs(max) || 1, raw = span / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw);
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return out;
}
const gutter = (ticks, fmt) => Math.round(Math.max(...ticks.map((v) => fmt(v).length)) * 8.4) + 14;
// Keeps every 1st, 2nd or 3rd date so the labels stay evenly spaced and never touch.
export function evenTicks(ticks, x, left, right, minGap) {
  if (ticks.length < 2) return ticks;
  const every = Math.ceil(minGap / Math.abs(x(ticks[1][0]) - x(ticks[0][0])));
  return ticks.filter(([t], i) => (ticks.length - 1 - i) % every === 0 && x(t) > left && x(t) < right);
}
const day = (o) => new Intl.DateTimeFormat('en-GB', o);
const F = { hour: day({ hour: '2-digit', minute: '2-digit' }), week: day({ weekday: 'short', day: 'numeric' }), date: day({ day: 'numeric', month: 'short' }), month: day({ month: 'short' }), full: day({ day: 'numeric', month: 'short', year: 'numeric' }), exact: day({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) };
export const timeLabel = (t, days) => (days <= 7 ? F.exact : F.full).format(t);

export function timeTicks(from, to, days) {
  const out = [], d = new Date(from);
  if (days <= 1) { d.setMinutes(0, 0, 0); while (d <= to) { if (d.getHours() % 4 === 0 && d >= from) out.push([+d, F.hour.format(d)]); d.setHours(d.getHours() + 1); } return out; }
  d.setHours(0, 0, 0, 0);
  if (days > 100) { d.setDate(1); while (d <= to) { if (d >= from) out.push([+d, d.getMonth() === 0 ? String(d.getFullYear()) : F.month.format(d)]); d.setMonth(d.getMonth() + 1); } return out; }
  const step = days <= 7 ? 1 : days <= 31 ? 5 : 14;
  for (let i = 0; d <= to; d.setDate(d.getDate() + 1)) if (d >= from && i++ % step === 0) out.push([+d, (days <= 7 ? F.week : F.date).format(d)]);
  return out;
}

// ---------- line and area chart ----------
// series: [{ name, line, color, width, area }], names are drawn at the line ends when `ends` is set.
export function lineChart(el, { times, days, series, height, fmt, axisFmt, label, area, marks, ends, zero, max, live, tickDays = days }) {
  const width = el.clientWidth;
  if (!width) return;
  const small = width < 560;
  const all = series.flatMap((x) => x.line);
  let lo = Math.min(...all), hi = max ?? Math.max(...all);
  if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const room = (hi - lo || Math.abs(hi) || 1) * 0.08;
  if (max === undefined) hi += marks ? room * 2.2 : room;
  lo -= marks ? room * 2.2 : room;
  const ticks = niceTicks(lo, hi, small ? 3 : 4);
  const pad = { l: gutter(ticks, axisFmt), r: ends && !small ? 108 : 14, t: 10, b: 34 };
  const x = (t) => pad.l + ((t - times[0]) / (times.at(-1) - times[0])) * (width - pad.l - pad.r);
  const y = (v) => pad.t + ((hi - v) / (hi - lo)) * (height - pad.t - pad.b);
  const root = s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label });

  for (const v of ticks) {
    root.append(s('line', { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), class: zero && v === 0 ? 'base' : 'grid' }),
      s('text', { x: pad.l - 10, y: y(v) + 5, class: 'tick', 'text-anchor': 'end' }, axisFmt(v)));
  }
  for (const [t, text] of evenTicks(timeTicks(times[0], times.at(-1), tickDays), x, pad.l + 14, width - pad.r - 14, 72)) root.append(s('text', { x: x(t), y: height - 8, class: 'tick', 'text-anchor': 'middle' }, text));

  const path = (line) => line.map((v, i) => `${i ? 'L' : 'M'}${x(times[i]).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  for (const one of series) {
    const d = path(one.line);
    if (area) root.append(s('path', { d: `${d}L${x(times.at(-1)).toFixed(1)} ${y(area === 'top' ? hi : lo)}L${x(times[0])} ${y(area === 'top' ? hi : lo)}Z`, fill: one.color, class: 'area' }));
    root.append(s('path', { d, stroke: one.color, 'stroke-width': one.width ?? 2, class: 'line', pathLength: 1 }));
  }
  if (marks) for (const kind of ['max', 'min']) {
    const line = series[0].line, i = line.indexOf(Math[kind](...line));
    const xx = x(times[i]), yy = y(line[i]);
    const anchor = xx < pad.l + 80 ? 'start' : xx > width - 110 ? 'end' : 'middle';
    root.append(s('circle', { cx: xx, cy: yy, r: 4.5, class: 'spot', fill: series[0].color }),
      s('text', { x: anchor === 'start' ? Math.max(xx - 4, pad.l) : anchor === 'end' ? Math.min(xx + 4, width - 4) : xx, y: kind === 'max' ? yy - 14 : yy + 26, class: 'mark', 'text-anchor': anchor }, `${kind === 'max' ? 'High' : 'Low'} ${fmt(line[i])}`));
  }
  if (ends && !small) { // names sit at the line ends, nudged apart only when they touch, with a leader
    const labels = series.map((one) => ({ one, at: y(one.line.at(-1)), y: y(one.line.at(-1)) })).sort((a, b) => a.y - b.y);
    for (let k = 1; k < labels.length; k++) labels[k].y = Math.max(labels[k].y, labels[k - 1].y + 40);
    const over = labels.at(-1).y + 16 - (height - pad.b); if (over > 0) labels.forEach((l) => { l.y -= over; });
    for (const l of labels) {
      const ex = x(times.at(-1));
      if (Math.abs(l.y - l.at) > 3) root.append(s('path', { d: `M${ex + 7} ${l.at}L${ex + 14} ${l.y}`, class: 'leader' }));
      root.append(s('text', { x: ex + 18, y: l.y - 2, class: 'end-name' }, l.one.name), s('text', { x: ex + 18, y: l.y + 16, class: 'end-value' }, fmt(l.one.line.at(-1))));
    }
  }
  for (const one of series) {
    const cx = x(times.at(-1)), cy = y(one.line.at(-1));
    if (live) root.append(s('circle', { cx, cy, r: 7, fill: one.color, class: 'pulse' }));
    root.append(s('circle', { cx, cy, r: 5, fill: one.color, class: 'spot' }));
  }

  const cross = s('line', { y1: pad.t, y2: height - pad.b, class: 'cross', visibility: 'hidden' });
  const dots = series.map((one) => s('circle', { r: 5.5, fill: one.color, class: 'spot', visibility: 'hidden' }));
  root.append(cross, ...dots);
  let index = times.length - 1;
  const point = (i, px, py) => {
    index = Math.max(0, Math.min(times.length - 1, i));
    const xx = x(times[index]), box = root.getBoundingClientRect();
    cross.setAttribute('x1', xx); cross.setAttribute('x2', xx); cross.setAttribute('visibility', 'visible');
    dots.forEach((dot, k) => { dot.setAttribute('cx', xx); dot.setAttribute('cy', y(series[k].line[index])); dot.setAttribute('visibility', 'visible'); });
    showTip(px ?? box.left + xx, py ?? box.top + y(series[0].line[index]), timeLabel(times[index], days),
      series.map((one) => ({ value: fmt(one.line[index]), name: one.name, color: series.length > 1 ? one.color : null })));
  };
  const leave = () => { hideTip(); [cross, ...dots].forEach((n) => n.setAttribute('visibility', 'hidden')); };
  el.onpointermove = el.onpointerdown = (e) => {
    const t = times[0] + ((e.clientX - root.getBoundingClientRect().left - pad.l) / (width - pad.l - pad.r)) * (times.at(-1) - times[0]);
    let i = times.findIndex((v) => v >= t);
    if (i < 0) i = times.length - 1; else if (i > 0 && t - times[i - 1] < times[i] - t) i--;
    point(i, e.clientX, e.clientY);
  };
  el.onpointerleave = el.onblur = leave;
  el.onfocus = () => { if (el.matches(':focus-visible')) point(index); };
  el.onkeydown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -10, PageDown: 10 }[e.key];
    if (step) { e.preventDefault(); point(index + step); } else if (e.key === 'Escape') leave();
  };
  el.tabIndex = 0;
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', `${label} Use the left and right arrow keys to read each value.`);
  el.replaceChildren(root);
}

// ---------- candles ----------
// Groups the same saved prices into open, high, low and close, counting back from the latest.
export function toCandles(times, line, size) {
  const out = [];
  for (let end = times.length - 1; end >= size; end -= size) {
    const from = end - size, part = line.slice(from, end + 1);
    out.unshift({ from: times[from], to: times[end], open: part[0], close: part.at(-1), high: Math.max(...part), low: Math.min(...part) });
  }
  return out;
}
export function candleChart(el, { candles, days, height, fmt, axisFmt, label }) {
  const width = el.clientWidth;
  if (!width || !candles.length) return;
  const small = width < 560;
  const top = Math.max(...candles.map((c) => c.high)), bottom = Math.min(...candles.map((c) => c.low)), room = (top - bottom || top || 1) * 0.08;
  const hi = top + room, lo = bottom - room, ticks = niceTicks(lo, hi, small ? 3 : 4), pad = { l: gutter(ticks, axisFmt), r: 14, t: 10, b: 34 };
  const t0 = candles[0].from, t1 = candles.at(-1).to;
  const x = (t) => pad.l + ((t - t0) / (t1 - t0)) * (width - pad.l - pad.r), y = (v) => pad.t + ((hi - v) / (hi - lo)) * (height - pad.t - pad.b);
  const root = s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label });
  for (const v of ticks) root.append(s('line', { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), class: 'grid' }), s('text', { x: pad.l - 10, y: y(v) + 5, class: 'tick', 'text-anchor': 'end' }, axisFmt(v)));
  for (const [t, text] of evenTicks(timeTicks(t0, t1, days), x, pad.l + 14, width - 30, 72)) root.append(s('text', { x: x(t), y: height - 8, class: 'tick', 'text-anchor': 'middle' }, text));
  const nodes = candles.map((c) => {
    const up = c.close >= c.open, mid = x((c.from + c.to) / 2), w = Math.max(2, Math.min(24, x(c.to) - x(c.from) - 2));
    const a = y(Math.max(c.open, c.close)), b = Math.max(a + 2, y(Math.min(c.open, c.close)));
    const g = s('g', { class: `candle ${up ? 'up' : 'down'}` }, s('line', { x1: mid, x2: mid, y1: y(c.high), y2: y(c.low) }), s('rect', { x: mid - w / 2, y: a, width: w, height: b - a, rx: Math.min(2, w / 4) }));
    root.append(g);
    return g;
  });
  let index = candles.length - 1;
  const point = (i, px, py) => {
    nodes[index]?.classList.remove('lit');
    index = Math.max(0, Math.min(candles.length - 1, i));
    nodes[index].classList.add('lit');
    const c = candles[index], box = root.getBoundingClientRect();
    showTip(px ?? box.left + x((c.from + c.to) / 2), py ?? box.top + y(c.high), `${timeLabel(c.from, days)} to ${timeLabel(c.to, days)}`,
      [{ value: fmt(c.close), name: 'at the end' }, { value: fmt(c.open), name: 'at the start' }, { value: fmt(c.high), name: 'highest' }, { value: fmt(c.low), name: 'lowest' }]);
  };
  const leave = () => { hideTip(); nodes[index]?.classList.remove('lit'); };
  el.onpointermove = el.onpointerdown = (e) => {
    const t = t0 + ((e.clientX - root.getBoundingClientRect().left - pad.l) / (width - pad.l - pad.r)) * (t1 - t0);
    const i = candles.findIndex((c) => t <= c.to);
    point(i < 0 ? candles.length - 1 : i, e.clientX, e.clientY);
  };
  el.onpointerleave = el.onblur = leave;
  el.onfocus = () => { if (el.matches(':focus-visible')) point(index); };
  el.onkeydown = (e) => { const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (step) { e.preventDefault(); point(index + step); } else if (e.key === 'Escape') leave(); };
  el.tabIndex = 0;
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', `${label} Use the left and right arrow keys to read each candle.`);
  el.replaceChildren(root);
}

// About a dozen evenly spaced readings from a chart, for people who prefer numbers.
export function figures(el, times, days, series, fmt) {
  const n = Math.min(13, times.length), picks = [...new Set(Array.from({ length: n }, (_, i) => Math.round((i * (times.length - 1)) / (n - 1))))].reverse();
  el.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'When'), series.map((x) => h('th', { scope: 'col' }, x.name)))),
    h('tbody', {}, picks.map((i) => h('tr', {}, h('th', { scope: 'row' }, timeLabel(times[i], days)), series.map((x) => h('td', {}, fmt(x.line[i]))))))));
}

// ---------- colour for up and down ----------
const hex = (v) => [1, 3, 5].map((i) => parseInt(v.trim().slice(i, i + 2), 16));
const token = (name, el = document.documentElement) => getComputedStyle(el).getPropertyValue(name);
const light = (rgb) => { const [r, g, b] = rgb.map((c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export function heat(pct, full, el) {
  const mid = hex(token('--tile-mid', el));
  if (pct === null) return { fill: `rgb(${mid})`, ink: token('--ink', el) };
  const pole = hex(token(pct >= 0 ? '--tile-up' : '--tile-down', el)), k = Math.min(1, Math.abs(pct) / full) ** 0.6;
  const rgb = mid.map((c, i) => Math.round(c + (pole[i] - c) * k)), L = light(rgb);
  return { fill: `rgb(${rgb})`, ink: 1.05 / (L + 0.05) >= 4.5 ? '#ffffff' : '#000000' }; // one of the two always reads clearly
}

// ---------- map of holdings ----------
export function holdingsMap(el, items, { full, onOpen, describe }) {
  const width = el.clientWidth, height = el.clientHeight, gap = 2;
  const least = Math.max(0.0035, 1800 / (width * height)); // anything smaller could not show its name
  const small = items.filter((d) => d.share < least), big = items.filter((d) => d.share >= least);
  if (small.length) big.push({ ticker: `${small.length} more`, value: small.reduce((t, d) => t + d.value, 0), pct: null, bundle: small });
  const old = new Map([...el.children].map((n) => [n.dataset.key, n]));
  const tiles = layout(big, width, height).map((t) => {
    const key = t.bundle ? 'small' : String(t.line), w = t.w - gap, hh = t.h - gap;
    const node = old.get(key) ?? h('button', { type: 'button', class: 'tile', 'data-key': key });
    const c = heat(t.pct, full), size = Math.max(15, Math.min(46, Math.sqrt(w * hh) / 5.2, w / (t.ticker.length * 0.78)));
    Object.assign(node.style, { transform: `translate(${t.x}px, ${t.y}px)`, width: `${w}px`, height: `${hh}px`, background: c.fill, color: c.ink });
    const d = describe(t), room = w > 92 && hh > 74, tight = w > 80 && hh > 50;
    const fits = w > t.ticker.length * 7.2 + 6 && hh > 22;
    node.replaceChildren(...[
      room && !t.bundle && hh > 120 ? logo(t, Math.min(44, hh / 5)) : null,
      fits || room ? Object.assign(h('b', { class: tight ? '' : 'narrow' }, t.ticker), { style: `font-size:${t.bundle ? 16 : tight ? size : 15}px` }) : null,
      room ? h('span', {}, d.value) : null,
      tight && fits && t.pct !== null ? h('span', { class: 'tile-pct' }, d.pct) : null,
    ].filter(Boolean));
    node.setAttribute('aria-label', d.label);
    node.onclick = () => (t.bundle ? document.getElementById('holdings').scrollIntoView() : onOpen(t.line));
    node.onpointermove = (e) => showTip(e.clientX, e.clientY, d.title, d.rows);
    node.onpointerleave = node.onblur = hideTip;
    node.onfocus = () => { if (node.matches(':focus-visible')) { const r = node.getBoundingClientRect(); showTip(r.left + r.width / 2, r.top + r.height / 2, d.title, d.rows); } };
    return node;
  });
  el.replaceChildren(...tiles);
}
const logoFiles = {}; // coin id -> picture address
export const addLogos = (files) => Object.assign(logoFiles, files);
export function logo(row, size) {
  const src = logoFiles[row.coinKey];
  const letter = () => Object.assign(h('span', { class: 'logo logo-none', 'aria-hidden': 'true' }, row.ticker[0]), { style: `width:${size}px;height:${size}px` });
  if (!src) return letter();
  const img = h('img', { src, alt: '', width: size, height: size, loading: 'lazy', class: 'logo' });
  img.onerror = () => img.replaceWith(letter());
  return img;
}

// ---------- what moved the total ----------
export function moverBars(el, items, { fmt, onOpen }) {
  const reach = Math.max(...items.map((d) => Math.abs(d.change)), 1e-12);
  const up = Math.max(0, ...items.map((d) => d.change)) / reach, down = Math.max(0, ...items.map((d) => -d.change)) / reach;
  el.style.setProperty('--zero', `${(down / (up + down || 1)) * 100}%`);
  el.style.setProperty('--room', `${Math.max(...items.map((d) => fmt(d.change).length)) * 9.4 + 12}px`);
  el.replaceChildren(...items.map((d) => {
    const share = (Math.abs(d.change) / reach / (up + down || 1)) * 100;
    const bar = h('i', { class: d.change >= 0 ? 'up' : 'down' });
    bar.style.width = `max(2px, ${share}%)`;
    const value = h('span', { class: 'bar-value' }, fmt(d.change));
    if (d.change >= 0) value.style.left = `calc(var(--zero) + ${share}% + 8px)`; else value.style.right = `calc(100% - var(--zero) + ${share}% + 8px)`;
    const inside = [h('span', { class: 'bar-name' }, d.name), h('span', { class: 'bar-plot' }, h('span', { class: 'bar-area' }, bar, value))];
    const row = d.line === undefined ? h('div', { class: 'bar' }, inside) : h('button', { type: 'button', class: 'bar', onclick: () => onOpen(d.line) }, inside);
    row.onpointermove = (e) => showTip(e.clientX, e.clientY, d.title, d.rows);
    row.onpointerleave = hideTip;
    return row;
  }));
}

// ---------- swings against gains ----------
export function swingChart(el, items, { height, onOpen, reference }) {
  const width = el.clientWidth;
  if (!width || !items.length) return;
  const small = width < 560, pad = { l: 6, r: 24, t: 20, b: 58 };
  const xs = items.map((d) => d.swing).concat(reference.swing), ys = items.map((d) => d.gain).concat(0);
  const x0 = Math.max(0, Math.min(...xs) - 14), x1 = Math.max(...xs) + 12, y0 = Math.max(-108, Math.min(...ys) - 14), y1 = Math.max(...ys) + 18;
  const x = (v) => pad.l + ((v - x0) / (x1 - x0)) * (width - pad.l - pad.r), y = (v) => pad.t + ((y1 - v) / (y1 - y0)) * (height - pad.t - pad.b);
  const top = Math.max(...items.map((d) => d.value)), r = (v) => Math.max(6, Math.sqrt(v / top) * (small ? 28 : 46));
  const root = s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Yearly price swing against yearly gain or loss for each holding. The same figures are listed for each coin when you open it.' });
  for (const v of niceTicks(y0, y1, 5)) root.append(s('line', { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), class: v === 0 ? 'base' : 'grid' }), s('text', { x: pad.l, y: y(v) - 6, class: 'tick' }, v === 0 ? 'No change' : `${v > 0 ? '+' : ''}${v}%`));
  for (const v of niceTicks(x0, x1, small ? 4 : 7)) if (x(v) > 40) root.append(s('text', { x: x(v), y: height - 30, class: 'tick', 'text-anchor': 'middle' }, `${v}%`));
  root.append(s('text', { x: width - pad.r, y: height - 6, class: 'tick', 'text-anchor': 'end' }, 'Yearly price swing (volatility)'));
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const boxes = sorted.map((d) => ({ l: x(d.swing) - r(d.value), r: x(d.swing) + r(d.value), t: y(d.gain) - r(d.value), b: y(d.gain) + r(d.value), d }));
  const nodes = new Map();
  for (const d of sorted) {
    const c = s('circle', { cx: x(d.swing), cy: y(d.gain), r: r(d.value), class: 'bubble' });
    nodes.set(d, c); root.append(c);
  }
  const placed = [], waiting = [];
  const hits = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
  const cover = (box, own) => boxes.reduce((t, o) => t + (o.d !== own && hits(o, box) ? (Math.min(o.r, box.r) - Math.max(o.l, box.l)) * (Math.min(o.b, box.b) - Math.max(o.t, box.t)) : 0), 0);
  const place = (d, strict) => {
    const cx = x(d.swing), cy = y(d.gain), rad = r(d.value), w = d.ticker.length * 10.5 + 2;
    const inside = rad * 1.75 > w;
    const spots = inside ? [[cx, cy + 6, 'middle']] : [[cx + rad + 6, cy + 6, 'start'], [cx - rad - 6, cy + 6, 'end'], [cx, cy - rad - 8, 'middle'], [cx, cy + rad + 18, 'middle']];
    const open = spots.map(([tx, ty, anchor]) => { const l = anchor === 'start' ? tx : anchor === 'end' ? tx - w : tx - w / 2; const box = { l, r: l + w, t: ty - 14, b: ty + 4 }; return { tx, ty, anchor, box, over: inside ? 0 : cover(box, d) }; })
      .filter((o) => o.box.l >= 0 && o.box.r <= width && o.box.t >= 0 && !placed.some((p) => hits(p, o.box)) && (!strict || o.over === 0))
      .sort((a, b) => a.over - b.over);
    if (!open.length) return false;
    placed.push(open[0].box);
    root.append(s('text', { x: open[0].tx, y: open[0].ty, 'text-anchor': open[0].anchor, class: inside ? 'bubble-in' : 'bubble-out' }, d.ticker));
    return true;
  };
  for (const d of sorted) if (!place(d, true)) waiting.push(d);
  for (const d of waiting) place(d, false);
  const nearest = (e) => {
    const box = root.getBoundingClientRect(), px = e.clientX - box.left, py = e.clientY - box.top;
    return sorted.map((d) => ({ d, gap: Math.hypot(x(d.swing) - px, y(d.gain) - py) - r(d.value) })).sort((a, b) => a.gap - b.gap)[0];
  };
  let lit = null;
  const light = (d) => { nodes.get(lit)?.classList.remove('lit'); lit = d; nodes.get(d)?.classList.add('lit'); };
  el.onpointermove = (e) => { const n = nearest(e); if (n.gap > 30) { light(null); return hideTip(); } light(n.d); showTip(e.clientX, e.clientY, n.d.title, n.d.rows); };
  el.onpointerleave = () => { light(null); hideTip(); };
  el.onclick = (e) => { const n = nearest(e); if (n.gap < 12) onOpen(n.d.line); };
  el.replaceChildren(root);
}

export function sparkline(line, up) {
  const w = 124, hh = 36, lo = Math.min(...line), hi = Math.max(...line);
  const step = Math.max(1, Math.floor(line.length / 60)), pts = line.filter((_, i) => i % step === 0 || i === line.length - 1);
  const d = pts.map((v, i) => `${i ? 'L' : 'M'}${(2 + (i / (pts.length - 1)) * (w - 4)).toFixed(1)} ${(hi === lo ? hh / 2 : 3 + ((hi - v) / (hi - lo)) * (hh - 6)).toFixed(1)}`).join('');
  return s('svg', { width: w, height: hh, viewBox: `0 0 ${w} ${hh}`, class: `spark ${up === null ? '' : up ? 'up' : 'down'}`, 'aria-hidden': 'true' }, s('path', { d }));
}
