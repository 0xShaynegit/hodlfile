// The part behind the page: the coin list, the CoinGecko key and the once-a-day prices.
import { parseList, addDecimals, setUnits, appendCoin, removeCoin, cleanNumber, readPaste } from './holdings.js';
import { Gecko, LIMITS } from './prices.js';
import { Store } from './store.js';
import { PortfolioFile } from './file.js';
import { SAMPLES } from './samples.js';

const DAY = 86400e3;
const START = 'BTC\t0.05\nETH\t1\nXRP\t1000\nSOL\t10'; // the examples it opens with the first time
const START_IDS = { BTC: { id: 'bitcoin' }, ETH: { id: 'ethereum' }, XRP: { id: 'ripple' }, SOL: { id: 'solana' } };

let store, gecko, file, lastRemoved = null, replaced = null; // lastRemoved lets Undo put a line back exactly where it was
const ready = (async () => {
  store = await Store.open();
  gecko = new Gecko({ key: store.text('key') ?? '', vault: store });
  store.onLoad = () => { gecko.reload(); gecko.useKey(store.text('key') ?? ''); };
  file = new PortfolioFile(store, () => ({ coins: list(), names: names(), key: store.text('key') ?? '', savedAt: Date.now() }));
  await store.turn('edit', () => { if (store.text('coins') === null) { store.saveJson('names', START_IDS); store.write('coins', START); } });
})();
ready.catch(() => {}); // shown by the first thing that waits for it

const list = () => store.text('coins');
const names = () => store.json('names', {});
const holding = (id) => { const n = names(); return parseList(list()).rows.find((r) => n[r.ticker]?.id === id); };
const logos = (coins) => Object.fromEntries(coins.filter((c) => c.image).map((c) => [c.id, c.image]));
const CHANGED = 'Your coins were changed in another tab. Refresh, then try again.';

async function refreshPrices() {
  let error = null;
  const attempt = async (job) => { try { return await job(); } catch (e) { error ??= e.message; } };
  await store.turn('prices', async () => {
    gecko.error = null;
    const n = names(), rows = parseList(list()).rows, id = (r) => n[r.ticker]?.id;
    await attempt(() => gecko.refreshPrices(rows.map(id).filter(Boolean)));
    // Without a key only a few calls fit in a minute, so the graphs come before the exchange rates.
    const later = gecko.keyless && rows.some((r) => id(r) && gecko.markets.coins[id(r)] && gecko.needsHistory(id(r)));
    if (!later && gecko.markets.at) await attempt(() => gecko.guard('rates', () => gecko.refreshRates()));
    const worth = (r) => Number(r.units) * (gecko.markets.coins[id(r)]?.price ?? 0);
    if (!error) gecko.startBackfill([...rows].sort((a, b) => worth(b) - worth(a)).map(id).filter(Boolean), later ? () => gecko.refreshRates() : undefined);
  });
  return error;
}

export async function portfolio({ local, skipped }) {
  await ready;
  if (!!gecko.trying !== skipped) { gecko.trying = skipped; gecko.failures = {}; } // Skip was pressed: use CoinGecko without a key, straight away
  const error = local ? (await store.sync(), null) : await refreshPrices();
  // CoinGecko is busy and nothing is saved yet: the page can still be looked at, with sample prices.
  const from = gecko.keyless && !gecko.markets.at ? SAMPLES : gecko;
  const end = from.markets.at || Date.now(), n = names(), usage = gecko.usageNow();
  const dates = Array.from({ length: 367 }, (_, i) => new Date((Math.floor(end / DAY) - 366 + i) * DAY).toISOString().slice(0, 10));
  const coins = Object.fromEntries(Object.entries(from.markets.coins).map(([id, c]) => {
    const daily = from.history[id]?.daily;
    return [id, { ...c, daily: daily ? dates.map((d) => daily[d] ?? null) : null }];
  }));
  return {
    sample: from === SAMPLES,
    trying: gecko.keyless && from !== SAMPLES,
    key: gecko.keyState(),
    // due: a coin that was only just added, so its price has not been asked for yet
    rows: parseList(list()).rows.map((r) => { const id = n[r.ticker]?.id; return { ...r, coin: coins[id] ? id : null, due: !!id && !coins[id] && !(gecko.markets.asked ?? []).includes(id) }; }),
    coins, dates, logos: logos(Object.entries(coins).map(([id, c]) => ({ id, image: c.image }))),
    pricesAt: from.markets.at || null,
    nextUpdateAt: from === SAMPLES ? Date.now() + DAY : gecko.nextUpdateAt(),
    rates: from.rates.usdTo, ratesAt: from.rates.at,
    usage: { month: usage.calls, today: usage.dayCalls, limit: LIMITS.monthly },
    history: gecko.backfill,
    error: error ?? gecko.error,
  };
}

