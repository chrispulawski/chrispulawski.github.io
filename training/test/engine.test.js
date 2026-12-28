import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../js/engine.js';
import { make, log } from './fixtures.js';

const bench = (sets) => ({ bench: sets });
const slot = (c, s, i) => c.program.sessions[s].items[i];
const target = (c, i = 0, date = '2026-03-09', s = 'a', o) => E.nextTarget(c, slot(c, s, i), date, o);

test('dates survive month ends and clock changes', () => {
  assert.equal(E.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(E.addDays('2026-03-28', 2), '2026-03-30');
  assert.equal(E.weekday('2026-12-28'), 'mon');
  assert.equal(E.weekStart('2027-01-03'), '2026-12-28');
});
test('starting loads are used when nothing is logged', () => {
  const t = target(make());
  assert.equal(t.load, 14); assert.deepEqual(t.goals, [9, 9, 9]);
});
test('a new exercise starts light and says so', () => { const t = target(make(), 2); assert.equal(t.change, 'new'); assert.equal(t.load, 8); });
test('hitting the top of the range adds weight', () => {
  const c = make(); c.logs = [log('2026-03-02', 'a', bench([[14, 12, 2], [14, 12, 2], [14, 12, 1]]))];
  const t = target(c); assert.equal(t.load, 15); assert.equal(t.change, 'up'); assert.ok(t.goals[0] >= 8 && t.goals[0] <= 12);
});
test('top reps at zero reserve do not add weight', () => {
  const c = make(); c.logs = [log('2026-03-02', 'a', bench([[14, 12, 0], [14, 12, 0], [14, 12, 0]]))];
  assert.equal(target(c).load, 14);
});
test('a small dumbbell needs extra reps before a big percentage jump', () => {
  const c = make(); c.logs = [log('2026-03-02', 'b', { raise: [[4, 20, 1], [4, 20, 1], [4, 20, 1]] })];
  const t = target(c, 1, '2026-03-04', 'b'); assert.equal(t.load, 4); assert.deepEqual(t.goals, [21, 21, 21]); assert.match(t.why, /25% jump/);
});
test('reps far under the range lower the weight', () => {
  const c = make(); c.logs = [log('2026-03-02', 'a', bench([[20, 5, 0], [20, 4, 0], [20, 4, 0]]))];
  const t = target(c); assert.equal(t.change, 'down'); assert.ok(t.load < 20);
});
test('a far too light guess is corrected, but by 25% at most', () => {
  const c = make(); c.logs = [log('2026-03-02', 'a', { squat: [[20, 12, 15], [20, 12, 15]] })];
  const t = target(c, 2); assert.equal(t.change, 'up'); assert.equal(t.load, 25);
});
test('assisted pull-ups move to the next band', () => {
  const c = make(); c.logs = [log('2026-03-02', 'a', { pull: [[2, 8, 2], [2, 8, 2], [2, 8, 1]] })];
  const t = target(c, 1); assert.equal(t.load, 3); assert.deepEqual(t.goals, [5, 5, 5]); assert.match(t.why, /bodyweight/);
});
test('knee 5+ swaps the squat, two calm sessions bring it back lighter', () => {
  const c = make(); const squat = { squat: [[10, 10, 3], [10, 10, 3]] };
  c.logs = [log('2026-03-02', 'a', squat, { knee: { during: 2, nextMorning: 6 } })];
  assert.equal(target(c, 2).ex, 'step');
  c.logs.push(log('2026-03-04', 'a', { step: [[0, 10, 2]] })); assert.equal(target(c, 2).ex, 'step');
  c.logs.push(log('2026-03-06', 'a', { step: [[0, 10, 2]] }));
  const t = target(c, 2); assert.equal(t.ex, 'squat'); assert.equal(t.load, 8);
});
test('knee 3-4 holds the load', () => {
  const c = make(); c.logs = [log('2026-03-02', 'a', { squat: [[10, 12, 3], [10, 12, 3], [10, 12, 3]] }, { knee: { during: 3, nextMorning: 0 } })];
  assert.equal(target(c, 2).load, 10); assert.match(target(c, 2).why, /3\/10/);
});
test('two weeks off means an easier return', () => {
  const c = make(); c.logs = [log('2026-02-02', 'a', bench([[20, 12, 2], [20, 12, 2], [20, 12, 2]]))];
  assert.equal(target(c).load, 18);
});
test('unticked sets and skipped workouts do not count', () => {
  const c = make(); const l = log('2026-03-02', 'a', bench([[30, 12, 2]])); l.entries[0].sets[0].done = false;
  c.logs = [l, log('2026-03-03', 'a', bench([[30, 12, 2]]), { status: 'skipped' })];
  assert.equal(target(c).load, 14);
});
test('the rotation continues after a missed day', () => {
  const c = make(); assert.equal(E.sessionFor(c, '2026-03-02'), 'a');
  c.logs = [log('2026-03-02', 'a', bench([[14, 9, 2]]))];
  assert.equal(E.sessionFor(c, '2026-03-06'), 'b');
  assert.equal(E.sessionFor(c, '2026-03-06', '2026-03-02'), 'a', 'a preview counts the Wednesday workout in between');
  assert.equal(E.sessionFor(c, '2026-03-05'), null);
});
test('deload comes after the maximum number of weeks, lasts a week, then resets', () => {
  const c = make(); let d = '2026-01-05';
  for (let i = 0; i < 24; i++) { c.logs.push(log(d, i % 2 ? 'b' : 'a', bench([[14 + Math.floor(i / 3), 10, 2]]))); d = E.addDays(d, i % 3 === 2 ? 3 : 2); }
  assert.equal(E.deloadStatus(c, d).active, true);
  const plan = E.buildSession(c, 'a', d); assert.equal(plan.deload, true); assert.equal(plan.items[0].sets, 2);
  c.logs.push({ ...log(d, 'a', bench([[18, 8, 4]])), deload: true });
  assert.equal(E.deloadStatus(c, E.addDays(d, 4)).active, true);
  assert.equal(E.deloadStatus(c, E.addDays(d, 7)).active, false);
});
test('cardio climbs after two good sessions and steps back on knee pain', () => {
  const c = make(); const run = (date, knee, level) => ({ id: `${date}-run`, date, session: 'run', type: 'cardio', status: 'done', effort: 5, knee: { during: knee, nextMorning: null }, cardio: { level, completed: true } });
  c.logs = [run('2026-03-03', 0, 0)]; assert.equal(E.cardioLevel(c, 'run', '2026-03-07').level, 0);
  c.logs.push(run('2026-03-07', 1, 0)); assert.equal(E.cardioLevel(c, 'run', '2026-03-10').level, 1);
  c.logs.push(run('2026-03-10', 5, 1)); assert.equal(E.cardioLevel(c, 'run', '2026-03-14').level, 0);
});
test('interval segments add up', () => { const s = make().program.sessions.run.ladder[1]; assert.equal(E.cardioMinutes(s), 32); assert.equal(E.cardioSegments(s).filter((x) => x.hard).length, 8); });
test('a coach plan wins and its gaps are filled in', () => {
  const c = make(); c.plans['2026-03-02'] = { date: '2026-03-02', session: 'a', coachNote: 'Easy', items: [{ ex: 'bench', load: 16, sets: 2 }, { ex: 'nope' }] };
  const p = E.planFor(c, '2026-03-02'); assert.equal(p.items.length, 1); assert.equal(p.items[0].load, 16); assert.deepEqual(p.items[0].goals, [8, 8]); assert.equal(p.items[0].rest, 60);
});
test('dumbbell exercises only share a pair at the same weight', () => {
  const c = make(); const items = (la, lb, other = 'raise') => [{ ex: 'bench', load: la, pair: 'A' }, { ex: other, load: lb, pair: 'A' }];
  assert.deepEqual(E.dropMixedPairs(c, items(14, 14)).map((i) => i.pair), ['A', 'A']);
  assert.deepEqual(E.dropMixedPairs(c, items(14, 4)).map((i) => i.pair), ['', '']);
  assert.deepEqual(E.dropMixedPairs(c, items(14, 2, 'pull')).map((i) => i.pair), ['A', 'A'], 'a band or bodyweight partner is fine');
  c.plans['2026-03-02'] = { date: '2026-03-02', session: 'b', items: [{ ex: 'bench', load: 14, pair: 'A' }, { ex: 'raise', load: 4, pair: 'A' }] };
  assert.ok(E.planFor(c, '2026-03-02').items.every((i) => !i.pair), 'a coach plan follows the same rule');
});
test('optional sessions stay out of the schedule, rotation, streak and deload', () => {
  const c = make(); c.logs = [log('2026-03-02', 'abs', { step: [[0, 12, 2]] }, { type: 'extra' })];
  assert.equal(E.sessionFor(c, '2026-03-02'), 'a'); assert.equal(E.nextInRotation(c, '2026-03-04'), 'a');
  assert.equal(E.streakWeeks(c, '2026-03-02'), 0); assert.equal(E.deloadStatus(c, '2026-06-01').active, false);
  assert.equal(E.buildSession(c, 'abs', '2026-03-04').type, 'extra'); assert.deepEqual(E.validateLog(c.logs[0], c), []);
});
test('a pair shares one rest, so it takes less time than straight sets', () => {
  const c = make(); const it = (ex, pair) => ({ ex, sets: 3, goals: [10, 10, 10], rest: 180, pair });
  const min = (p) => E.estimateMinutes(c, { type: 'strength', items: [it('bench', p), it('pull', p)] });
  assert.equal(min('') - min('A'), 9);
});
test('validation catches what an AI might get wrong', () => {
  const c = make();
  assert.deepEqual(E.validatePlan({ date: '2026-03-02', session: 'a', items: [{ ex: 'bench', load: 14, sets: 3, reps: [8, 12] }] }, c), []);
  assert.equal(E.validatePlan({ date: '2026-02-30', session: 'x', items: [{ ex: 'zz', load: '14kg', reps: [12, 8] }] }, c).length, 5);
  assert.deepEqual(E.validateProgram(c.program, c.exercises), []);
  assert.deepEqual(E.validateLog(log('2026-03-02', 'a', bench([[14, 8, 2]])), c, 'logs/2026-03-02-a.json'), []);
});
test('twelve simulated weeks: loads climb steadily and never leap', () => {
  const c = make(); let strength = 14 * (1 + 9.5 / 30), d = '2026-01-05', i = 0, prev = 14, deloads = 0;
  for (; d < '2026-03-30'; d = E.addDays(d, 1)) {
    const id = E.sessionFor(c, d); if (!['a', 'b'].includes(id)) continue;
    const plan = E.buildSession(c, id, d); deloads += plan.deload;
    const t = plan.items.find((x) => x.ex === 'bench');
    assert.ok(t.load - prev <= 3, `leap ${prev} -> ${t.load}`); assert.ok(t.sets <= 4);
    const sets = t.goals.map((g, k) => { const cap = Math.floor(30 * (strength / t.load - 1)) - k; const reps = Math.max(1, Math.min(g, cap)); return [t.load, reps, Math.max(0, cap - reps)]; });
    c.logs.push({ ...log(d, id, bench(sets)), deload: plan.deload });
    if (!plan.deload) prev = t.load; strength *= 1.006; i++;
  }
  assert.ok(i >= 34); assert.ok(prev >= 16 && prev <= 20, `ended at ${prev}`); assert.ok(deloads > 0);
});
