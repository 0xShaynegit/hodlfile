// An encrypted copy of the coins and the key in a real file on this computer, rewritten
// after every change. The person picks the place and a password once. The file can be
// opened again on any computer with that password.
// Layout: CPV1, 16 bytes of salt, 12 bytes that change on every save, then the locked data.
const MARK = new TextEncoder().encode('CPV1');
const TYPES = [{ description: 'Hodlfile, encrypted', accept: { 'application/octet-stream': ['.vault'] } }];
const NAME = 'hodlfile.vault';
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const problem = (kind) => Object.assign(new Error(kind), { kind });

async function lockFrom(password, salt) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.trim().normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function pack(content, { lock, salt }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: MARK }, lock, new TextEncoder().encode(JSON.stringify(content)));
  return { iv, blob: new Blob([MARK, salt, iv, data], { type: 'application/octet-stream' }) };
}
function parts(bytes) {
  if (bytes.length < 49 || !same(bytes.subarray(0, 4), MARK)) throw problem('other');
  return { salt: bytes.slice(4, 20), iv: bytes.slice(20, 32), data: bytes.slice(32) };
}
const unpack = async ({ iv, data }, lock) => JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: MARK }, lock, data)));
const bytesOf = async (file) => new Uint8Array(await file.arrayBuffer());

export class PortfolioFile {
  // content() gives what to save. told(status) runs whenever something about the file changes.
  constructor(store, content) { Object.assign(this, { store, content, told: () => {}, state: 'ok' }); }
  get canKeep() { return 'showSaveFilePicker' in globalThis; } // Chrome and Edge

  async status() {
    const f = await this.store.keep('file');
    return { canKeep: this.canKeep, on: !!f, name: f?.name ?? null, savedAt: f?.savedAt ?? null, state: f ? this.state : 'off' };
  }
  async tell(state) { this.state = state; this.told(await this.status()); return state; }

  async choose(password) { // must run straight from a click, or the browser refuses to show the dialog
    const old = await this.store.keep('file');
    const handle = await globalThis.showSaveFilePicker({ id: 'portfolio', startIn: 'documents', suggestedName: old?.name ?? NAME, types: TYPES });
    const salt = old && !password ? old.salt : crypto.getRandomValues(new Uint8Array(16));
    const lock = old && !password ? old.lock : await lockFrom(password, salt);
    await this.store.keep('file', { handle, lock, salt, iv: null, name: handle.name, savedAt: null });
    return this.write({ ask: true, force: true });
  }
  async stop() { await this.store.keep('file', null); return this.tell('ok'); }

  // Returns ok, ask (the browser needs a yes first), changed (someone else saved to it), missing or failed.
  write({ ask = false, force = false, quiet = false } = {}) { // quiet: no message if the browser wants a yes first
    return this.store.turn('file', async () => {
      const f = await this.store.keep('file');
      if (!f) return 'off';
      try {
        if (!await this.allowed(f.handle, ask)) return quiet ? 'ask' : await this.tell('ask');
        if (!force && !await this.untouched(f)) return await this.tell('changed');
        const { iv, blob } = await pack(await this.content(), f), out = await f.handle.createWritable();
        await out.write(blob);
        await out.close(); // the old file stays whole until this moment
        await this.store.keep('file', { ...f, iv, savedAt: Date.now() });
        return await this.tell('ok');
      } catch (e) { return this.tell(e.name === 'NotFoundError' ? 'missing' : e.name === 'NotAllowedError' ? 'ask' : 'failed'); }
    });
  }
  async allowed(handle, ask) {
    const how = { mode: 'readwrite' };
    if (await handle.queryPermission(how) === 'granted') return true;
    return ask && await handle.requestPermission(how).catch(() => 'denied') === 'granted';
  }
  async untouched(f) { // still exactly as this browser last left it
    const bytes = await bytesOf(await f.handle.getFile());
    return !bytes.length || (f.iv !== null && same(bytes.subarray(20, 32), f.iv));
  }
  async look() { // when the page opens: has another computer saved to the file since?
    const f = await this.store.keep('file');
    if (!f) return;
    try { if (await this.allowed(f.handle, false) && !await this.untouched(f)) await this.tell('changed'); } catch (e) { if (e.name === 'NotFoundError') await this.tell('missing'); }
  }

  async pick() { // one saved file, chosen by the person
    if ('showOpenFilePicker' in globalThis) {
      const [handle] = await globalThis.showOpenFilePicker({ id: 'portfolio', startIn: 'documents', types: TYPES });
      return { handle, file: await handle.getFile() };
    }
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.vault' });
    const file = await new Promise((ok, no) => { input.onchange = () => ok(input.files[0]); input.oncancel = () => no(new DOMException('', 'AbortError')); input.click(); });
    return { handle: null, file };
  }
  async open({ handle, file }, password) {
    const p = parts(await bytesOf(file)), lock = await lockFrom(password, p.salt);
    let content;
    try { content = await unpack(p, lock); } catch { throw problem('password'); }
    return { content, link: { handle, lock, salt: p.salt, iv: p.iv, name: file.name, savedAt: content.savedAt } };
  }
  async reopen() { // the linked file again, with the lock already known
    const f = await this.store.keep('file');
    if (!await this.allowed(f.handle, true)) throw problem('ask');
    const p = parts(await bytesOf(await f.handle.getFile()));
    let content;
    try { content = await unpack(p, f.lock); } catch { throw problem('password'); }
    return { content, link: { ...f, iv: p.iv, savedAt: content.savedAt } };
  }
  async link(link) { if (link.handle) await this.store.keep('file', link); return this.tell('ok'); }

  async copy(password) { // for browsers that can't keep a file updated: a one-off download
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const { blob } = await pack(await this.content(), { salt, lock: await lockFrom(password, salt) });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: NAME });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  }
}
