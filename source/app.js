import { RANGES, rangeOf, needsDaily, summarise, risk, warnings, coinPrices, converter, timeAxis, yearlySwing, pastYear, together } from './math.js';
import { h, lineChart, candleChart, toCandles, figures, holdingsMap, moverBars, swingChart, sparkline, logo, addLogos, heat, hideTip } from './charts.js';
import { dayGrid, monthBars, monthName, mixChart, peakBars, togetherGrid } from './more.js';
import { amountOf } from './holdings.js';
import { portfolio, find, readList, actions, files } from './engine.js';

const $ = (id) => document.getElementById(id);
const FIRST = ['usd', 'eur', 'gbp', 'btc']; // at the top of the currency list
const signs = {};
const currency = (code) => signs[code] ??= code === 'btc' ? { sign: '', digits: 4 } : (() => { // its sign, and the digits people write after the point
  const f = new Intl.NumberFormat('en-US', { style: 'currency', currency: code }), sign = f.formatToParts(1).find((p) => p.type === 'currency').value;
  return { sign: /[a-z]$/i.test(sign) ? `${sign}\u00a0` : sign, digits: Math.min(2, f.resolvedOptions().maximumFractionDigits) };
})();
const saved = (key, allowed, fallback) => (allowed.includes(localStorage.getItem(`portfolio-${key}`)) ? localStorage.getItem(`portfolio-${key}`) : fallback);
const state = {
  data: null,
  range: saved('range', RANGES.map((r) => r.key), '7d'),
  currency: 'usd', wanted: localStorage.getItem('portfolio-currency') ?? 'usd', // the wanted one is used once its rate is here
  style: saved('style', ['line', 'candles'], 'line'),
  sort: { by: 'value', dir: -1 },
  shown: 0,
};

const coinCount = (n) => `${n} ${n === 1 ? 'coin' : 'coins'}`;

// ---------- numbers ----------
const num = (v, o) => new Intl.NumberFormat('en-US', o).format(v);
const wrapSign = (v, text) => `${v < 0 ? '-' : ''}${currency(state.currency).sign}${text}${state.currency === 'btc' ? ' BTC' : ''}`;
function money(v) {
  const a = Math.abs(v);
  if (state.currency === 'btc') return wrapSign(v, a === 0 ? '0' : a >= 0.0001 ? num(a, { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : num(a, { maximumSignificantDigits: 2 }));
  const { sign, digits } = currency(state.currency), least = 10 ** -digits;
  if (a > 0 && a < least) return `${v < 0 ? '-' : ''}under ${sign}${least}`;
  return wrapSign(v, num(a, a >= 10000 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: digits, maximumFractionDigits: digits }));
}
const bare = (text) => text.replace(' BTC', '').replace(/^([+-]?)[A-Z]{3}\u00a0/, '$1'); // for tight spaces, the currency box says which it is
const tight = (v, plus = '') => { const text = bare(money(v)); return (v > 0 ? plus : '') + (text.length > 10 ? bare(wrapSign(v, num(Math.abs(v), { notation: 'compact', maximumSignificantDigits: 4 }))) : text); };
const signed = (v) => (v > 0 ? '+' : '') + money(v);
const axisMoney = (v) => (state.currency === 'btc' ? `${num(v, { maximumSignificantDigits: 3 })}` : wrapSign(v, num(Math.abs(v), Math.abs(v) >= 10000 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumSignificantDigits: 4 })));
const price = (v) => wrapSign(v, v >= 1000 ? num(v, { maximumFractionDigits: 0 }) : v >= 1 ? num(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : num(v, { minimumSignificantDigits: 1, maximumSignificantDigits: 4, maximumFractionDigits: 20 }));
const big = (v) => (v ? `$${num(v, { notation: 'compact', maximumFractionDigits: 1 })}` : 'Not reported');
const pct = (v, digits = 1) => (v === null || v === undefined ? 'No past price' : `${v > 0 ? '+' : ''}${num(v, { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`);
const commas = (units) => { const [w, f] = units.split('.'); return w.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f === undefined ? '' : `.${f}`); };
const tone = (v) => (v === null ? '' : v > 0.004 ? 'up' : v < -0.004 ? 'down' : '');
const move = (v, text) => h('span', { class: `move ${tone(v)}` }, tone(v) ? h('i', { 'aria-hidden': 'true' }) : null, text);
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayName = (t) => { const d = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400e3); return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d === -1 ? 'yesterday' : new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(t); };
const longDate = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));

// ---------- controls ----------
function picker(id, options, key, after) {
  const box = $(id);
  box.replaceChildren(...options.map((o) => h('button', { type: 'button', 'data-key': o.key, onclick: () => { state[key] = o.key; localStorage.setItem(`portfolio-${key}`, o.key); after(); } }, o.label, o.extra ? h('small', {}) : null)));
}
const mark = (id, key) => { for (const b of $(id).children) b.setAttribute('aria-pressed', String(b.dataset.key === key)); };

let toastTimer;
function toast(text, action) {
  const box = $('toast');
  box.replaceChildren(h('span', {}, text), ...(action ? [h('button', { type: 'button', onclick: action.run }, action.label)] : []));
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, action ? 12000 : 6000);
}

// ---------- loading ----------
let polling;
async function load({ local = false, asked = false } = {}) {
  const button = $('refresh');
  button.disabled = true;
  document.body.classList.add('loading');
  const before = state.data?.pricesAt;
  try {
    const data = await portfolio({ local, skipped: !!localStorage.getItem('portfolio-skip-key') });
    addLogos(data.logos);
    state.data = data;
    render();
    clearTimeout(polling);
    if (data.sample) polling = setTimeout(load, 65e3); // CoinGecko was busy, so try again by itself
    if (asked && data.sample) return toast('CoinGecko is still busy. Real prices will load by themselves when it answers.');
    if (asked && data.key !== 'saved' && !data.trying) return $('key').elements.key.focus();
    if (asked) toast(data.error ? data.error : data.pricesAt !== before ? 'New prices are in.' : `Prices update once a day. You have the latest, from ${clock.format(data.pricesAt)} ${dayName(data.pricesAt)}.`);
    if (data.history.running) polling = setTimeout(() => load({ local: true }), 2000);
  } catch (e) {
    notice(e.message);
  } finally {
    button.disabled = false;
    document.body.classList.remove('loading');
  }
}
function notice(text) { $('notice').textContent = text || ''; $('notice').hidden = !text; }

