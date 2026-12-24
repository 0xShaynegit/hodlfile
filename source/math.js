// All portfolio sums. No page code in here, so it can be tested on its own.
const HOUR = 3600e3, DAY = 86400e3;

export const RANGES = [
  { key: '24h', label: '24H', words: '24 hours', days: 1, pct: 'p24h', full: 10, candle: 2, candleWords: '2 hours' },
  { key: '7d', label: '7D', words: '7 days', days: 7, pct: 'p7d', full: 20, candle: 6, candleWords: '6 hours' },
  { key: '30d', label: '30D', words: '30 days', days: 30, pct: 'p30d', full: 35, candle: 2, candleWords: '2 days' },
  { key: '90d', label: '90D', words: '90 days', days: 90, pct: null, full: 60, candle: 3, candleWords: '3 days' },
  { key: '1y', label: '1Y', words: 'year', days: 365, pct: 'p1y', full: 80, candle: 7, candleWords: 'week' },
]; // full = the % change that gets the strongest colour on the map, candle = saved prices per candle

export const rangeOf = (key) => RANGES.find((r) => r.key === key) ?? RANGES[1];
export const needsDaily = (range) => range.days > 7;

export function timeAxis(data, range) {
  const end = data.pricesAt, start = end - range.days * DAY;
  if (!needsDaily(range)) return Array.from({ length: range.days * 24 + 1 }, (_, i) => start + i * HOUR);
  const mids = data.dates.map((d) => Date.parse(d)).filter((t) => t > start + DAY / 4 && t < end - DAY / 4);
  return [start, ...mids, end];
}

// CoinGecko's 7-day prices sit exactly on the hour, and the newest is one full hour
// before the current one (checked against its hourly history).
export function sparkStart(at, count) {
  return count > 150 ? Math.floor(at / HOUR) * HOUR - count * HOUR : at - 7 * DAY;
}

// Price of one coin at every point on the axis. The first and last points are
// pinned to CoinGecko's own change figure, so charts and headline numbers agree.
export function coinPrices(coin, data, range, axis) {
  const now = coin.price, n = axis.length;
  const pct = range.pct ? coin[range.pct] : null;
  let start = Number.isFinite(pct) && pct > -100 ? now / (1 + pct / 100) : null;
  const line = new Array(n).fill(null);

  if (!needsDaily(range)) {
    const s = coin.spark, first = sparkStart(data.pricesAt, s.length);
    if (s.length > 1) {
      const step = s.length > 150 ? HOUR : (7 * DAY) / s.length; // thinly traded coins send fewer points
      const known = [...s.map((p, i) => [first + i * step, p]), [data.pricesAt, now]];
      let k = 0;
      axis.forEach((t, i) => {
        while (k < known.length - 2 && known[k + 1][0] < t) k++;
        const [t0, p0] = known[k], [t1, p1] = known[k + 1];
        line[i] = p0 + (p1 - p0) * Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
      });
      start ??= line[0];
    }
  } else if (coin.daily) {
    const at = new Map(data.dates.map((d, i) => [Date.parse(d), coin.daily[i]]));
    axis.forEach((t, i) => { line[i] = at.get(t) ?? null; });
    if (start === null) { // nearest daily price to the start of the range
      const day = Math.round(axis[0] / DAY) * DAY;
      start = at.get(day) ?? at.get(day + DAY) ?? at.get(day - DAY) ?? null;
    }
  }
  line[0] = start;
  line[n - 1] = now;
  const first = line.find((p) => p !== null);
  let last = first;
  for (let i = 0; i < n; i++) last = line[i] = line[i] ?? last; // carry a price across gaps
  return { line, start };
}

// Turns USD into the chosen currency at each point. Bitcoin uses its own past price;
// ordinary currencies use today's rate throughout.
export function converter(data, currency, range, axis) {
  if (currency !== 'btc') { const r = data.rates[currency] ?? 1; return axis.map(() => r); }
  return coinPrices(data.coins.bitcoin, data, range, axis).line.map((p) => 1 / p);
}

