// CoinGecko client. The first time the page is opened, prices are updated. After that
// CoinGecko is left alone until at least 24 hours have passed, and everything comes from
// what the browser saved. One update is 2 calls: all coin prices, and exchange rates.
//   history   one call per coin the first time, then topped up free from the price call
//   new coin  looked up once when it is added, then prices are updated so it has one
import { sparkStart } from './math.js';

const BASE = 'https://api.coingecko.com/api/v3';
const HOUR = 3600e3, DAY = 86400e3;
export const LIMITS = {
  monthly: 10000, // CoinGecko Demo plan allowance, resets on the 1st
  stopAt: 2000,   // a safety stop far above normal use (about 60 a month)
  every: DAY,     // the shortest time between two updates
  spacing: 800,   // gap in ms between any two calls (75 a minute, the plan allows 100)
  burst: 5, window: 62e3, // without a key CoinGecko allows about 5 calls a minute
};
const BENCHMARKS = ['bitcoin', 'ethereum'];
const NOT_MONEY = ['xdr', 'vef']; // listed by CoinGecko as currencies, but nobody can spend them

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10); // UTC, matches CoinGecko's daily closes
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Gecko {
  constructor({ key, vault, fetchImpl = (...a) => fetch(...a), now = Date.now, spacing = LIMITS.spacing, log = () => {} }) {
    Object.assign(this, { key, vault, fetchImpl, now, spacing, log });
    this.reload();
    this.chain = Promise.resolve();
    this.lastCall = 0;
    this.pricing = null;
    this.backfill = { running: false, done: 0, total: 0 };
    this.error = null;
    this.failures = {};
    this.searches = new Map(); // search text -> coins, so repeating a search is free
    this.found = new Map();    // coin id -> coin, for everything a search has shown
  }

  reload() { // the newest saved values, also after another tab changed them
    this.markets = this.vault.json('prices', { at: 0, coins: {} });
    this.history = this.vault.json('history', {});
    this.rates = this.vault.json('rates', { at: 0, usdTo: { usd: 1 } });
    if (Object.keys(this.rates.usdTo).length < 10) this.rates.at = 0; // saved by an older version, with only a few currencies
    this.usage = this.vault.json('usage', {});
  }

  usageNow() {
    const today = dayKey(this.now());
    const month = today.slice(0, 7);
    if (this.usage.month !== month) this.usage = { month, calls: 0, day: today, dayCalls: 0 };
    if (this.usage.day !== today) Object.assign(this.usage, { day: today, dayCalls: 0 });
    return this.usage;
  }
  nextUpdateAt() {
    return this.markets.at ? this.markets.at + LIMITS.every : this.now();
  }

  // A different key is tried straight away, without waiting out an earlier failure.
  useKey(key) {
    if (key !== this.key) { this.failures = {}; this.refused = false; }
    this.key = key;
  }
  // Before there is a key, CoinGecko can still be used without one. It is slower.
  get keyless() { return !this.key && !!this.trying; }
  keyState() { return !this.key ? 'missing' : this.refused ? 'refused' : 'saved'; }
  // Tries a key before it is saved. The ping address is the one that turns wrong keys away.
  checkKey(key) {
    const run = this.chain.then(() => this.send('/ping', false, key));
    this.chain = run.catch(() => {});
    return run;
  }

  // After a failure, wait 30 seconds before trying the same thing again.
  async guard(kind, job) {
    const last = this.failures[kind];
    if (last && this.now() - last.at < 30e3) throw last.error;
    try {
      const result = await job();
      delete this.failures[kind];
      return result;
    } catch (error) {
      this.failures[kind] = { at: this.now(), error };
      throw error;
    }
  }

  call(path) {
    const run = this.chain.then(() => this.send(path));
    this.chain = run.catch(() => {});
    return run;
  }
  async send(path, retry = true, key = this.key) {
    if (!key && !this.keyless) throw new Error('Add your free CoinGecko key first.');
    const busy = 'CoinGecko is busy. Try again in a minute, or add your free key.';
    if (this.usageNow().calls >= LIMITS.stopAt) {
      throw new Error(`Paused at ${LIMITS.stopAt.toLocaleString('en')} CoinGecko calls this month, to stay inside the free plan.`);
    }
    const recent = (this.usageNow().recent ?? []).filter((t) => t > this.now() - LIMITS.window && t <= this.now());
    const full = !key && recent.length >= LIMITS.burst ? recent.at(-LIMITS.burst) + LIMITS.window : 0;
    const wait = Math.max(this.lastCall + this.spacing, full) - this.now();
    if (wait > 0) await sleep(wait);
    this.lastCall = this.now();
    let res;
    try {
      res = await this.fetchImpl(BASE + path, {
        headers: { accept: 'application/json', ...(key && { 'x-cg-demo-api-key': key }) },
        signal: AbortSignal.timeout(20000),
      });
    } catch { res = null; }
    const u = this.usageNow();
    u.calls++; u.dayCalls++; // counts failures too, which errs on the safe side
    u.recent = [...recent, this.lastCall].slice(-LIMITS.burst);
    this.vault.saveJson('usage', u);
    if (!res) {
      if (key) throw new Error('Could not reach CoinGecko. Check the internet connection.');
      // Without a key, browsers hide CoinGecko's "slow down" answer and it looks like a lost connection.
      if (!retry || !this.markets.at || globalThis.navigator?.onLine === false) throw new Error(busy);
      await sleep(LIMITS.window);
      return this.send(path, false, key);
    }
    if (res.status === 429 && retry && (key || this.markets.at)) { // with nothing to show yet, don't make people wait
      const after = Math.min(Number(res.headers.get('retry-after')) || 30, 60);
      this.log(`CoinGecko asked us to slow down, waiting ${after}s`);
      await sleep(after * 1000 * (this.spacing ? 1 : 0));
      return this.send(path, false, key);
    }
    const no = res.status === 401 || res.status === 403;
    if (key === this.key) this.refused = no;
    if (!res.ok) {
      const err = new Error(res.status === 429 ? key ? 'CoinGecko is busy and asked us to wait.' : busy
        : no ? 'CoinGecko did not accept the API key.'
        : `CoinGecko returned an error (${res.status}).`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  // One call for all coins, at most every 24 hours. A newly added coin is the only exception.
  async refreshPrices(ids) {
    const want = [...new Set([...ids, ...BENCHMARKS])].sort();
    const covered = want.every((id) => (this.markets.asked || []).includes(id));
    if (covered && this.now() < this.nextUpdateAt()) return false;
    if (!this.pricing) {
      this.pricing = this.guard('prices', () => this.pullPrices(want)).finally(() => { this.pricing = null; });
    }
    await this.pricing;
    return true;
  }
  async pullPrices(ids) {
    const coins = {};
    for (let i = 0; i < ids.length; i += 250) {
      const list = await this.call(`/coins/markets?vs_currency=usd&per_page=250&sparkline=true`
        + `&price_change_percentage=24h,7d,30d,1y&ids=${ids.slice(i, i + 250).map(encodeURIComponent).join(',')}`);
      for (const c of list) {
        coins[c.id] = {
          name: c.name, symbol: c.symbol, image: c.image, rank: c.market_cap_rank,
          price: c.current_price, cap: c.market_cap, volume: c.total_volume,
          high24: c.high_24h, low24: c.low_24h,
          ath: c.ath, athDate: c.ath_date, atl: c.atl, atlDate: c.atl_date,
          circulating: c.circulating_supply, supply: c.max_supply ?? c.total_supply,
          p24h: c.price_change_percentage_24h_in_currency, p7d: c.price_change_percentage_7d_in_currency,
          p30d: c.price_change_percentage_30d_in_currency, p1y: c.price_change_percentage_1y_in_currency,
          updated: Date.parse(c.last_updated) || null,
          spark: c.sparkline_in_7d?.price ?? [],
        };
      }
    }
    this.markets = { at: this.now(), asked: ids, coins: { ...this.keepMissing(ids, coins), ...coins } };
    this.vault.saveJson('prices', this.markets);
    this.topUpHistory();
  }
  keepMissing(ids, fresh) { // a coin CoinGecko skipped this time keeps its last price
    return Object.fromEntries(Object.entries(this.markets.coins).filter(([id]) => ids.includes(id) && !fresh[id]));
  }

  // The price call carries 7 days of hourly prices. Use them to add the daily
  // closes we are missing, so history costs nothing once it has been loaded.
  topUpHistory() {
    let changed = false;
    for (const [id, coin] of Object.entries(this.markets.coins)) {
      const h = this.history[id];
      if (!h || coin.spark.length < 24) continue;
      const n = coin.spark.length, end = this.markets.at, start = sparkStart(end, n), step = n > 150 ? HOUR : (7 * DAY) / n;
      for (let day = Math.ceil((end - 7 * DAY) / DAY) * DAY; day <= end; day += DAY) {
        const k = dayKey(day);
        if (h.daily[k] !== undefined) continue;
        const i = Math.round((day - start) / step);
        h.daily[k] = coin.spark[Math.min(n - 1, Math.max(0, i))];
        changed = true;
      }
      const oldest = dayKey(end - 370 * DAY);
      for (const k of Object.keys(h.daily)) if (k < oldest) { delete h.daily[k]; changed = true; }
    }
    if (changed) this.vault.saveJson('history', this.history);
  }

  needsHistory(id) {
    const h = this.history[id];
    if (!h) return true;
    if (this.now() - h.at < 7 * DAY) return false;
    // Only a gap longer than the 7 free days needs another call.
    for (let d = 1; d <= 30; d++) if (h.daily[dayKey(this.now() - d * DAY)] === undefined) return true;
    return false;
  }
  // Runs in the background, biggest holdings first. Safe to call on every request.
  // last() is one more job to do afterwards, when calls are scarce.
  startBackfill(ids, last = async () => {}) {
    if (this.backfill.running) return;
    const queue = [...new Set([...ids, ...BENCHMARKS])].filter((id) => this.markets.coins[id] && this.needsHistory(id));
    if (!queue.length || (this.backfillFailedAt && this.now() - this.backfillFailedAt < HOUR / 12)) return;
    this.backfill = { running: true, done: 0, total: queue.length };
    this.backfillJob = (async () => {
      try {
        for (const id of queue) {
          const daily = {};
          try {
            const r = await this.call(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=365&interval=daily`);
            r.prices.slice(0, -1).forEach(([t, p]) => { if (p > 0) daily[dayKey(t)] = p; });
          } catch (e) { if (e.status !== 404) throw e; }
          this.history[id] = { at: this.now(), daily };
          this.topUpHistory();
          this.vault.saveJson('history', this.history);
          this.backfill.done++;
        }
        await last();
      } catch (e) {
        this.backfillFailedAt = this.now();
        this.error = e.message;
      } finally { this.backfill.running = false; }
    })();
  }

  async refreshRates() {
    if (this.rates.at >= this.markets.at) return; // already updated along with these prices
    const { rates } = await this.call('/exchange_rates');
    const usd = rates.usd.value;
    this.rates = { at: this.now(), usdTo: Object.fromEntries(Object.entries(rates).filter(([c, r]) => r.type === 'fiat' && !NOT_MONEY.includes(c)).map(([c, r]) => [c, r.value / usd])) };
    this.vault.saveJson('rates', this.rates);
  }

  // Matches a pasted list all at once, 50 at a time, with the biggest coin winning. Tickers
  // need one call. Full names need a second one.
  async matchList(terms) {
    const best = new Map(), low = (t) => t.toLowerCase(), size = (c) => c?.rank ?? 1e9;
    const ask = async (list, field, spell, says) => {
      for (let i = 0; i < list.length; i += 50) {
        const some = list.slice(i, i + 50), words = [...new Set(some.flatMap(spell))];
        const coins = await this.call(`/coins/markets?vs_currency=usd&per_page=250&${field}=${encodeURIComponent(words.join(','))}`);
        for (const c of coins) {
          const coin = { id: c.id, name: c.name, symbol: c.symbol.toUpperCase(), rank: c.market_cap_rank, image: c.image };
          this.found.set(c.id, coin);
          for (const t of some) if (low(t) === low(says(coin)) && (!best.has(t) || size(coin) < size(best.get(t)))) best.set(t, coin);
        }
      }
    };
    const plain = (t) => /^[A-Z0-9]{2,6}$/.test(t);
    await ask(terms.filter((t) => !/\s/.test(t)), 'symbols', (t) => [low(t)], (c) => c.symbol);
    await ask(terms.filter((t) => !plain(t) || !best.has(t)), 'names', (t) => [t, low(t).replace(/(^|\s)\S/g, (x) => x.toUpperCase())], (c) => c.name);
    return best;
  }

  // For the "Add a coin" form. Exact ticker or name matches first, biggest coins first.
  async search(text) {
    const q = text.trim().toLowerCase();
    if (!this.searches.has(q)) {
      const { coins } = await this.call(`/search?query=${encodeURIComponent(q)}`);
      const exact = (c) => [c.symbol, c.name, c.id].some((v) => v.toLowerCase() === q);
      const list = coins.sort((a, b) => exact(b) - exact(a) || (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9)).slice(0, 5)
        .map((c) => ({ id: c.id, name: c.name, symbol: c.symbol.toUpperCase(), rank: c.market_cap_rank, image: c.large }));
      list.forEach((c) => this.found.set(c.id, c));
      this.searches.set(q, list);
    }
    return this.searches.get(q);
  }

}