// ---------- drawing ----------
const editing = () => !!document.querySelector('.units.dirty');
function render() {
  const { data } = state;
  document.body.classList.toggle('empty', !data?.pricesAt || !data.rows.length);
  document.body.classList.toggle('no-coins', !data?.rows.length);
  const looking = !!data?.sample, trying = !!data?.trying, noKey = !!data?.key && data.key !== 'saved', stuck = noKey && !looking && !trying;
  if (stuck) openKey(data.key); else if (!keyAsked) $('key-box').hidden = true;
  document.body.classList.toggle('no-key', stuck);
  document.body.classList.toggle('trying', trying);
  document.body.classList.toggle('looking', looking);
  $('key-change').textContent = noKey ? 'Add CoinGecko key' : 'Change CoinGecko key';
  if (noKey && !trying) data.error = ''; // the box above says what to do
  if (data?.pricesAt && !data.rows.length) { notice(data.error); document.title = 'Hodlfile'; return; }
  if (!data?.pricesAt) { notice(noKey ? '' : data?.error || 'No prices yet.'); return; }
  state.currency = state.wanted === 'btc' || data.rates[state.wanted] ? state.wanted : 'usd'; // never show one currency's sign on another's numbers
  drawCurrencies(data.rates);
  const sum = state.sum = summarise(data, state.range, state.currency);
  const waiting = needsDaily(sum.range) && lacksYear(data);
  notice(data.error || (data.history.running && data.history.done < data.history.total ? `Loading a year of past prices, coin ${data.history.done + 1} of ${data.history.total}. This happens once per coin.` : ''));
  document.body.classList.toggle('partial', waiting && data.history.running);

  mark('ranges', state.range); mark('styles', state.style);
  for (const b of $('ranges').children) { const v = b.dataset.key === state.range ? sum : summarise(data, b.dataset.key, state.currency); b.lastChild.textContent = pct(v.pct); b.lastChild.className = tone(v.pct); }

  countTo(sum.now);
  $('moved').replaceChildren(move(sum.change, `${money(Math.abs(sum.change))} ${sum.change >= 0 ? 'up' : 'down'}`), h('span', {}, `${pct(sum.pct)} in the past ${sum.range.words}`));
  if (looking) $('asof').textContent = `${coinCount(data.rows.length)}. Made-up sample prices.`;
  else $('asof').textContent = `${coinCount(data.rows.length)}. Last update: ${clock.format(data.pricesAt)} ${dayName(data.pricesAt)}.`;
  if (data.usage) $('usage').textContent = trying ? `${num(data.usage.month)} CoinGecko calls used by this tracker this month, without a key.` : `${num(data.usage.month)} CoinGecko calls used by this tracker this month, out of ${num(data.usage.limit)} free. One update a day uses about 2.`;
  document.title = `${money(sum.now)} | Hodlfile`;

  drawTape(sum); drawValue(sum); drawRecord(); drawMap(sum); drawMovers(sum); drawVersus(sum); drawRisk(); drawMore();
  if (!editing()) drawTable(sum);
  drawWarnings();
}

const lacksYear = (data) => data.rows.some((r) => r.coin && !data.coins[r.coin].daily && !data.coins[r.coin].own); // its past prices are still loading

const moneyName = new Intl.DisplayNames(['en'], { type: 'currency' });
function drawCurrencies(rates) {
  const box = $('currency'), rest = Object.keys(rates).filter((c) => !FIRST.includes(c)).sort(), all = [...FIRST.filter((c) => c === 'btc' || rates[c]), ...rest];
  if (box.dataset.has !== all.join()) {
    box.dataset.has = all.join();
    box.replaceChildren(...all.map((c) => h('option', { value: c }, `${c.toUpperCase()}, ${c === 'btc' ? 'Bitcoin' : moneyName.of(c.toUpperCase())}`)), ...(rest.length ? [] : [h('option', { disabled: '' }, 'More are on their way')]));
  }
  box.value = state.currency;
}
$('currency').addEventListener('change', (e) => { state.wanted = e.target.value; localStorage.setItem('portfolio-currency', state.wanted); render(); });