export function summarise(data, rangeKey, currency) {
  const range = rangeOf(rangeKey), axis = timeAxis(data, range);
  const rate = converter(data, currency, range, axis), end = axis.length - 1;
  const total = new Array(axis.length).fill(0);
  const rows = data.rows.map((row) => {
    const coin = row.coin ? data.coins[row.coin] : null;
    const units = Number(row.units);
    if (!coin || !Number.isFinite(coin.price)) return { ...row, coin: null, coinKey: row.coin, units, unitsText: row.units, value: 0, change: null, pct: null, prices: null };
    const { line, start } = coinPrices(coin, data, range, axis);
    const prices = line.map((p, i) => p * rate[i]);
    prices.forEach((p, i) => { total[i] += p * units; });
    const known = start !== null;
    return {
      ...row, coin, coinKey: row.coin, units, unitsText: row.units, prices,
      price: prices[end], value: prices[end] * units,
      change: known ? (prices[end] - prices[0]) * units : null,
      pct: known && prices[0] > 0 ? (prices[end] / prices[0] - 1) * 100 : null,
    };
  });
  const now = total[end], start = total[0];
  rows.forEach((r) => { r.share = now > 0 ? r.value / now : 0; });
  rows.sort((a, b) => b.value - a.value);
  const benchmark = (id) => data.coins[id] && coinPrices(data.coins[id], data, range, axis).line;
  return {
    range, axis, total, rows, now, start,
    change: now - start, pct: start > 0 ? (now / start - 1) * 100 : 0,
    growth: { you: grow(total.map((v, i) => v / rate[i])), bitcoin: grow(benchmark('bitcoin')), ethereum: grow(benchmark('ethereum')) },
  };
}
const grow = (line) => line && line.map((v) => (line[0] > 0 ? (v / line[0] - 1) * 100 : 0));

// ---------- a year of risk, from daily closes in USD ----------
const filled = (daily) => { let last = daily.find((p) => p !== null) ?? 0; return daily.map((p) => (last = p ?? last)); };
const returns = (line) => line.slice(1).map((v, i) => (line[i] > 0 && v > 0 ? Math.log(v / line[i]) : 0));
const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
function covariance(a, b) { const ma = mean(a), mb = mean(b); return a.reduce((s, v, i) => s + (v - ma) * (b[i] - mb), 0) / Math.max(1, a.length - 1); }
export const yearlySwing = (line) => { const r = returns(line); return Math.sqrt(covariance(r, r) * 365) * 100; };

export function drawdown(line) {
  let peak = -Infinity, peakAt = 0, worst = { depth: 0, from: 0, to: 0 };
  const depth = line.map((v, i) => {
    if (v > peak) { peak = v; peakAt = i; }
    const d = peak > 0 ? (v / peak - 1) * 100 : 0;
    if (d < worst.depth) worst = { depth: d, from: peakAt, to: i };
    return d;
  });
  return { depth, worst };
}

export function risk(data) {
  const from = data.dates.findIndex((_, i) => data.coins.bitcoin?.daily?.[i] != null);
  if (from < 0) return null;
  const dates = data.dates.slice(from);
  const total = new Array(dates.length).fill(0);
  const coins = [];
  for (const row of data.rows) {
    const coin = row.coin && data.coins[row.coin];
    if (!coin) continue;
    const units = Number(row.units);
    const line = coin.daily?.some((p) => p !== null) ? filled(coin.daily.slice(from)) : null;
    for (let i = 0; i < dates.length; i++) total[i] += units * (line ? line[i] : coin.price);
    if (line) coins.push({ ticker: row.ticker, line: row.line, value: units * coin.price, swing: yearlySwing(line), gain: (coin.price / line[0] - 1) * 100 });
  }
  const btc = filled(data.coins.bitcoin.daily.slice(from));
  const a = returns(total), b = returns(btc);
  const dd = drawdown(total);
  const values = data.rows.map((r) => Number(r.units) * (data.coins[r.coin]?.price ?? 0));
  const sum = values.reduce((s, v) => s + v, 0);
  return {
    dates, coins, depth: dd.depth,
    worst: { depth: dd.worst.depth, from: dates[dd.worst.from], to: dates[dd.worst.to] },
    swing: yearlySwing(total), btcSwing: yearlySwing(btc),
    beta: covariance(a, b) / covariance(b, b),
    equalTo: sum > 0 ? 1 / values.reduce((s, v) => s + (v / sum) ** 2, 0) : 0, // "acts like N equal holdings"
  };
}

