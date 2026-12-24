// The coin list, held as text with one coin per line: TICKER <tab> UNITS.

const LINE = /^(\s*)([^\s#]\S*)(\s+)([\d.,]+)(.*)$/;

const splitLines = (text) => text.split(/(\r\n|\n|\r)/); // keeps the line endings

export function cleanNumber(raw) {
  const s = String(raw).replace(/[,\s_]/g, '');
  return /^(\d+\.?\d*|\.\d+)$/.test(s) ? s : null;
}

export function parseList(text) {
  const rows = [];
  const problems = [];
  splitLines(text.replace(/^\uFEFF/, '')).forEach((part, i) => {
    if (i % 2) return; // a line ending
    const line = i / 2;
    if (!part.trim() || part.trim().startsWith('#')) return;
    const m = LINE.exec(part);
    const units = m && cleanNumber(m[4]);
    if (!units) {
      problems.push({ line: line + 1, text: part.trim().slice(0, 80) });
      return;
    }
    rows.push({ line, ticker: m[2].toUpperCase(), units });
  });
  return { rows, problems };
}

// Exact decimal maths on strings, so 0.1 + 0.2 never becomes 0.30000000000000004.
function toScaled(s, scale) {
  const [whole, frac = ''] = s.split('.');
  return BigInt((whole || '0') + frac.padEnd(scale, '0'));
}
export function addDecimals(a, b, sign = 1) {
  const scale = Math.max((a.split('.')[1] || '').length, (b.split('.')[1] || '').length);
  const total = toScaled(a, scale) + BigInt(sign) * toScaled(b, scale);
  if (total < 0n) return null;
  if (!scale) return total.toString();
  const digits = total.toString().padStart(scale + 1, '0');
  const out = `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return out.replace(/\.?0+$/, '');
}

export function withCommas(units) {
  const [whole, frac] = units.split('.');
  const grouped = (whole || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}

// Changes one line, or returns null if the list no longer says what the page expected.
function editLine(text, { line, ticker }, change) {
  const parts = splitLines(text);
  const at = line * 2;
  const m = parts[at] === undefined ? null : LINE.exec(parts[at].replace(/^\uFEFF/, ''));
  const next = m && m[2].toUpperCase() === ticker ? change(m) : null;
  if (!next) return null;
  parts[at] = (parts[at].startsWith('\uFEFF') ? '\uFEFF' : '') + m[1] + m[2] + m[3] + next.join('');
  return parts.join('');
}
export function setUnits(text, { line, ticker, expected, units }) {
  return editLine(text, { line, ticker }, (m) => (cleanNumber(m[4]) !== expected ? null
    : [m[4].includes(',') ? withCommas(units) : units, m[5]]));
}
// Adds a coin as the last line, in the list's own line-ending style.
export function appendCoin(text, { ticker, units }) {
  const eol = text.includes('\r\n') || !text.includes('\n') ? '\r\n' : '\n';
  const row = `${ticker}\t${units}`;
  if (!text) return row;
  return /[\r\n]$/.test(text) ? text + row + eol : text + eol + row;
}
export function removeCoin(text, { line, ticker, expected }) {
  const parts = splitLines(text), at = line * 2;
  const m = parts[at] === undefined ? null : LINE.exec(parts[at]);
  if (!m || m[2].toUpperCase() !== ticker || cleanNumber(m[4]) !== expected) return null;
  parts.splice(at === parts.length - 1 && at > 0 ? at - 1 : at, 2); // the line and one line ending
  return parts.join('');
}

// ---------- a pasted list ----------
// Reads "BTC 0.5", "0.5 BTC", "Bitcoin (BTC): 0.5", cells copied from a spreadsheet, and
// CSV with or without headings. Everything found is shown for checking before it is saved.
const MOST = 200;
export function amountOf(raw) {
  let s = String(raw).replace(/[\s_'\u2019]/g, '');
  if (/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, ''); // 1,000.5
  else if (/^[1-9]\d{0,2}(\.\d{3})+,\d+$/.test(s) || /^[1-9]\d{0,2}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); // 1.000,5
  else if (/^\d+,\d+$/.test(s)) s = s.replace(',', '.'); // 0,5
  else if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(s)) s = Number(s) < 1e21 ? Number(s).toFixed(18) : '';
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s) || !(Number(s) > 0)) return null;
  const [whole, frac = ''] = s.split('.'), end = frac.replace(/0+$/, '');
  return (whole.replace(/^0+(?=\d)/, '') || '0') + (end && `.${end}`);
}
function cellsOf(line) {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
  if (line.includes(';')) return line.split(';').map((c) => c.trim().replace(/^"|"$/g, ''));
  if (!/[a-z)"],(?!\s)|,["a-z]/i.test(line)) return null; // a plain sentence, not a table
  return [...line.matchAll(/(?:^|,)\s*(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] ?? m[2]).replace(/""/g, '"').trim());
}
const HEAD_UNITS = [/^(units?|amount|quantity|qty|balance|holdings?)$/i, /units|quantity|qty|balance|holding|amount/i];
const HEAD_NAME = [/^(symbol|ticker)$/i, /symbol|ticker/i, /^(coin|asset|token|currency|name|crypto)$/i, /coin|asset|token|currency|name/i];
const column = (cells, wants) => { for (const w of wants) { const i = cells.findIndex((c) => w.test(c)); if (i >= 0) return i; } return -1; };
const isTicker = (t) => /^[A-Z0-9]{2,10}$/.test(t) && /[A-Z]/.test(t);
const pickName = (texts) => { // "Bitcoin (BTC)" and "Bitcoin | BTC" are both BTC
  const all = texts.join(' '), inside = /\(([A-Za-z0-9.$-]{2,15})\)/.exec(all);
  if (inside) return inside[1];
  const words = all.split(/\s+/).filter(isTicker);
  return (words.length === 1 ? words[0] : texts[0]).replace(/^\$/, '').trim();
};
export function readPaste(text) {
  const items = [], skipped = [];
  let cols = null, first = true;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (!line) continue;
    const cells = cellsOf(raw.replace(/\s+$/, ''));
    if (first && cells?.length > 1 && !cells.some(amountOf)) {
      const u = column(cells, HEAD_UNITS), n = column(cells, HEAD_NAME);
      if (u >= 0 && n >= 0 && u !== n) { cols = { u, n }; first = false; continue; }
    }
    first = false;
    let name = '', units = null;
    if (cells && cols) { name = pickName([cells[cols.n] ?? '']); units = amountOf(cells[cols.u] ?? ''); }
    else if (cells?.length > 1) {
      const at = cells.findIndex((c) => /[a-z]/i.test(c) && !amountOf(c)), rest = cells.slice(at + 1), whole = rest.join(',');
      const thousands = !raw.includes('\t') && !raw.includes('"') && !raw.includes(';') && /^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(whole);
      if (at >= 0) name = pickName(cells.filter((c) => /[a-z]/i.test(c) && !amountOf(c)));
      units = thousands ? amountOf(whole) : amountOf(rest.find(amountOf) ?? cells.slice(0, Math.max(at, 0)).findLast(amountOf) ?? '');
    } else {
      const plain = line.replace(/(\d)\s?x(?=\s)/gi, '$1 '), found = [...plain.matchAll(/(?<![\w.,$\u20ac\u00a3])(?:\d[\d.,]*\d|\d|\.\d+)(?:e[+-]?\d+)?(?![\w%]|[.,]\d)/gi)];
      const letters = plain.search(/[a-z]/i), use = found.find((m) => m.index > letters) ?? found.at(-1);
      if (use) {
        units = amountOf(use[0]);
        const words = use.index > letters ? plain.slice(0, use.index) + (found.length === 1 ? plain.slice(use.index + use[0].length) : '') : plain.slice(use.index + use[0].length);
        name = pickName([words.replace(/[:=|*\u2022,"]+|(^|\s)[-\u2013\u2014]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim()]);
      }
    }
    if (units && /[a-z]/i.test(name) && name.length <= 40) items.push({ name, units });
    else skipped.push(line.slice(0, 40));
  }
  return { items: items.slice(0, MOST), skipped, tooMany: items.length > MOST };
}
