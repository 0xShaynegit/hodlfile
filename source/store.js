// Everything is kept in this browser's own database, encrypted (AES-256-GCM). The lock is
// made on first use, stays in the browser and can't be exported. Values are held in memory
// and saved in the background, so the rest of the tracker can read them straight away.
const done = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const finished = (tx) => new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
const bytes = (text) => new TextEncoder().encode(text);

export class Store {
  static async open(name = 'crypto-portfolio') {
    const s = new Store();
    try {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('lock'); r.result.createObjectStore('sealed'); };
      s.db = await done(r);
      s.lock = await s.firstLock();
    } catch { throw new Error("This browser won't let the page save anything. Open it in a normal window, not a private one."); }
    s.shared = await Promise.resolve(navigator.locks?.request('portfolio-try', () => true)).catch(() => false);
    s.queues = {};
    s.pending = new Set();
    s.values = new Map();
    await s.load();
    return s;
  }
  async firstLock() {
    const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const box = this.db.transaction('lock', 'readwrite').objectStore('lock');
    const had = await done(box.get('key'));
    if (!had) await done(box.put(made, 'key'));
    return had ?? made;
  }

  // Things that can't be turned into text, like the link to a file. Give a value to save it, null to forget it.
  async keep(name, value) {
    const box = this.db.transaction('lock', value === undefined ? 'readonly' : 'readwrite').objectStore('lock');
    return done(value === undefined ? box.get(name) : value === null ? box.delete(name) : box.put(value, name));
  }

  text(name) { return this.values.get(name) ?? null; }
  json(name, fallback) { const t = this.text(name); return t === null ? fallback : JSON.parse(t); }
  write(name, text) {
    this.values.set(name, text);
    this.pending.add(name);
    this.timer ??= setTimeout(() => { this.timer = null; this.flush().catch(() => {}); }, 60);
  }
  saveJson(name, value) { this.write(name, JSON.stringify(value)); }

  // One tab at a time per kind of work, always starting from the newest saved values.
  async turn(kind, job) {
    const run = async () => { await this.sync(); try { return await job(); } finally { await this.flush(); } };
    if (this.shared) return navigator.locks.request(`portfolio-${kind}`, run);
    const next = (this.queues[kind] ?? Promise.resolve()).then(run);
    this.queues[kind] = next.catch(() => {});
    return next;
  }
  async sync() { // another tab may have saved something since
    if (await done(this.db.transaction('lock').objectStore('lock').get('count')) !== this.count) { await this.load(); this.onLoad?.(); }
  }
  async load() {
    const tx = this.db.transaction(['lock', 'sealed']), sealed = tx.objectStore('sealed');
    const [count, names, boxes] = await Promise.all([done(tx.objectStore('lock').get('count')), done(sealed.getAllKeys()), done(sealed.getAll())]);
    await Promise.all(names.map(async (name, i) => {
      const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: boxes[i].iv, additionalData: bytes(name) }, this.lock, boxes[i].data).then((b) => new TextDecoder().decode(b)).catch(() => null);
      if (text !== null && !this.pending.has(name)) this.values.set(name, text);
    }));
    this.count = count;
  }
  async flush() {
    if (!this.pending.size) return;
    const names = [...this.pending];
    this.pending.clear();
    try {
      const boxes = await Promise.all(names.map(async (name) => {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        return { iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes(name) }, this.lock, bytes(this.values.get(name))) };
      }));
      const tx = this.db.transaction(['lock', 'sealed'], 'readwrite'), end = finished(tx);
      const count = (await done(tx.objectStore('lock').get('count'))) ?? 0;
      names.forEach((name, i) => tx.objectStore('sealed').put(boxes[i], name));
      tx.objectStore('lock').put(count + 1, 'count');
      await end;
      this.count = count === (this.count ?? 0) ? count + 1 : -1; // -1: another tab saved too, so read again next time
    } catch {
      names.forEach((name) => this.pending.add(name));
      throw new Error('Your browser could not save that. Check there is free space on this computer.');
    }
  }
}
