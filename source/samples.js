// Made-up prices, so the page can still be looked at when CoinGecko is busy and there is no key.
// Nothing here is real market data. The same seed gives the same shapes every time,
// and the dates always run up to now.
const HOUR = 3600e3, DAY = 86400e3, HOURS = 366 * 24;
const COINS = [ // price now, how much it swings, how closely it follows the others
  { id: 'bitcoin', name: 'Bitcoin', symbol: 'btc', rank: 1, price: 60000, swing: 0.022, follow: 0.92, supply: 21e6, circulating: 20e6, image: 1, file: 'bitcoin' },
  { id: 'ethereum', name: 'Ethereum', symbol: 'eth', rank: 2, price: 2500, swing: 0.034, follow: 0.84, supply: null, circulating: 120e6, image: 279, file: 'ethereum' },
  { id: 'ripple', name: 'XRP', symbol: 'xrp', rank: 4, price: 1.5, swing: 0.04, follow: 0.66, supply: 100e9, circulating: 60e9, image: 44, file: 'xrp-symbol-white-128' },
  { id: 'solana', name: 'Solana', symbol: 'sol', rank: 6, price: 120, swing: 0.045, follow: 0.78, supply: null, circulating: 560e6, image: 4128, file: 'solana' },
];

function dice(seed) { // mulberry32, then two of them make one bell-curve number
  const next = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
}

function makeSamples(at) {
  const market = dice(11), tide = Array.from({ length: HOURS }, market), coins = {}, history = {};
  const top = Math.floor(at / HOUR) * HOUR; // the newest hourly price
  COINS.forEach((c, n) => {
    const own = dice(100 + n), wave = (i) => 0.3 * Math.sin((i / HOURS) * 9 + 0.6) + 0.12 * Math.sin((i / HOURS) * 31 + n);
    let walk = 0;
    const logs = tide.map((t, i) => (walk += (c.follow * t + Math.sqrt(1 - c.follow ** 2) * own()) * (c.swing / Math.sqrt(24)) * 0.8) + wave(i));
    const line = logs.map((v) => c.price * Math.exp(v - logs[HOURS - 1])), back = (hours) => (c.price / line[HOURS - 1 - hours] - 1) * 100;
    const daily = {};
    line.forEach((p, i) => { const t = top - (HOURS - 1 - i) * HOUR; if (t % DAY === 0) daily[new Date(t).toISOString().slice(0, 10)] = p; });
    const high = line.reduce((best, p, i) => (p > line[best] ? i : best), 0), last = line.slice(-24), when = (i) => new Date(top - (HOURS - 1 - i) * HOUR).toISOString();
    coins[c.id] = {
      name: c.name, symbol: c.symbol, rank: c.rank, image: `https://coin-images.coingecko.com/coins/images/${c.image}/large/${c.file}.png`,
      price: c.price, cap: c.price * c.circulating, volume: c.price * c.circulating * 0.03, high24: Math.max(...last), low24: Math.min(...last),
      ath: line[high] * 1.25, athDate: when(high - high % 24), atl: Math.min(...line) * 0.1, atlDate: when(0), circulating: c.circulating, supply: c.supply,
      p24h: back(24), p7d: back(168), p30d: back(720), p1y: back(8760), spark: line.slice(-168), updated: at,
    };
    history[c.id] = { at, daily };
  });
  return { markets: { at, coins }, history, rates: { at, usdTo: { usd: 1, eur: 0.9, gbp: 0.8 } } };
}
export const SAMPLES = makeSamples(Date.now());