const still = matchMedia('(prefers-reduced-motion: reduce)');
function countTo(target) {
  const el = $('total'), from = state.shown || target * 0.94, start = performance.now(), key = state.currency;
  state.shown = target;
  const chars = money(target).length;
  el.classList.toggle('long', chars > 9 && chars < 12); el.classList.toggle('longer', chars > 11); el.style.setProperty('--chars', chars);
  if (still.matches || from === target || state.shownIn && state.shownIn !== key) { el.textContent = money(target); state.shownIn = key; return; }
  state.shownIn = key;
  const step = (now) => {
    if (state.shown !== target) return;
    const k = Math.min(1, (now - start) / 700), v = from + (target - from) * (1 - (1 - k) ** 4);
    el.textContent = money(k === 1 ? target : v);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function drawTape(sum) {
  const day = summarise(state.data, '24h', state.currency).rows.filter((r) => r.coin);
  const run = () => h('span', { class: 'tape-set' }, day.map((r) => h('span', { class: 'tape-item' }, h('b', {}, r.ticker), price(r.price), move(r.pct, pct(r.pct)))));
  const copy = run(); copy.setAttribute('aria-hidden', 'true');
  $('tape').replaceChildren(run(), copy);
}

const css = (name) => `var(${name})`;
function drawValue(sum) {
  const el = $('value-chart'), height = Math.max(280, Math.min(460, innerHeight * 0.46));
  const label = `Portfolio value over the past ${sum.range.words}, from ${money(sum.start)} to ${money(sum.now)}.`;
  const base = { days: sum.range.days, height, fmt: money, axisFmt: axisMoney, label };
  $('value-h').textContent = state.style === 'candles' ? `What today's units were worth, one candle per ${sum.range.candleWords}` : "What today's units were worth over time";
  if (state.style === 'candles') candleChart(el, { ...base, candles: toCandles(sum.axis, sum.total, sum.range.candle) });
  else lineChart(el, { ...base, times: sum.axis, series: [{ name: 'total value', line: sum.total, color: css('--yellow'), width: 3 }], area: true, marks: true, live: true });
  figures($('value-figures'), sum.axis, sum.range.days, [{ name: 'Total value', line: sum.total }], money);
}

const describe = (r) => ({
  value: money(r.value), pct: pct(r.pct),
  title: r.bundle ? 'Small coins' : `${r.ticker}, ${r.coin?.name ?? 'no price'}`,
  label: r.bundle ? `${r.bundle.length} small coins worth ${money(r.value)} together. Go to the table.` : `${r.ticker}, ${money(r.value)}, ${pct(r.pct)}. Open details.`,
  rows: r.bundle ? [{ value: money(r.value), name: 'together' }, { value: '', name: r.bundle.map((b) => b.ticker).join(', ') }]
    : [{ value: money(r.value), name: `${(r.share * 100).toFixed(1)}% of the total` }, { value: r.change === null ? 'No past price' : signed(r.change), name: `in the past ${state.sum.range.words}` }, { value: pct(r.pct), name: 'price change' }],
});
// What the total really was on each day the tracker was opened, whatever coins were held then.
function drawRecord() {
  const { data, currency: c } = state, days = c === 'btc' ? data.record.filter((d) => d.btc) : data.record, few = days.length < 2;
  $('record').hidden = data.sample;
  $('record-chart').hidden = $('record-more').hidden = few;
  $('record-note').textContent = !days.length && data.examples ? 'Put your own coins in, and your real total is saved here once a day.'
    : few ? 'Your real total is saved here once a day, starting today. Come back tomorrow and a line starts to grow.'
    : `Your total on each day you opened Hodlfile, since ${longDate(days[0].day)}. It includes coins you added or removed.`;
  if (data.sample || few) return;
  const times = days.map((d) => Date.parse(`${d.day}T12:00`)), span = (times.at(-1) - times[0]) / 86400e3;
  const line = days.map((d) => (c === 'btc' ? d.usd / d.btc : d.usd * data.rates[c])), series = [{ name: 'Your total', line, color: css('--you') }];
  lineChart($('record-chart'), { times, days: Math.max(8, span), tickDays: span, series, height: 300, fmt: money, axisFmt: axisMoney, area: true, label: `Your real total since ${longDate(days[0].day)}. It is ${money(line.at(-1))} now.` });
  figures($('record-figures'), times, Math.max(8, span), series, money);
}

function drawMap(sum) {
  $('map-chart').classList.toggle('few', sum.rows.length < 8); // a few coins don't need a huge map
  holdingsMap($('map-chart'), sum.rows, { full: sum.range.full, onOpen: openCoin, describe });
  const f = sum.range.full;
  $('map-scale').replaceChildren(h('span', {}, `Past ${sum.range.words}`), ...[-f, -f / 3, 0, f / 3, f].map((v, i) => { const c = heat(v, f); return Object.assign(h('b', {}, i === 0 ? `-${f}%` : i === 2 ? '0' : i === 4 ? `+${f}%` : ''), { style: `background:${c.fill};color:${c.ink}` }); }));
}

function drawMovers(sum) {
  const known = sum.rows.filter((r) => r.change !== null).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  const top = known.slice(0, 9).sort((a, b) => b.change - a.change).map((r) => ({ name: r.ticker, line: r.line, change: r.change, title: `${r.ticker}, ${r.coin.name}`, rows: describe(r).rows }));
  const rest = known.slice(9), change = rest.reduce((t, r) => t + r.change, 0);
  if (rest.length) top.push({ name: `${rest.length} others`, change, title: 'All other coins together', rows: [{ value: signed(change), name: `in the past ${sum.range.words}` }] });
  $('movers-h').textContent = `What moved the total in the past ${sum.range.words}`;
  moverBars($('movers-chart'), top, { fmt: (v) => bare(signed(v)), onOpen: openCoin });
}

function drawVersus(sum) {
  const series = [{ name: 'You', line: sum.growth.you, color: css('--you'), width: 3 }, { name: 'Bitcoin', line: sum.growth.bitcoin, color: css('--btc') }, { name: 'Ethereum', line: sum.growth.ethereum, color: css('--eth') }].filter((x) => x.line);
  $('versus-legend').replaceChildren(...series.map((x) => h('span', {}, Object.assign(h('i'), { style: `background:${x.color}` }), `${x.name} ${pct(x.line.at(-1))}`)));
  lineChart($('versus-chart'), { times: sum.axis, days: sum.range.days, series, height: 380, fmt: pct, axisFmt: (v) => `${v > 0 ? '+' : ''}${v}%`, zero: true, ends: true, label: `Change over the past ${sum.range.words}: ${series.map((x) => `${x.name} ${pct(x.line.at(-1))}`).join(', ')}.` });
  figures($('versus-figures'), sum.axis, sum.range.days, series, pct);
}

function drawRisk() {
  const r = risk(state.data);
  document.getElementById('risk').hidden = !r || lacksYear(state.data);
  if (document.getElementById('risk').hidden) return;
  const times = r.dates.map((d) => Date.parse(d)), drop = [{ name: 'below the highest point', line: r.depth, color: css('--down') }];
  lineChart($('drop-chart'), { times, days: 365, series: drop, height: 340, fmt: (v) => pct(v), axisFmt: (v) => `${v}%`, area: 'top', max: 0, label: `How far the portfolio sat below its highest point over the past year. The worst was ${pct(r.worst.depth)}.` });
  figures($('drop-figures'), times, 365, drop, pct);
  const top = state.sum.rows[0], five = state.sum.rows.slice(0, 5).reduce((t, x) => t + x.share, 0) * 100;
  const fact = (value, name) => h('div', {}, h('dt', {}, name), h('dd', {}, value));
  $('risk-facts').replaceChildren(
    fact(pct(r.worst.depth, 0), `Worst fall, from ${longDate(r.worst.from)} to ${longDate(r.worst.to)}`),
    fact(`${(top.share * 100).toFixed(0)}%`, `Held in ${top.ticker}. Your five biggest coins make up ${five.toFixed(0)}%`),
    fact(r.equalTo.toFixed(1), `How many equal holdings your ${state.data.rows.length} coins behave like`),
    fact(`${r.swing.toFixed(0)}%`, `Yearly price swing (volatility). Bitcoin's was ${r.btcSwing.toFixed(0)}%`),
    fact(`${r.beta.toFixed(2)}%`, 'Your average move when Bitcoin moves 1% in a day'),
  );
  const items = r.coins.filter((c) => c.value >= 20).map((c) => ({ ...c, title: c.ticker, rows: [{ value: pct(c.gain, 0), name: 'past year' }, { value: `${c.swing.toFixed(0)}%`, name: 'yearly swing' }, { value: `$${num(c.value, { maximumFractionDigits: 0 })}`, name: 'your holding' }] }));
  swingChart($('swing-chart'), items, { height: Math.max(420, Math.min(600, innerHeight * 0.62)), onOpen: openCoin, reference: { swing: r.btcSwing } });
}

// ---------- table ----------
const COLUMNS = [
  { key: 'ticker', label: 'Coin', get: (r) => r.ticker, text: true },
  { key: 'price', label: 'Price', get: (r) => r.price ?? -1 },
  { key: 'pct', label: () => rangeOf(state.range).label + ' change', get: (r) => r.pct ?? -1e9 },
  { key: 'change', label: () => rangeOf(state.range).label + ' gain', get: (r) => r.change ?? -1e9 },
  { key: 'spark', label: 'Trend' },
  { key: 'units', label: 'Units', get: (r) => r.units },
  { key: 'value', label: 'Worth', get: (r) => r.value },
];
const fromPeak = (r) => (r.coin?.ath ? (r.coin.price / r.coin.ath - 1) * 100 : null);

function drawTable(sum) {
  const { by, dir } = state.sort, col = COLUMNS.find((c) => c.key === by);
  const rows = [...sum.rows].sort((a, b) => { const x = col.get(a), y = col.get(b); return (col.text ? x.localeCompare(y) : x - y) * dir; });
  $('table').tHead.replaceChildren(h('tr', {}, COLUMNS.map((c) => {
    const label = typeof c.label === 'function' ? c.label() : c.label;
    return h('th', { scope: 'col', class: `c-${c.key}`, 'aria-sort': c.key === by ? (dir > 0 ? 'ascending' : 'descending') : null },
      c.get ? h('button', { type: 'button', onclick: () => { state.sort = { by: c.key, dir: c.key === by ? -dir : c.text ? 1 : -1 }; drawTable(state.sum); } }, label) : label);
  })));
  $('table').tBodies[0].replaceChildren(...rows.map(tableRow));
}

function tableRow(r) {
  const none = h('span', { class: 'none' }, 'None');
  const share = h('span', { class: 'share' }, h('i')); share.firstChild.style.width = `${Math.max(1, r.share * 100)}%`;
  return h('tr', { 'data-line': r.line },
    h('th', { scope: 'row', class: 'c-ticker' }, h('button', { type: 'button', class: 'coin-link', onclick: () => openCoin(r.line) }, logo(r, 36), h('span', {}, h('b', {}, r.ticker), h('small', {}, (r.coin?.own ? 'Your own price' : r.coin?.name) ?? (r.due ? 'Price on its way' : 'No price found'))))),
    h('td', { class: 'c-price' }, r.coin ? bare(price(r.price)) : none),
    h('td', { class: 'c-pct' }, r.pct === null ? none.cloneNode(true) : move(r.pct, pct(r.pct))),
    h('td', { class: 'c-change' }, r.change === null ? none.cloneNode(true) : tight(r.change, '+')),
    h('td', { class: 'c-spark' }, r.pct === null ? '' : sparkline(r.prices, r.pct === 0 ? null : r.pct > 0)),
    h('td', { class: 'c-units' }, unitsBox(r)),
    h('td', { class: 'c-value' }, h('b', {}, tight(r.value)), h('span', { class: 'share-line' }, share, `${(r.share * 100).toFixed(r.share < 0.001 ? 2 : 1)}%`)));
}

// Sets the full balance of a coin. Buying more goes through the form under the table.
function unitsBox(r) {
  const now = r.unitsText, shown = commas(now);
  const input = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', 'aria-label': `${r.ticker} full balance`, value: shown });
  const hint = h('span', { class: 'hint', role: 'status' });
  const save = h('button', { type: 'submit' }, 'Save'), cancel = h('button', { type: 'button', class: 'plain' }, 'Cancel');
  const form = h('form', { class: 'units' }, input, h('span', { class: 'units-extra' }, hint, save, cancel));
  const reset = () => { input.value = shown; form.classList.remove('dirty', 'bad'); hint.textContent = ''; };
  input.addEventListener('focus', () => input.select());
  input.addEventListener('input', () => {
    const typed = input.value.replace(/[,\s]/g, '');
    form.classList.toggle('dirty', typed !== now); form.classList.remove('bad');
    hint.textContent = /^(0+\.?0*|\.0+)$/.test(typed) ? `Removes ${r.ticker}` : typed !== now && amountOf(input.value) ? `Worth ${money(Number(amountOf(input.value)) * (r.price ?? 0))}` : '';
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { reset(); input.blur(); } });
  cancel.addEventListener('click', reset);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.classList.contains('dirty')) return;
    save.disabled = true;
    const done = await setBalance(r, now, input.value);
    save.disabled = false;
    if (done.error) { form.classList.add('bad'); hint.textContent = done.error; return; }
    form.classList.remove('dirty');
    await changed(r.line);
    if (done.removed) return toast(`${r.ticker} was removed. You had ${commas(done.from)}.`, { label: 'Undo', run: async () => {
      const back = await act('putBack', { ticker: r.ticker });
      if (back.error) return toast(back.error);
      await changed(r.line);
      toast(`${r.ticker} is back, with ${commas(done.from)} units.`);
    } });
    toast(`${r.ticker} is now ${commas(done.to)} units (was ${commas(done.from)}). Saved.`, { label: 'Undo', run: async () => {
      const back = await setBalance(r, done.to, done.from);
      if (back.error) return toast(back.error);
      await changed(r.line);
      toast(`${r.ticker} is back to ${commas(done.from)} units.`);
    } });
  });
  return form;
}
async function changed(line) {
  await load({ local: true });
  document.querySelector(`tr[data-line="${line}"]`)?.classList.add('just-saved');
}
const setBalance = (r, expected, input) => act('units', { line: r.line, ticker: r.ticker, expected, input });
// ---------- the CoinGecko key ----------
let keyAsked = false; // opened from the bottom of the page, to swap a key that works
function openKey(why) {
  $('key-h').textContent = why === 'missing' ? 'Add your free CoinGecko key' : why === 'refused' ? 'CoinGecko refused your key' : 'Change your CoinGecko key';
  $('key-why').textContent = why === 'missing' ? 'The prices come from CoinGecko. A key is free, and makes it quick and reliable.'
    : why === 'refused' ? 'It may have been deleted, or changed on their site. Paste in a new one to keep prices updating.'
    : 'The new key is checked first. If it works, it replaces the one you have now.';
  $('key-cancel').hidden = why !== 'saved' && !state.data?.sample && !state.data?.trying;
  $('key-skip').hidden = $('key-file').hidden = $('skip-note').hidden = !!state.data?.pricesAt; // only when there is nothing to look at yet
  $('key-box').hidden = false;
}
function closeKey() { keyAsked = false; $('key-box').hidden = true; $('key').reset(); $('key-said').textContent = ''; }
for (const id of ['key-change', 'key-now', 'key-try']) $(id).addEventListener('click', () => { keyAsked = true; openKey(state.data?.key ?? 'saved'); $('key-box').scrollIntoView({ block: 'start' }); $('key').elements.key.focus({ preventScroll: true }); });
$('key-skip').addEventListener('click', async (e) => {
  localStorage.setItem('portfolio-skip-key', '1');
  e.target.disabled = true; $('key-said').textContent = ''; e.target.textContent = 'Getting prices...';
  await load();
  e.target.disabled = false; e.target.textContent = 'Skip for now';
  closeKey();
  scrollTo({ top: 0 });
});
$('key-cancel').addEventListener('click', closeKey);
$('key').addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = e.target.elements.key, button = e.target.querySelector('[type=submit]'), said = $('key-said');
  if (!box.value.trim()) { said.textContent = 'Paste your key in the box first.'; return box.focus(); }
  button.disabled = true; said.textContent = 'Checking it with CoinGecko...';
  const done = await act('key', { key: box.value });
  button.disabled = false;
  if (done.error) { said.textContent = done.error; return box.focus(); }
  localStorage.removeItem('portfolio-skip-key');
  closeKey();
  scrollTo({ top: 0 });
  toast('Your key works and is saved.');
  await load();
});

