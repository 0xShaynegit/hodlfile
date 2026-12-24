// Puts everything in this folder into one page: ../hodlfile.html
// Only needed after changing something in here. Run: node build.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const VERSION = '1.3.0'; // shown at the bottom of the page
const read = (f, as = 'utf8') => readFileSync(join(import.meta.dirname, f), as);
const ORDER = ['samples', 'math', 'charts', 'more', 'holdings', 'prices', 'store', 'file', 'engine', 'app'];
const pack = (name) => {
  const out = [];
  const body = read(`${name}.js`)
    .replace(/^import \{([^}]+)\} from '\.\/([\w]+)\.js';$/gm, (_, what, from) => `const {${what.replace(/ as /g, ': ')}} = in_${from};`)
    .replace(/^export (async function|function|class|const|let) (\w+)/gm, (_, kind, id) => { out.push(id); return `${kind} ${id}`; });
  if (/^(import|export) /m.test(body)) throw new Error(`${name}.js has an import or export this can't read`);
  return `// ${name}\nconst in_${name} = (() => {\n${body}\nreturn { ${out.join(', ')} };\n})();\n`;
};
const script = ORDER.map(pack).join('');
const theme = read('theme.js');
if (/<\/script/i.test(script + theme)) throw new Error('A script contains a closing script tag');
const style = read('look.css').replace(/url\((fonts\/[^)]+)\)/g, (_, f) => `url(data:font/woff2;base64,${read(f, 'base64')})`);
const hash = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
// The page can only talk to CoinGecko, and only its own two scripts can run.
const rules = `default-src 'none'; script-src ${hash(theme)} ${hash(script)}; style-src 'unsafe-inline'; font-src data:; img-src data: https://*.coingecko.com; connect-src https://api.coingecko.com; base-uri 'none'; form-action 'none'`;
const parts = { VERSION, RULES: rules, ICON: `data:image/svg+xml;base64,${read('favicon.svg', 'base64')}`, THEME: theme, STYLE: style, SCRIPT: script };
const page = read('page.html').replace(/\{\{(\w+)\}\}/g, (_, k) => { if (!(k in parts)) throw new Error(`Nothing for ${k}`); return parts[k]; });
writeFileSync(join(import.meta.dirname, '..', 'hodlfile.html'), page);
console.log(`hodlfile.html: ${Math.round(page.length / 1024)} KB`);