export async function find(q, all) {
  await ready;
  const text = q.trim().slice(0, 40), typed = text.toLowerCase(), n = names();
  if (!all) { // a coin already held is recognised here, with no CoinGecko call
    for (const r of parseList(list()).rows) {
      const id = n[r.ticker]?.id, c = gecko.markets.coins[id] ?? SAMPLES.markets.coins[id];
      if (!c || ![r.ticker, c.name].some((v) => v.toLowerCase() === typed)) continue;
      const coin = { id, name: c.name, symbol: r.ticker, rank: c.rank, image: c.image };
      gecko.found.set(id, coin);
      return { mine: true, coins: [{ ...coin, have: r.units }], logos: logos([coin]) };
    }
  }
  const hits = await gecko.search(text);
  store.flush();
  return { coins: hits.map((c) => ({ ...c, have: holding(c.id)?.units ?? null })), logos: logos(hits) };
}

// A whole list pasted in, matched to coins but not saved yet.
export async function readList(text) {
  await ready;
  const { items, skipped, tooMany } = readPaste(text), n = names(), rows = parseList(list()).rows, known = new Map(), coins = new Map(), missing = [];
  for (const { name } of items) { // coins already held need no CoinGecko call
    const id = n[name.toUpperCase()]?.id, c = gecko.markets.coins[id] ?? SAMPLES.markets.coins[id];
    if (!c || !rows.some((r) => r.ticker === name.toUpperCase())) continue;
    const coin = { id, name: c.name, symbol: c.symbol.toUpperCase(), rank: c.rank, image: c.image };
    known.set(name, coin); gecko.found.set(id, coin);
  }
  const ask = [...new Set(items.map((i) => i.name))].filter((t) => !known.has(t));
  if (ask.length) for (const [t, c] of await gecko.matchList(ask)) known.set(t, c);
  for (const { name, units } of items) {
    const c = known.get(name);
    if (!c) { missing.push(name); continue; }
    const had = coins.get(c.id); // the same coin twice, such as in two wallets, is added up
    coins.set(c.id, { ...c, units: had ? addDecimals(had.units, units) : units, have: holding(c.id)?.units ?? null });
  }
  return { coins: [...coins.values()], missing, skipped, tooMany, examples: list() === START, logos: logos([...coins.values()]) };
}
// Puts a coin in the list, on top of what is already there.
function put(text, n, coin, units) {
  const rows = parseList(text).rows, have = rows.find((r) => n[r.ticker]?.id === coin.id);
  if (have) {
    const total = addDecimals(have.units, units);
    return { text: setUnits(text, { line: have.line, ticker: have.ticker, expected: have.units, units: total }), ticker: have.ticker, line: have.line, units: total, before: have.units };
  }
  const free = /^[^\s#,]{1,15}$/.test(coin.symbol) && !rows.some((r) => r.ticker === coin.symbol);
  const ticker = free ? coin.symbol : coin.id.toUpperCase(); // two coins with one ticker: the second uses its full id
  n[ticker] = { id: coin.id };
  const next = appendCoin(text, { ticker, units });
  return { text: next, ticker, line: parseList(next).rows.at(-1).line, units, before: null };
}

const edit = (job) => async (body) => {
  await ready;
  const out = await store.turn('edit', () => job(body));
  if (!out.error) file.write({ ask: true }); // every change goes to the file as well
  return out;
};

// ---------- the file on this computer ----------
const fill = ({ coins, names: n, key }) => store.turn('edit', () => {
  replaced = { coins: list(), names: names(), key: store.text('key') ?? '' };
  store.write('coins', coins);
  store.saveJson('names', n);
  store.write('key', key);
  gecko.useKey(key);
});
const sound = (c) => typeof c?.coins === 'string' && typeof c.key === 'string' && c.names && typeof c.names === 'object';
const WHY = { other: "That isn't a file saved by this tracker.", password: 'That password does not open this file.', ask: 'Your browser needs a yes from you before it can read the file. Try again and press Allow.' };
const fromFile = (job) => async (...args) => {
  await ready;
  try {
    const { content, link } = await job(...args);
    if (!sound(content)) return { error: WHY.other };
    await fill(content);
    await file.link(link);
    return { coins: parseList(content.coins).rows.length, savedAt: content.savedAt, key: !!content.key };
  } catch (e) { return e.name === 'AbortError' ? { cancelled: true } : { error: WHY[e.kind] ?? 'The file could not be read.' }; }
};
const picked = (job) => async (...args) => { await ready; try { return { state: await job(...args) }; } catch (e) { return e.name === 'AbortError' ? { cancelled: true } : { error: 'The file could not be saved there. Try another folder.' }; } };
export const files = {
  status: async (told) => { await ready; if (told) { file.told = told; file.look(); } return file.status(); },
  choose: picked((password) => file.choose(password)),
  copy: picked((password) => file.copy(password)),
  save: picked((force) => file.write({ ask: true, force })),
  stop: picked(() => file.stop()),
  pick: async () => { await ready; try { return await file.pick(); } catch (e) { return e.name === 'AbortError' ? null : { error: 'The file could not be read.' }; } },
  open: fromFile((chosen, password) => file.open(chosen, password)),
  reopen: fromFile(() => file.reopen()),
  undo: async () => { const was = replaced; if (!was) return {}; await fill(was); replaced = null; return file.write({ ask: true, force: true }); },
};

export const actions = {
  // Sets the full balance of one coin, and 0 removes it.
  units: edit(({ line, ticker, expected, input }) => {
    const to = cleanNumber(input), before = list();
    if (!to) return { error: 'Type your full balance, like 12.5. If you bought more, use the form under the table.' };
    const removed = Number(to) === 0;
    const after = removed ? removeCoin(before, { line, ticker, expected }) : setUnits(before, { line, ticker, expected, units: to });
    if (after === null) return { error: CHANGED };
    store.write('coins', after);
    if (removed) lastRemoved = { ticker, before, after };
    return { from: expected, to, removed };
  }),
  putBack: edit(({ ticker }) => {
    if (lastRemoved?.ticker !== ticker || lastRemoved.after !== list()) return { error: CHANGED };
    store.write('coins', lastRemoved.before);
    lastRemoved = null;
    return {};
  }),
  add: edit(({ id, amount }) => {
    const coin = gecko.found.get(id), units = cleanNumber(amount), n = names();
    if (!coin) return { error: 'Search for the coin again, then pick it.' };
    if (!units || !(Number(units) > 0)) return { error: 'Type how many, like 12.5.' };
    const { text, ...done } = put(list(), n, coin, units);
    store.saveJson('names', n);
    store.write('coins', text);
    return { ...done, name: coin.name };
  }),
  // A checked list: [{ id, units }], on top of the coins already there or instead of them.
  many: edit(({ items, replace }) => {
    if (!items.length || !items.every((i) => gecko.found.has(i.id) && Number(i.units) > 0)) return { error: 'Check the list again first.' };
    replaced = { coins: list(), names: names(), key: store.text('key') ?? '' };
    let text = replace ? '' : list();
    const n = replace ? {} : names();
    for (const { id, units } of items) ({ text } = put(text, n, gecko.found.get(id), units));
    store.saveJson('names', n);
    store.write('coins', text);
    return { count: items.length, total: parseList(text).rows.length };
  }),
  remove: edit(({ line, ticker, expected }) => { // Undo, straight after adding
    const next = removeCoin(list(), { line, ticker, expected });
    if (next === null) return { error: CHANGED };
    store.write('coins', next);
    return {};
  }),
  key: async ({ key }) => {
    await ready;
    const typed = key.trim();
    if (!/^[\w-]{10,100}$/.test(typed)) return { error: "That doesn't look like a key. Copy the whole key from CoinGecko and paste it here." };
    try { await gecko.checkKey(typed); } catch (e) {
      return { error: [400, 401, 403].includes(e.status) ? 'CoinGecko did not accept that key. Copy all of it, and check it is from the free Demo plan. A new key can take a minute to start working.' : e.message };
    }
    await store.turn('edit', () => { store.write('key', typed); gecko.useKey(typed); }); // only a key that works is saved
    file.write({ ask: true });
    navigator.storage?.persist?.(); // asks the browser not to clear this when space runs low
    return {};
  },
};