async function act(what, body) { try { return await actions[what](body); } catch (e) { return { error: e.message }; } }

// ---------- add a coin ----------
const addForm = $('add'), results = $('add-results');
const say = (text) => results.replaceChildren(h('p', {}, text));
function addProblem() { // checked before searching, so a typo never costs a CoinGecko call
  const { q, amount } = addForm.elements, good = (v) => amountOf(v) !== null;
  if (!q.value.trim()) return [q, 'Type a coin name or ticker first.'];
  if (!good(amount.value)) return [amount, 'Type how many you bought, like 12.5.'];
  return null;
}
addForm.addEventListener('submit', (e) => { e.preventDefault(); findCoin(); });
async function findCoin(all = false) {
  const problem = addProblem();
  if (problem) { problem[0].focus(); return say(problem[1]); }
  const { q, amount } = addForm.elements, button = addForm.querySelector('[type=submit]');
  button.disabled = true;
  say(state.data?.trying ? 'Searching. Without a key this can take up to a minute.' : 'Searching...');
  try {
    const found = await find(q.value, all);
    addLogos(found.logos);
    if (!found.coins.length) return results.replaceChildren(h('p', {}, `CoinGecko has nothing called "${q.value.trim()}". Check the spelling, or add it with a price of your own.`), ownButton('Set my own price'));
    results.replaceChildren(h('p', {}, found.mine ? 'You already have this one, so it will be added on top:' : found.coins.length > 1 ? 'Which one is it?' : 'Is this the one?'), ...found.coins.map((c) => h('button', { type: 'button', class: 'found', onclick: () => addCoin(c) },
      logo({ coinKey: c.id, ticker: c.symbol }, 40),
      h('span', {}, h('b', {}, c.name), h('small', {}, c.have ? `You have ${commas(c.have)} ${c.symbol}. This makes it ${num(Number(c.have) + Number(amountOf(amount.value)), { maximumFractionDigits: 8 })}.` : `${c.symbol}, ${c.rank ? `number ${num(c.rank)} by size` : 'not ranked'}`)),
      h('span', { class: 'found-do' }, `${c.have ? 'Add to it' : 'Add'}`))), ...(found.mine ? [h('button', { type: 'button', class: 'ghost other', onclick: () => findCoin(true) }, 'Not this one? Search all coins')] : [ownButton('Not listed? Set my own price')]));
  } catch (e) { say(e.message); } finally { button.disabled = false; }
}
// For a coin CoinGecko doesn't list: the person types what one is worth.
const ownButton = (label) => h('button', { type: 'button', class: 'ghost other', onclick: ownPrice }, label);
function ownPrice() {
  const name = addForm.elements.q.value.trim(), go = h('button', { type: 'button', class: 'big' }, 'Add it');
  const field = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.25' });
  go.addEventListener('click', () => { if (amountOf(field.value.replace('$', ''))) return addCoin({ own: field.value }); toast('Type the price of one, like 0.25.'); field.focus(); });
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
  results.replaceChildren(h('p', {}, `Your own price for ${name}`), h('p', { class: 'note' }, 'It stays at this price until you change it. To do that, click the coin in the table.'), h('div', { class: 'own-fields' }, h('label', {}, 'Price of one, in US dollars', field), go));
  field.focus();
}
async function addCoin(c) {
  const problem = addProblem();
  if (problem) { problem[0].focus(); return toast(problem[1]); }
  results.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  const amount = addForm.elements.amount.value;
  const done = c.own ? await act('own', { name: addForm.elements.q.value, amount, price: c.own }) : await act('add', { id: c.id, amount });
  if (done.error) return say(done.error);
  addForm.reset();
  await load({ local: true });
  if (!state.sum?.rows.find((r) => r.line === done.line)?.coin) say(`Saved. Getting the price of ${done.name}...${state.data?.trying ? ' Without a key this can take up to a minute.' : ''}`);
  await load();
  results.replaceChildren();
  document.querySelector(`tr[data-line="${done.line}"]`)?.classList.add('just-saved');
  const row = state.sum.rows.find((r) => r.line === done.line), worth = row?.coin ? `, worth ${money(row.value)}` : '';
  toast(done.before ? `${done.ticker} is now ${commas(done.units)} units${worth} (was ${commas(done.before)}).` : `Added ${commas(done.units)} ${done.ticker}${worth}.`, { label: 'Undo', run: async () => {
    const at = { line: done.line, ticker: done.ticker, expected: done.units };
    const back = done.before ? await act('units', { ...at, input: done.before }) : await act('remove', at);
    if (back.error) return toast(back.error);
    await load({ local: true });
    toast(done.before ? `${done.ticker} is back to ${commas(done.before)} units.` : `${done.ticker} was removed.`);
  } });
}

