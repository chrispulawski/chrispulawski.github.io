// A tiny in-memory stand-in for the GitHub endpoints the app uses.
import { createHash } from 'node:crypto';
export class FakeGitHub {
  constructor(files = {}, repo = 'me/training-data', token = 'good') { this.repo = repo; this.token = token; this.files = {}; this.blobs = {}; this.commits = []; this.offline = false; this.hook = null; for (const [p, d] of Object.entries(files)) this.write(p, d); }
  write(path, data) { const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'; const sha = createHash('sha1').update(text).digest('hex'); this.blobs[sha] = text; this.files[path] = sha; return sha; }
  read(path) { return this.files[path] ? JSON.parse(this.blobs[this.files[path]]) : undefined; }
  async handle(url, { method = 'GET', headers = {}, body } = {}) {
    if (this.offline) throw new TypeError('network');
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const u = new URL(url), p = u.pathname.replace(`/repos/${this.repo}`, '');
    if (h.authorization !== `Bearer ${this.token}`) return [401, {}];
    if (p === u.pathname) return [404, {}];
    if (body && !/application\/json/.test(h['content-type'] || '')) return [415, {}];
    await this.hook?.(method, p);
    if (p === '') return [200, { default_branch: 'main', private: true, permissions: { push: true } }];
    if (p.startsWith('/git/trees/')) return [200, { tree: Object.entries(this.files).map(([path, sha]) => ({ path, sha, type: 'blob' })) }];
    if (p.startsWith('/git/blobs/')) return [200, { content: Buffer.from(this.blobs[p.slice(11)]).toString('base64') }];
    if (p.startsWith('/contents/')) {
      const path = p.slice(10), b = JSON.parse(body), cur = this.files[path];
      if ((cur || undefined) !== b.sha) return [cur ? 409 : 404, {}];
      this.commits.push(b.message);
      if (method === 'DELETE') { delete this.files[path]; return [200, {}]; }
      return [200, { content: { sha: this.write(path, Buffer.from(b.content, 'base64').toString()) } }];
    }
    return [404, {}];
  }
  fetcher = async (url, opt) => { const [status, data] = await this.handle(url, opt); return { ok: status < 300, status, json: async () => data, headers: new Map() }; };
}
export const memoryDisk = () => { const m = new Map(); return { m, load: async () => structuredClone([...m]), save: async (p, r) => { if (r) m.set(p, structuredClone(r)); else m.delete(p); }, clear: async () => m.clear() }; };
