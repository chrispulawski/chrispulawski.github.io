import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, merge3 } from '../js/store.js';
import { FakeGitHub, memoryDisk } from './fake-github.js';

const cfg = { repo: 'me/training-data', token: 'good', branch: 'main' };
const L = 'logs/2026-01-05-a.json';
async function device(gh, disk = memoryDisk()) { const s = new Store({ disk, fetcher: gh.fetcher }); await s.open(cfg); return s; }

test('merge keeps both sides when they touch different things', () => {
  const base = { a: 1, sets: [{ r: 8 }, { r: 8 }], n: '' };
  assert.deepEqual(merge3(base, { a: 1, sets: [{ r: 9 }, { r: 8 }], n: '' }, { a: 2, sets: [{ r: 8 }, { r: 8 }], n: 'x' }), { a: 2, sets: [{ r: 9 }, { r: 8 }], n: 'x' });
  assert.equal(merge3(1, 2, 3), 2);
  assert.deepEqual(merge3([1], [1, 2], [1, 3]), [1, 3, 2]);
});
test('loads, edits and pushes, unicode included', async () => {
  const gh = new FakeGitHub({ 'program.json': { x: 1 }, 'README.md': 'hi', 'tools/engine.js': 'no' }); const s = await device(gh);
  await s.sync(); assert.deepEqual(s.get('program.json'), { x: 1 }); assert.equal(s.files.size, 1);
  s.set(L, { id: 'z', notes: 'Żółć 💪' }); await s.sync();
  assert.equal(gh.read(L).notes, 'Żółć 💪'); assert.equal(s.pending(), 0);
});
test('offline edits survive a restart and sync later', async () => {
  const gh = new FakeGitHub({ 'program.json': {} }), disk = memoryDisk(); const s = await device(gh, disk); await s.sync();
  gh.offline = true; s.set(L, { r: 8 }); await s.sync(); assert.equal(s.status.state, 'offline'); assert.equal(s.pending(), 1);
  gh.offline = false; const again = await device(gh, disk); assert.deepEqual(again.get(L), { r: 8 }); await again.sync(); assert.deepEqual(gh.read(L), { r: 8 });
});
test('phone and AI editing the same workout are merged', async () => {
  const gh = new FakeGitHub({ [L]: { effort: null, notes: '', knee: { during: null, next: null } } }); const s = await device(gh); await s.sync();
  gh.write(L, { effort: null, notes: 'from Claude', knee: { during: null, next: 1 } });
  s.set(L, { effort: 7, notes: '', knee: { during: 2, next: null } }); await s.sync();
  const want = { effort: 7, notes: 'from Claude', knee: { during: 2, next: 1 } }; assert.deepEqual(gh.read(L), want); assert.deepEqual(s.get(L), want);
});
test('a commit landing between pull and push is a conflict that resolves itself', async () => {
  const gh = new FakeGitHub({ [L]: { a: 1, b: 1 } }); const s = await device(gh); await s.sync(); s.set(L, { a: 2, b: 1 });
  gh.hook = (m) => { if (m === 'PUT') { gh.hook = null; gh.write(L, { a: 1, b: 9 }); } };
  await s.sync(); assert.deepEqual(gh.read(L), { a: 2, b: 9 }); assert.equal(s.pending(), 0);
});
test('an edit made during a push is not lost', async () => {
  const gh = new FakeGitHub({ [L]: { a: 1 } }); const s = await device(gh); await s.sync(); s.set(L, { a: 2 });
  gh.hook = (m) => { if (m === 'PUT') { gh.hook = null; s.set(L, { a: 3 }); } };
  await s.sync(); assert.deepEqual(gh.read(L), { a: 3 }); assert.deepEqual(s.get(L), { a: 3 });
});
test('a briefly outdated tree does not roll back a fresh save', async () => {
  const gh = new FakeGitHub({ [L]: { a: 1 } }); const s = await device(gh); await s.sync(); const old = gh.files[L];
  s.set(L, { a: 2 }); await s.sync(); const now = gh.files[L]; gh.files[L] = old; await s.sync(); assert.deepEqual(s.get(L), { a: 2 }); gh.files[L] = now;
});
test('deleting works both ways', async () => {
  const gh = new FakeGitHub({ [L]: { a: 1 }, 'plans/2026-01-05.json': { b: 1 } }); const s = await device(gh); await s.sync();
  s.remove(L); assert.equal(s.get(L), undefined); await s.sync(); assert.equal(gh.files[L], undefined); assert.equal(s.files.has(L), false);
  delete gh.files['plans/2026-01-05.json']; await s.sync(); assert.equal(s.get('plans/2026-01-05.json'), undefined);
});
test('a bad key is reported and nothing is lost', async () => {
  const gh = new FakeGitHub({ [L]: { a: 1 } }); const s = await device(gh); await s.sync(); gh.token = 'other'; s.set(L, { a: 5 }); await s.sync();
  assert.equal(s.status.state, 'error'); assert.match(s.status.message, /key/); assert.deepEqual(s.get(L), { a: 5 });
  await assert.rejects(s.check({ repo: 'me/training-data', token: 'bad' }), /rejected/);
});
test('a file broken by hand does not stop the rest', async () => { const gh = new FakeGitHub({ [L]: '{oops', 'program.json': { x: 1 } }); const s = await device(gh); await s.sync(); assert.deepEqual(s.get('program.json'), { x: 1 }); assert.equal(s.status.state, 'ok'); });