// The window for a coin with your own price, where that price is changed.
function openOwn(r, box) {
  const fact = (name, value) => h('div', {}, h('dt', {}, name), h('dd', {}, value)), said = h('p', { class: 'note', role: 'status' });
  const field = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: plainPrice(r.coin.price) });
  const save = async (price) => { const done = await act('price', { ticker: r.ticker, price }); if (!done.error) { box.close(); await load({ local: true }); } return done; };
  box.replaceChildren(
    h('div', { class: 'coin-head' }, logo(r, 56), h('div', {}, h('h2', { id: 'coin-name' }, r.coin.name), h('p', {}, h('b', {}, price(r.price)))), h('button', { type: 'button', class: 'close', onclick: () => box.close() }, 'Close')),
    h('dl', { class: 'coin-facts' }, fact('Your units', commas(r.unitsText)), fact('Worth now', `${money(r.value)}, ${(r.share * 100).toFixed(1)}% of the total`), fact('You set this price on', longDate(r.coin.setAt))),
    h('form', { class: 'own-fields', onsubmit: async (e) => {
      e.preventDefault();
      const done = await save(field.value);
      if (done.error) { said.textContent = done.error; return field.focus(); }
      toast(`${r.ticker} is now $${done.to} each (was $${done.from}). Saved.`, { label: 'Undo', run: async () => { const back = await save(done.from); toast(back.error ?? `${r.ticker} is back to $${done.from} each.`); } });
    } }, h('label', {}, 'Price of one, in US dollars', field), h('button', { type: 'submit', class: 'big' }, 'Save price')), said);
  box.showModal();
}