// ---------- the graphs at the bottom, from one summarise() of the past year ----------
const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
export function pastYear({ axis, total, rows }) {
  const end = axis.length - 1; // axis[0] is mid-day a year ago, axis[1] onwards are midnights (UTC), the last is now
  const step = (i, j) => ({ pct: total[i] > 0 ? (total[j] / total[i] - 1) * 100 : 0, change: total[j] - total[i] });
  const days = [];
  for (let i = 1; i < end; i++) days.push({ date: isoDay(axis[i]), ...step(i, i + 1), partial: i === end - 1 });
  const firsts = axis.map((_, i) => i).filter((i) => i > 0 && i < end && isoDay(axis[i]).endsWith('-01'));
  const months = firsts.map((i, k) => ({ month: isoDay(axis[i]).slice(0, 7), ...step(i, firsts[k + 1] ?? end), partial: k === firsts.length - 1 }));
  let run = 0, streak = 0;
  for (const d of days) streak = Math.max(streak, run = d.pct > 0 ? run + 1 : 0);
  const priced = rows.filter((r) => r.prices), top = priced.slice(0, 5);
  const share = (list) => axis.map((_, i) => (list.reduce((t, r) => t + r.prices[i] * r.units, 0) / total[i]) * 100);
  return {
    days, months, streak, ups: days.filter((d) => d.pct > 0).length,
    best: days.reduce((a, b) => (b.pct > a.pct ? b : a)), worst: days.reduce((a, b) => (b.pct < a.pct ? b : a)),
    mix: [...top.map((r) => ({ name: r.ticker, line: share([r]) })), ...(priced.length > 5 ? [{ name: 'All others', line: share(priced.slice(5)) }] : [])],
    peaks: priced.map((r) => ({ ticker: r.ticker, line: r.line, value: r.value, peak: r.coin.ath ? Math.max(r.value, r.value * (r.coin.ath / r.coin.price)) : r.value })).sort((a, b) => b.peak - a.peak),
  };
}
// How closely daily moves match, for the biggest coins: 1 is always together, 0 is no link.
export function together(data, count) {
  const coins = data.rows.map((r) => ({ name: r.ticker, coin: data.coins[r.coin], value: Number(r.units) * (data.coins[r.coin]?.price ?? 0) }))
    .filter((c) => c.coin?.daily?.some((p) => p !== null)).sort((a, b) => b.value - a.value).slice(0, count);
  const moves = coins.map((c) => returns(filled(c.coin.daily)));
  const grid = moves.map((a) => moves.map((b) => covariance(a, b) / (Math.sqrt(covariance(a, a) * covariance(b, b)) || 1)));
  let most = null, least = null;
  grid.forEach((row, a) => row.forEach((v, b) => { if (b <= a) return; const pair = { a: coins[a].name, b: coins[b].name, v }; if (!most || v > most.v) most = pair; if (!least || v < least.v) least = pair; }));
  return { names: coins.map((c) => c.name), grid, most, least };
}

// ---------- things worth a second look ----------
export function warnings(data) {
  const out = [];
  for (const row of data.rows) {
    const coin = row.coin && data.coins[row.coin];
    if (row.due) continue;
    if (!Number.isFinite(coin?.price)) { out.push({ ticker: row.ticker, line: row.line, title: 'No price found', text: 'CoinGecko has no current price for this one, so it counts as zero in every total.' }); continue; }
    const value = Number(row.units) * coin.price;
    if (data.pricesAt - coin.updated > DAY) out.push({ ticker: row.ticker, line: row.line, title: 'Price has stopped moving', text: `Last priced on ${new Date(coin.updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}. Trading may have ended.` });
    else if (coin.volume > 0 && value > 50 && value > coin.volume * 0.01) out.push({ ticker: row.ticker, line: row.line, title: 'Hard to sell in one go', text: `Your holding is ${(value / coin.volume * 100).toFixed(1)}% of everything traded in a day.` });
  }
  return out;
}

// Squarified treemap: areas in proportion to value, tiles as square as possible.
export function treemap(items, width, height) {
  const sum = items.reduce((s, d) => s + d.value, 0);
  if (!(sum > 0) || width <= 0 || height <= 0) return [];
  const scale = (width * height) / sum, out = [];
  let queue = items.filter((d) => d.value > 0).sort((a, b) => b.value - a.value).map((d) => ({ d, area: d.value * scale }));
  let x = 0, y = 0, w = width, h = height;
  const worst = (row, side) => { const s = row.reduce((t, r) => t + r.area, 0); return Math.max(...row.map((r) => Math.max((side * side * r.area) / (s * s), (s * s) / (side * side * r.area)))); };
  while (queue.length) {
    const side = Math.min(w, h), row = [queue[0]];
    let i = 1;
    while (i < queue.length && worst([...row, queue[i]], side) <= worst(row, side)) row.push(queue[i++]);
    queue = queue.slice(i);
    const thick = row.reduce((t, r) => t + r.area, 0) / side;
    let at = 0;
    for (const r of row) {
      const len = r.area / thick;
      out.push(w >= h ? { ...r.d, x, y: y + at, w: thick, h: len } : { ...r.d, x: x + at, y, w: len, h: thick });
      at += len;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
  }
  return out;
}
