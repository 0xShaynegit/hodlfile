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