function drawWarnings() {
  const list = warnings(state.data);
  $('warnings').hidden = !list.length;
  $('warnings').replaceChildren(...list.map((w) => h('li', {}, h('button', { type: 'button', onclick: () => openCoin(w.line) }, w.ticker), h('span', {}, h('b', {}, `${w.title}. `), w.text))));
}

// ---------- one coin ----------
function openCoin(line) {
  const { data, sum } = state, r = sum.rows.find((x) => x.line === line), box = $('coin');
  hideTip();
  if (!r?.coin) return toast(`CoinGecko has no price for ${r?.ticker ?? 'this coin'}.`);
  if (r.coin.own) return openOwn(r, box);
  const c = r.coin, usdValue = c.price * r.units, rate = sum.rows.length ? r.price / c.price : 1;
  const chart = h('div', { class: 'chart' });
  const fact = (name, value) => h('div', {}, h('dt', {}, name), h('dd', {}, value));
  const whole = data.coins[r.coinKey]?.daily?.filter((p) => p !== null);
  const facts = [
    fact('Your units', commas(r.unitsText)),
    fact('Worth now', `${money(r.value)}, ${(r.share * 100).toFixed(1)}% of the total`),
    c.ath && fact('Highest price ever', `${price(c.ath * rate)} on ${longDate(c.athDate)}`),
    c.ath && fact('Now, compared with that', pct(fromPeak(r), 0)),
    c.ath && fact('Your units at that price', money(c.ath * r.units * rate)),
    c.atl && fact('Lowest price ever', `${price(c.atl * rate)} on ${longDate(c.atlDate)}`),
    whole?.length > 30 && fact('Yearly price swing', `${yearlySwing(whole).toFixed(0)}%`),
    fact('Size among all coins', c.rank ? `Number ${num(c.rank)}, worth ${big(c.cap)}` : 'Not ranked'),
    fact('Traded in the past day', c.volume > 0 ? big(c.volume) : 'Nothing'),
    c.volume > 0 && fact('Your share of a day\'s trading', usdValue / c.volume < 0.0001 ? 'Under 0.01%' : `${(usdValue / c.volume * 100).toFixed(2)}%`),
    c.circulating > 0 && fact('Coins in circulation', `${num(c.circulating, { notation: 'compact', maximumFractionDigits: 1 })}${c.supply ? ` of ${num(c.supply, { notation: 'compact', maximumFractionDigits: 1 })}` : ''}`),
  ];
  box.replaceChildren(
    h('div', { class: 'coin-head' }, logo(r, 56), h('div', {}, h('h2', { id: 'coin-name' }, c.name), h('p', {}, h('b', {}, price(r.price)), r.pct === null ? null : move(r.pct, `${pct(r.pct)} in the past ${sum.range.words}`))), h('button', { type: 'button', class: 'close', onclick: () => box.close() }, 'Close')),
    r.pct === null ? h('p', { class: 'note' }, 'There is no price history for this coin.') : chart,
    h('dl', { class: 'coin-facts' }, facts.filter(Boolean)),
    h('p', {}, h('a', { href: `https://www.coingecko.com/en/coins/${encodeURIComponent(r.coinKey)}`, target: '_blank', rel: 'noreferrer' }, `Open ${c.name} on CoinGecko`)));
  box.querySelectorAll('p').forEach((p) => { if (!p.childNodes.length) p.remove(); });
  box.showModal();
  if (r.pct !== null) lineChart(chart, { times: sum.axis, days: sum.range.days, series: [{ name: r.ticker, line: r.prices, color: css(r.pct >= 0 ? '--up' : '--down'), width: 2.5 }], height: 260, fmt: price, axisFmt: price, area: true, label: `${c.name} price over the past ${sum.range.words}.` });
}
$('coin').addEventListener('click', (e) => { if (e.target === $('coin')) $('coin').close(); });
$('coin').addEventListener('close', hideTip);

// ---------- more graphs ----------
const MIX = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#77776f']; // checked for colour-blind readers on black
function drawMore() {
  $('more').hidden = $('risk').hidden; // both need the year of daily prices
  if ($('more').hidden) return;
  const sum = summarise(state.data, '1y', state.currency), y = pastYear(sum), phone = innerWidth < 760;
  const when = (iso) => longDate(iso).replace(/ \d{4}$/, ''), change = (v) => signed(v);
  dayGrid($('days-chart'), y.days, { pct, money: change });
  const fact = (value, name) => h('div', {}, h('dt', {}, name), h('dd', {}, value));
  $('days-facts').replaceChildren(
    fact(pct(y.best.pct), `Best day, ${when(y.best.date)}`), fact(pct(y.worst.pct), `Worst day, ${when(y.worst.date)}`),
    fact(`${Math.round((y.ups / y.days.length) * 100)}%`, `Of days went up, ${y.ups} out of ${y.days.length}`), fact(num(y.streak), 'Longest run of up days in a row'));

  const height = phone ? 300 : 360;
  monthBars($('months-chart'), y.months, { pct, money: change, height });
  $('months-figures').replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ['Month', 'Change', 'Gain or loss'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, [...y.months].reverse().map((m) => h('tr', {}, h('th', { scope: 'row' }, monthName(m)), h('td', {}, pct(m.pct)), h('td', {}, change(m.change)))))));

  const mix = y.mix.map((c, i) => ({ ...c, color: MIX[i] }));
  $('mix-legend').replaceChildren(...mix.map((c) => h('span', {}, Object.assign(h('i'), { style: `background:${c.color}` }), `${c.name} ${c.line.at(-1).toFixed(0)}%`)));
  mixChart($('mix-chart'), sum.axis, [...mix].reverse(), { height });
  figures($('mix-figures'), sum.axis, 365, mix, (v) => `${v.toFixed(1)}%`);

  const all = y.peaks.reduce((t, p) => t + p.peak, 0);
  $('peaks-note').textContent = `If every coin went back to its highest price at once, you'd have ${money(all)}. They never peaked together, so treat it as a fun number.`;
  peakBars($('peaks-chart'), y.peaks.slice(0, 8), { money, onOpen: openCoin });

  const t = together(state.data, phone ? 6 : 8);
  $('together-chart').parentElement.hidden = !t.most; // needs at least two coins
  if (t.most) $('together-note').textContent = `100 means two coins always move the same way, and 0 means no link. ${t.most.a} and ${t.most.b} are the closest pair at ${Math.round(t.most.v * 100)}.`;
  togetherGrid($('together-chart'), t);
  drawWhatIf();
}

