// Offline-first storage. Every file lives in memory and in IndexedDB, and syncs
// with a private GitHub repo through the REST API. Edits are never lost: a file
// stays "dirty" until GitHub has confirmed it.

const API = 'https://api.github.com';
const WANTED = /^(profile|program|exercises|baselines|body)\.json$|^(logs|plans)\/[\w.-]+\.json$/;
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Three-way merge. Only a value changed on both sides is a conflict: local wins. */
export function merge3(base, local, remote) {
  if (same(local, remote) || same(base, remote)) return local;
  if (same(base, local)) return remote;
  if (isObj(local) && isObj(remote)) {
    const b = isObj(base) ? base : {};
    const out = {};
    for (const k of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const v = merge3(b[k], local[k], remote[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(local) && Array.isArray(remote) && Array.isArray(base)) {
    if (local.length === remote.length && base.length === local.length) return local.map((v, i) => merge3(base[i], v, remote[i]));
    // One side only appended: keep both sets of additions.
    const grew = (x) => x.length > base.length && base.every((v, i) => same(v, x[i]));
    if (grew(local) && grew(remote)) return [...remote, ...local.slice(base.length).filter((v) => !remote.some((r) => same(r, v)))];
  }
  return local;
}

const encode = (text) => {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};
const decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

export class SyncError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export class Store {
  /** `disk` is {load(), save(path, record|null), clear()}. */
  constructor({ disk, fetcher = (...a) => fetch(...a), onChange = () => {}, now = () => Date.now() }) {
    Object.assign(this, { disk, fetcher, onChange, now, again: false });
    this.files = new Map();   // path -> {data, base, sha, prevSha, pushedAt, dirty, deleted}
    this.config = null;       // {repo, token, branch}
    this.status = { state: 'idle', message: '', at: null };
    this.running = null;
    this.gone = new Map();    // path -> {sha, at}, so a stale tree cannot revive a deleted file
  }

  async open(config) {
    this.config = config;
    for (const [p, rec] of await this.disk.load()) this.files.set(p, rec);
  }
  get(path) { const f = this.files.get(path); return f && !f.deleted ? f.data : undefined; }
  list(dir) { return [...this.files].filter(([p, f]) => p.startsWith(dir + '/') && !f.deleted).map(([, f]) => f.data); }
  pending() { return [...this.files.values()].filter((f) => f.dirty).length; }

  set(path, data) {
    const old = this.files.get(path) || { sha: null, base: undefined };
    this.#put(path, { ...old, data: clone(data), dirty: true, deleted: false });
    this.onChange('data');
  }
  remove(path) {
    const f = this.files.get(path);
    if (!f) return;
    if (!f.sha && !this.running) this.#put(path, null);
    else this.#put(path, { ...f, dirty: true, deleted: true });
    this.onChange('data');
  }
  #put(path, rec) {
    if (rec) this.files.set(path, rec); else this.files.delete(path);
    this.disk.save(path, rec);
  }
  #setStatus(state, message = '') {
    this.status = { state, message, at: state === 'ok' ? this.now() : this.status.at };
    this.onChange('status');
  }

  async #api(path, { method = 'GET', body, config = this.config, raw } = {}) {
    let res;
    try {
      res = await this.fetcher(`${API}/repos/${config.repo}${path}`, {
        method, cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${config.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new SyncError('Offline. Everything is saved on this device.', 0); }
    if (raw) return res;
    if (res.ok) return res.json();
    const limited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
    const text = res.status === 401 ? 'GitHub rejected the key. It may have expired.'
      : limited ? 'GitHub asked for a short pause. Trying again soon.'
      : res.status === 403 ? 'The key needs "Contents: read and write" permission.'
      : res.status === 404 ? 'Repo not found with this key. Check the name and the key\'s repository access.'
      : `GitHub answered ${res.status}.`;
    throw new SyncError(text, limited ? 429 : res.status);
  }

  /** Checks a key before it is stored. Returns the config with its branch. */
  async check(config) {
    const repo = await this.#api('', { config });
    if (repo.permissions && !repo.permissions.push) throw new SyncError('The key can read but not write. Set Contents to "Read and write".', 403);
    return { ...config, branch: repo.default_branch, private: repo.private };
  }

  sync() {
    if (!this.config) return Promise.resolve();
    if (this.running) { this.again = true; return this.running; }
    this.running = this.#run().finally(() => {
      this.running = null;
      if (this.again) { this.again = false; return this.sync(); }
    });
    return this.running;
  }
  async #run() {
    this.#setStatus('syncing');
    try {
      await this.#pull();
      for (let i = 0; i < 4 && this.pending(); i++) if (await this.#push()) await this.#pull();
      this.#setStatus('ok');
    } catch (err) {
      if (!(err instanceof SyncError)) console.error(err);
      this.#setStatus(err.status >= 400 && err.status < 500 && err.status !== 429 ? 'error' : 'offline', err.message);
    }
  }

  async #pull() {
    const { branch } = this.config;
    const tree = await this.#api(`/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const remote = new Map(tree.tree.filter((t) => t.type === 'blob' && WANTED.test(t.path)).map((t) => [t.path, t.sha]));
    const fresh = (f) => f.pushedAt && this.now() - f.pushedAt < 120000; // GitHub can briefly serve an older tree
    const want = [...remote].filter(([p, sha]) => {
      const f = this.files.get(p);
      const g = this.gone.get(p);
      if (!f && g && g.sha === sha && this.now() - g.at < 120000) return false;
      return !f || (f.sha !== sha && !(fresh(f) && f.prevSha === sha));
    });
    let changed = false;
    const queue = [...want];
    const worker = async () => {
      for (let next; (next = queue.shift());) {
        const [path, sha] = next;
        const blob = await this.#api(`/git/blobs/${sha}`);
        let data;
        try { data = JSON.parse(decode(blob.content)); } catch { this.badFile = path; continue; }
        const f = this.files.get(path);
        if (f?.dirty && !f.deleted) {
          const merged = merge3(f.base, f.data, data);
          this.#put(path, { ...f, data: merged, base: data, sha, prevSha: null, dirty: !same(merged, data) });
        } else if (f?.deleted) {
          this.#put(path, { ...f, sha, base: data });
        } else {
          this.#put(path, { data, base: clone(data), sha, dirty: false });
        }
        changed = true;
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker));
    for (const [path, f] of this.files) {
      if (remote.has(path) || fresh(f) || !f.sha) continue;
      if (f.dirty && !f.deleted) this.#put(path, { ...f, sha: null, base: undefined }); // edited here, deleted there: keep the edit
      else this.#put(path, null);
      changed = true;
    }
    if (changed) this.onChange('data');
  }

  /** Returns true when something conflicted and needs another pull. */
  async #push() {
    let conflict = false;
    for (const [path, f] of [...this.files]) {
      if (!f.dirty) continue;
      if (f.deleted && !f.sha) { this.#put(path, null); continue; }
      const sent = clone(f.data);
      const res = await this.#api(`/contents/${path}`, {
        method: f.deleted ? 'DELETE' : 'PUT', raw: true,
        body: {
          message: `${f.deleted ? 'Remove' : 'Update'} ${path}`, branch: this.config.branch, sha: f.sha || undefined,
          content: f.deleted ? undefined : encode(JSON.stringify(sent, null, 2) + '\n'),
        },
      });
      if (res.status === 409 || res.status === 422) { conflict = true; const c = this.files.get(path); if (c) c.pushedAt = 0; continue; }
      if (f.deleted && res.status === 404) { this.#put(path, null); continue; }
      if (!res.ok) throw new SyncError(res.status === 401 ? 'GitHub rejected the key. It may have expired.' : res.status === 403 ? 'The key needs "Contents: read and write" permission.' : `GitHub answered ${res.status}.`, res.status);
      const out = await res.json();
      const now = this.files.get(path);
      if (f.deleted) {
        this.gone.set(path, { sha: f.sha, at: this.now() });
        // Re-created while the delete was travelling: keep the new version.
        if (now && !now.deleted) this.#put(path, { ...now, sha: null, base: undefined, dirty: true });
        else this.#put(path, null);
        continue;
      }
      if (!now) continue;
      this.#put(path, { ...now, sha: out.content.sha, prevSha: f.sha, pushedAt: this.now(), base: sent, dirty: now.deleted || !same(now.data, sent) });
    }
    return conflict;
  }

  async disconnect() { this.files.clear(); this.config = null; await this.disk.clear(); }
}

/** IndexedDB disk used in the browser. */
export function browserDisk(name = 'training') {
  const db = new Promise((ok, no) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  const tx = async (mode, fn) => {
    const t = (await db).transaction('files', mode);
    const out = fn(t.objectStore('files'));
    return new Promise((ok, no) => { t.oncomplete = () => ok(out?.result); t.onerror = () => no(t.error); });
  };
  return {
    async load() {
      const keys = await tx('readonly', (s) => s.getAllKeys());
      const vals = await tx('readonly', (s) => s.getAll());
      return keys.map((k, i) => [k, vals[i]]);
    },
    save: (path, rec) => tx('readwrite', (s) => { if (rec) s.put(rec, path); else s.delete(path); }).catch(console.error),
    clear: () => tx('readwrite', (s) => { s.clear(); }),
  };
}