const whatIf = $('whatif'), QUICK = [['2x', 2], ['5x', 5], ['10x', 10], ['Highest ever', null]];
state.whatIf = { line: null, times: 2 };
const whatIfCoin = () => state.sum.rows.find((r) => r.line === state.whatIf.line);
const plainPrice = (v) => num(v, { maximumSignificantDigits: 5, maximumFractionDigits: 20, useGrouping: false });
function drawWhatIf() {
  const rows = state.sum.rows.filter((r) => r.price > 0), { coin, price: field } = whatIf.elements;
  if (!rows.some((r) => r.line === state.whatIf.line)) state.whatIf = { line: rows[0].line, times: 2 };
  if (document.activeElement !== coin) coin.replaceChildren(...rows.map((r) => h('option', { value: r.line, selected: r.line === state.whatIf.line }, `${r.ticker}, now ${price(r.price)}`)));
  $('whatif-in').textContent = state.currency.toUpperCase();
  const r = whatIfCoin();
  if (document.activeElement !== field) field.value = plainPrice(r.price * state.whatIf.times);
  $('whatif-quick').replaceChildren(...QUICK.filter(([, x]) => x || r.coin.ath).map(([label, x]) => { const times = x ?? r.coin.ath / r.coin.price; return h('button', { type: 'button', 'aria-pressed': String(Math.abs(times - state.whatIf.times) < 1e-6), onclick: () => { state.whatIf.times = times; drawWhatIf(); } }, label); }));
  whatIfAnswer();
}
function whatIfAnswer() {
  const r = whatIfCoin(), { times } = state.whatIf, good = Number.isFinite(times) && times >= 0;
  $('whatif-total').textContent = good ? money(state.sum.now + r.value * (times - 1)) : '';
  if (!good) { $('whatif-words').textContent = 'Type a price, like 2.50.'; return; }
  const gain = r.value * (times - 1);
  $('whatif-words').replaceChildren(`That's your total with ${r.ticker} at ${times ? price(r.price * times) : 'zero'} and nothing else moving. Your ${r.ticker} would be worth ${money(r.value * times)}, `, move(gain, `${money(Math.abs(gain))} ${gain >= 0 ? 'more' : 'less'}`), ' than now.');
}
whatIf.elements.coin.addEventListener('change', (e) => { state.whatIf = { line: Number(e.target.value), times: 2 }; e.target.blur(); drawWhatIf(); });
whatIf.elements.price.addEventListener('input', (e) => {
  const typed = e.target.value.replace(/[,\s$]/g, '');
  state.whatIf.times = typed ? Number(typed) / whatIfCoin().price : NaN;
  for (const b of $('whatif-quick').children) b.setAttribute('aria-pressed', 'false');
  whatIfAnswer();
});
whatIf.addEventListener('submit', (e) => e.preventDefault());

// ---------- paste a whole list ----------
const pasteForm = $('paste'), pasted = $('paste-results');
const names = (list) => list.slice(0, 8).join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '');
pasteForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = pasteForm.elements.list, button = pasteForm.querySelector('[type=submit]'), tell = (text) => pasted.replaceChildren(h('p', {}, text));
  if (!box.value.trim()) { tell('Paste your list in the box first.'); return box.focus(); }
  button.disabled = true;
  tell(state.data?.trying ? 'Checking. Without a key this can take up to a minute.' : 'Checking...');
  try { drawPasted(await readList(box.value)); } catch (err) { tell(err.message); } finally { button.disabled = false; }
});
function drawPasted({ coins, missing, skipped, tooMany, examples, logos }) {
  addLogos(logos);
  const notes = [
    missing.length && `Not found on CoinGecko: ${names(missing)}. Check the spelling, or look for them with the form above.`,
    skipped.length && `No coin and amount found in: ${names(skipped)}.`,
    tooMany && 'Only the first 200 coins are shown. Paste the rest afterwards.',
  ].filter(Boolean).map((t) => h('p', { class: 'left-out' }, t));
  if (!coins.length) return pasted.replaceChildren(...notes);
  const rows = coins.map((c) => {
    const tick = h('input', { type: 'checkbox', checked: '' });
    return { c, tick, row: h('label', { class: 'pasted' }, tick, logo({ coinKey: c.id, ticker: c.symbol }, 36), h('span', {}, h('b', {}, c.name), h('small', {}, c.have ? `${c.symbol}. You have ${commas(c.have)} now.` : c.symbol)), h('b', { class: 'pasted-units' }, commas(c.units))) };
  });
  const go = (label, replace, main) => h('button', { type: 'button', class: main ? 'big' : 'ghost', onclick: () => saveList(rows.filter((r) => r.tick.checked).map(({ c }) => ({ id: c.id, units: c.units })), replace) }, label);
  // The first time, the coins on the page are only examples, so a real list takes their place.
  const buttons = examples ? [go('Use this list', true, true), go('Add it to the example coins', false)] : [go('Add these to my coins', false, true), go('Replace all my coins with these', true)];
  pasted.replaceChildren(h('p', {}, `${coinCount(coins.length)} found. Untick any that are wrong.`), h('div', { class: 'pasted-list' }, rows.map((r) => r.row)), ...notes, h('div', { class: 'file-do' }, buttons));
}
async function saveList(items, replace) {
  if (!items.length) return toast('Tick at least one coin first.');
  pasted.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  const done = await act('many', { items, replace });
  if (done.error) return pasted.replaceChildren(h('p', {}, done.error));
  pasteForm.reset();
  await load({ local: true }); // the coins show straight away, and their prices follow
  pasted.replaceChildren();
  $('paste-box').open = false;
  $('holdings').scrollIntoView({ block: 'start' });
  toast(replace ? `Your list now has ${coinCount(done.total)}.` : `${coinCount(done.count)} added. You have ${done.total} now.`, { label: 'Undo', run: async () => { await files.undo(); await load({ local: true }); toast('Your coins are back to how they were.'); load(); } });
  load();
}

// ---------- the file on this computer ----------
const fileForm = $('file'), unlock = $('unlock-file');
let chosen = null; // a file picked to open, waiting for its password
const LATE = { // what the bar at the top says when the file is behind
  ask: ['Your file has not been updated yet. Your browser needs a yes from you first.', 'Update the file', () => files.save()],
  changed: ['Your file was changed somewhere else, so it was not overwritten.', 'Load the file', () => loadFile(files.reopen()), 'Replace it with what is here', () => files.save(true)],
  missing: ['Your file has been moved or deleted, so it is not being updated.', 'Save it again', () => files.choose()],
  failed: ['Your file could not be updated. It may be open in another program.', 'Try again', () => files.save()],
};
function drawFile(f) {
  const late = f.on && LATE[f.state];
  $('file-now').hidden = !f.on;
  $('file-now').replaceChildren('Saving to ', h('b', {}, f.name ?? ''), f.savedAt ? `. Last saved at ${clock.format(f.savedAt)} ${dayName(f.savedAt)}.` : '.');
  $('file-note').textContent = f.on ? 'It is updated every time you press Save, or add or remove a coin. It is encrypted, so remember the password. You need it to open the file again.'
    : f.canKeep ? 'Save your coins and key to an encrypted file, anywhere you like. It is updated every time you press Save. Write the password down, because the file cannot be opened without it. Already have a file? Press Open a saved file instead.'
    : 'Save your coins and key to an encrypted file. This browser cannot keep it updated for you, so save a new copy after you change something. Chrome and Edge can do it by themselves.';
  $('file-new').hidden = f.on;
  $('file-choose').textContent = f.canKeep ? 'Choose where to save it' : 'Save a copy';
  for (const id of ['file-save', 'file-move', 'file-stop']) $(id).hidden = !f.on;
  $('kept').textContent = f.on ? 'Your coins are encrypted, in this browser and in your file.' : 'Your coins are encrypted and stay in this browser.';
  $('file-late').hidden = !late;
  if (!late) return;
  const [text, first, run, second, other] = late;
  $('file-late-text').textContent = text;
  $('file-late-do').textContent = first; $('file-late-do').onclick = run;
  $('file-late-other').hidden = !second; $('file-late-other').textContent = second ?? ''; $('file-late-other').onclick = other ?? null;
}
const fileSay = (text) => { $('file-said').textContent = text ?? ''; };
fileForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = fileForm.elements.password, { canKeep } = 'showSaveFilePicker' in window ? { canKeep: true } : {};
  if (box.value.trim().length < 8) { fileSay('Use at least 8 characters. Three or four words work well.'); return box.focus(); }
  fileSay('');
  const done = await (canKeep ? files.choose(box.value) : files.copy(box.value));
  if (done.cancelled) return;
  if (done.error) return fileSay(done.error);
  box.value = '';
  toast(canKeep ? 'Your file is saved. It will be updated every time you press Save.' : 'A copy was saved to your downloads.');
});
$('file-save').addEventListener('click', async () => { if ((await files.save()).state === 'ok') toast('Your file is up to date.'); });
$('file-move').addEventListener('click', async () => { const done = await files.choose(); fileSay(done.error); if (done.state === 'ok') toast('Your file is saved in the new place. The old one is still where it was.'); });
$('file-stop').addEventListener('click', async () => { await files.stop(); toast('The file is no longer updated. It is still where you saved it.'); });

async function loadFile(opening) {
  const done = await opening;
  if (done.error || done.cancelled) return done;
  const skipped = localStorage.getItem('portfolio-skip-key'), skip = (on) => (on ? localStorage.setItem('portfolio-skip-key', '1') : localStorage.removeItem('portfolio-skip-key'));
  skip(!done.key); // a file saved before there was a key works without one too
  closeKey();
  await load();
  toast(`${coinCount(done.coins)} loaded from your file.`, { label: 'Undo', run: async () => { await files.undo(); skip(skipped); await load(); toast('Your coins are back to how they were.'); } });
  return done;
}
async function openFile() {
  chosen = await files.pick();
  if (!chosen) return;
  if (chosen.error) return toast(chosen.error);
  $('unlock-name').textContent = chosen.file.name;
  $('unlock-said').textContent = '';
  $('unlock-form').reset();
  unlock.showModal();
}
for (const id of ['file-open', 'key-file']) $(id).addEventListener('click', openFile);
$('unlock-cancel').addEventListener('click', () => unlock.close());
$('unlock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = e.target.elements.password, button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  const done = await loadFile(files.open(chosen, box.value));
  button.disabled = false;
  if (done.error) { $('unlock-said').textContent = done.error; return box.focus(); }
  unlock.close();
});
files.status(drawFile).then(drawFile).catch(() => {});

// ---------- start ----------
picker('ranges', RANGES.map((r) => ({ key: r.key, label: r.label, extra: true })), 'range', render);
picker('styles', [{ key: 'line', label: 'Line' }, { key: 'candles', label: 'Candles' }], 'style', render);
$('refresh').addEventListener('click', () => load({ asked: true }));

const root = document.documentElement;
const themeLabel = () => { $('theme').textContent = root.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode'; };
themeLabel();
$('theme').addEventListener('click', () => { root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('portfolio-theme', root.dataset.theme); themeLabel(); if (state.data) render(); });

const pause = $('tape-pause');
const setPause = (on) => { $('tape-window').classList.toggle('paused', on); pause.setAttribute('aria-pressed', String(on)); pause.textContent = on ? 'Play' : 'Pause'; localStorage.setItem('portfolio-tape', on ? 'paused' : 'playing'); };
setPause(localStorage.getItem('portfolio-tape') === 'paused');
pause.addEventListener('click', () => setPause(!$('tape-window').classList.contains('paused')));

// The ticker, menu and range bars all stay on screen. Each one parks under the bar above it.
const bars = new ResizeObserver(() => {
  const top = getComputedStyle($('top')), tall = (el) => Math.floor(el.getBoundingClientRect().height);
  const pinned = top.position === 'sticky' ? tall($('top')) + parseFloat(top.top) : 0; // top.top is minus the part that scrolls away on phones
  root.style.setProperty('--top', `${pinned}px`);
  root.style.setProperty('--bars', `${pinned + tall($('controls'))}px`);
});
bars.observe($('top')); bars.observe($('controls'));

let width = innerWidth, resizeTimer;
addEventListener('resize', () => { if (innerWidth === width) return; width = innerWidth; clearTimeout(resizeTimer); resizeTimer = setTimeout(() => state.data && render(), 120); });
// Left open overnight: update when you come back to it and 24 hours have passed.
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.data && Date.now() >= state.data.nextUpdateAt && !editing()) load(); });

// Show what is saved straight away. New prices can take a minute to arrive without a key.
(async () => {
  const kept = await portfolio({ local: true, skipped: !!localStorage.getItem('portfolio-skip-key') }).catch(() => null);
  if (kept?.pricesAt && !kept.sample) { addLogos(kept.logos); state.data = kept; render(); }
  load();
})();
