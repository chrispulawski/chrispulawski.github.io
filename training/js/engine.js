// Training engine. Pure functions, no DOM, no network.
// Used by the app and, as a copy, by tools/coach.mjs in the training-data repo.
// It holds no program: everything it prescribes is computed from
// program.json, exercises.json, baselines.json and the logged workouts.

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_NAMES = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday',
  fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
};

// ---------- dates (plain YYYY-MM-DD strings, so no time zone surprises) ----------
const toUtc = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const addDays = (d, n) => new Date(toUtc(d) + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 864e5);
export const weekday = (d) => DAYS[(new Date(toUtc(d)).getUTCDay() + 6) % 7];
export const weekStart = (d) => addDays(d, -DAYS.indexOf(weekday(d)));
export function localToday(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// ---------- small helpers ----------
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const num = (x, fallback = 0) => (Number.isFinite(+x) && x !== null && x !== '' ? +x : fallback);
const roundTo = (x, step) => Math.round(x / step) * step;
const tidy = (x) => +(+x).toFixed(2);

export const isKg = (ex) => ex?.load === 'kg';
export const isLevels = (ex) => ex?.load === 'levels';

/** Estimated one-rep max (Epley), counting reps left in reserve as reps. */
export function e1rm(load, reps, rir = 0) {
  if (!(load > 0) || !(reps > 0)) return 0;
  return load * (1 + Math.min(reps + num(rir), 36) / 30);
}
/** Reps you should manage at a load while leaving `rir` in reserve. */
export const predictReps = (max, load, rir) => 30 * (max / load - 1) - rir;

export function loadText(ex, load) {
  if (isKg(ex)) return `${tidy(num(load))} kg`;
  if (isLevels(ex)) return ex.levels[clamp(Math.round(num(load)), 0, ex.levels.length - 1)];
  return 'Bodyweight';
}
export const unitText = (ex) => (ex?.unit === 'sec' ? 's' : 'reps');

/** Knee score that counts for a workout: the worse of during and next morning. */
export function kneeScore(log) {
  const k = log?.knee;
  if (!k) return null;
  const v = [k.during, k.nextMorning].filter((x) => x !== null && x !== undefined && x !== '');
  return v.length ? Math.max(...v.map(Number)) : null;
}

const doneSets = (entry) => (entry?.sets || []).filter((s) => s.done && num(s.reps) > 0);
export const hasWork = (log) =>
  !!log && log.status !== 'skipped' &&
  (log.type === 'cardio' ? log.status === 'done' : log.status === 'done' || (log.entries || []).some((e) => doneSets(e).length));

/** Logs that count, oldest first, strictly before `date` when given. */
export function pastLogs(ctx, date) {
  return ctx.logs
    .filter((l) => hasWork(l) && (!date || l.date < date))
    .sort((a, b) => (a.date + (a.startedAt || '')).localeCompare(b.date + (b.startedAt || '')));
}

/** Every performance of an exercise, oldest first. */
export function history(ctx, exId, date) {
  const out = [];
  for (const log of pastLogs(ctx, date)) {
    for (const entry of log.entries || []) {
      if (entry.ex !== exId) continue;
      const sets = doneSets(entry);
      if (!sets.length) continue;
      out.push({
        date: log.date, logId: log.id, deload: !!log.deload, knee: kneeScore(log),
        note: entry.note || '', sets: sets.map((s) => ({ load: num(s.load), reps: num(s.reps), rir: num(s.rir, 2) })),
      });
    }
  }
  return out;
}

/** One comparable number per performance: best est. 1RM, or best reps. */
export function score(ex, perf) {
  if (isKg(ex)) return Math.max(...perf.sets.map((s) => e1rm(s.load, s.reps, s.rir)));
  const level = isLevels(ex) ? 100 : 0;
  return Math.max(...perf.sets.map((s) => s.load * level + s.reps + s.rir));
}

/** 'new' | 'up' | 'flat' | 'down' plus percent change over the last exposures. */
export function trend(ctx, exId, date) {
  const ex = ctx.exercises[exId];
  const h = history(ctx, exId, date).filter((p) => !p.deload).slice(-6);
  if (!ex || h.length < 3) return { state: 'new', pct: 0, count: h.length };
  const v = h.map((p) => score(ex, p));
  const recent = Math.max(...v.slice(-2));
  const before = Math.max(...v.slice(0, -2));
  const pct = before ? ((recent - before) / before) * 100 : 0;
  if (pct <= -4) return { state: 'down', pct, count: h.length };
  if (h.length >= 5 && Math.max(...v.slice(-3)) <= Math.max(...v.slice(0, -3)) * 1.005) return { state: 'flat', pct, count: h.length };
  return { state: 'up', pct, count: h.length };
}

// ---------- weekly volume ----------
/** Hard sets per muscle between two dates. A helper muscle counts as its share (0.5). */
export function weeklySets(ctx, from, to) {
  const out = {};
  for (const m of Object.keys(ctx.program.rules.weeklySets)) out[m] = 0;
  for (const log of ctx.logs) {
    if (!hasWork(log) || log.date < from || log.date > to) continue;
    for (const entry of log.entries || []) addSets(out, ctx.exercises[entry.ex], doneSets(entry).length);
  }
  return out;
}
function addSets(out, ex, n) {
  for (const [m, share] of Object.entries(ex?.muscles || {})) if (m in out) out[m] += n * share;
}
/** Sets per muscle the program plans for one full rotation. */
export function plannedSets(ctx) {
  const out = {};
  for (const m of Object.keys(ctx.program.rules.weeklySets)) out[m] = 0;
  for (const id of ctx.program.rotation) {
    for (const it of ctx.program.sessions[id]?.items || []) addSets(out, ctx.exercises[it.ex], it.sets);
  }
  return out;
}

// ---------- deload ----------
export function deloadStatus(ctx, date) {
  const rules = ctx.program.rules.deload;
  const strength = pastLogs(ctx, date).filter((l) => l.type === 'strength');
  if (!strength.length) return { active: false, reason: '', weeks: 0 };

  const deloads = strength.filter((l) => l.deload);
  if (deloads.length) {
    // first workout of the most recent deload block
    let start = deloads[deloads.length - 1].date;
    for (const l of deloads) if (daysBetween(l.date, start) < 7 && l.date < start) start = l.date;
    const since = daysBetween(start, date);
    if (since < 7) return { active: true, reason: 'Deload week in progress.', weeks: 0 };
  }

  // A week or more without strength work is already a rest.
  let blockStart = strength[0].date;
  for (let i = 0; i < strength.length; i++) {
    if (strength[i].deload) blockStart = addDays(strength[i].date, 1);
    else if (i && daysBetween(strength[i - 1].date, strength[i].date) >= 8) blockStart = strength[i].date;
  }
  if (daysBetween(strength[strength.length - 1].date, date) >= 8) return { active: false, reason: '', weeks: 0 };
  const weeks = Math.floor(daysBetween(blockStart, date) / 7);

  const lifts = new Set(ctx.program.rotation.flatMap((id) => (ctx.program.sessions[id]?.items || []).map((i) => i.ex)));
  const falling = weeks >= rules.minWeeks ? [...lifts].filter((id) => trend(ctx, id, date).state === 'down') : [];
  if (falling.length >= rules.fallingLifts) {
    return { active: true, weeks, reason: `${falling.length} lifts are going backwards, a sign of built-up fatigue.` };
  }
  if (weeks >= rules.maxWeeks) return { active: true, weeks, reason: `${weeks} weeks of hard training in a row.` };
  return { active: false, reason: '', weeks };
}

// ---------- knee rules ----------
/** Picks the exercise variation the knees currently allow. */
function kneeChoice(ctx, slot, date) {
  const ex = ctx.exercises[slot.ex];
  const rules = ctx.program.rules.knee;
  if (!ex || !(ex.knee >= 2) || !ctx.exercises[ex.easier]) return { ex: slot.ex };
  const hard = history(ctx, slot.ex, date).filter((p) => p.knee !== null);
  const last = hard[hard.length - 1];
  if (!last) return { ex: slot.ex };
  const prev = hard[hard.length - 2];
  const bad = last.knee >= rules.regressAt || (last.knee >= rules.holdAt && prev && prev.knee >= rules.holdAt);
  if (!bad) return { ex: slot.ex };
  const calm = history(ctx, ex.easier, date).filter((p) => p.date > last.date && p.knee !== null && p.knee <= rules.okUpTo);
  if (calm.length < rules.calmSessionsToReturn) {
    return { ex: ex.easier, why: `Knee discomfort reached ${last.knee}/10 last time with ${ex.name.toLowerCase()}, so this easier version takes its place until ${rules.calmSessionsToReturn} calm sessions.` };
  }
  return { ex: slot.ex, returning: true, why: 'Knees have been calm, so this one is back at a lighter load.' };
}

// ---------- the prescription for one exercise ----------
export function nextTarget(ctx, slot, date, opts = {}) {
  const choice = opts.keepExercise ? { ex: slot.ex } : kneeChoice(ctx, slot, date);
  const ex = ctx.exercises[choice.ex];
  if (!ex) return null;
  const rules = ctx.program.rules;
  const [lo, hi] = choice.ex === slot.ex ? slot.reps : ex.reps || slot.reps;
  const rir = slot.rir ?? 2;
  const step = ex.step || 1;
  const kg = isKg(ex);
  const maxLevel = isLevels(ex) ? ex.levels.length - 1 : 0;

  const t = {
    ex: choice.ex, sets: slot.sets, load: 0, reps: [lo, hi], goals: [], rir,
    rest: slot.rest ?? ex.rest ?? 90, pair: slot.pair || '', change: 'hold', why: '', last: null,
  };

  const h = history(ctx, choice.ex, date);
  const work = h.filter((p) => !p.deload);
  let last = work[work.length - 1];
  const base = ctx.baselines[choice.ex];
  if (!last && base) last = { date: null, knee: null, sets: base.sets.map((s) => ({ load: num(s.load), reps: num(s.reps), rir: num(s.rir, 1) })) };

  // First time: a cautious start, then calibrate from what gets logged.
  if (!last) {
    t.load = num(ex.start);
    t.goals = Array(t.sets).fill(lo);
    t.change = 'new';
    t.why = kg
      ? `First time. ${tidy(t.load)} kg is a cautious guess. Change it until you finish with about ${rir + 1} reps left.`
      : 'First time. Learn the movement and stop well before it gets ugly.';
    return finish();
  }

  const top = Math.max(...last.sets.map((s) => s.load));
  const main = last.sets.filter((s) => s.load === top);
  t.last = { date: last.date, load: top, reps: last.sets.map((s) => s.reps), rir: tidy(mean(last.sets.map((s) => s.rir))) };
  t.load = top;
  const capacity = main.map((s) => s.reps + s.rir);
  const avgRir = mean(main.map((s) => s.rir));
  // Top of the range: first set there, the others at most one rep behind.
  const allTop = main.length >= Math.min(slot.sets, 2) && main[0].reps >= hi && main.every((s) => s.reps >= hi - 1);
  const kneeHold = ex.knee >= 1 && last.knee !== null && last.knee >= rules.knee.holdAt;
  const gap = last.date ? daysBetween(last.date, date) : 0;
  const tr = trend(ctx, choice.ex, date);

  const goalsAt = (bump) => {
    const g = [];
    for (let i = 0; i < t.sets; i++) {
      const cap = i < capacity.length ? capacity[i] : Math.max(capacity[capacity.length - 1] - (i - capacity.length + 1), 1);
      g.push(clamp(Math.round(cap - rir + bump), Math.max(1, lo - 2), hi));
    }
    return g;
  };
  const goalsFor = (max, load) => {
    const first = clamp(Math.floor(predictReps(max, load, rir)), lo, hi);
    return Array.from({ length: t.sets }, (_, i) => Math.max(lo, first - i));
  };

  if (choice.returning) {
    t.load = kg ? Math.max(step, Math.floor((top * 0.8) / step) * step) : Math.max(0, top - 1);
    t.goals = Array(t.sets).fill(lo);
    t.change = 'down';
    t.why = choice.why;
    return finish();
  }
  if (gap >= rules.layoffDays) {
    t.load = kg ? Math.max(step, Math.floor((top * 0.9) / step) * step) : top;
    t.goals = Array(t.sets).fill(lo);
    t.change = 'down';
    t.why = `${gap} days since the last time, so ease back in. It returns quickly.`;
    return finish();
  }
  if (kneeHold) {
    t.goals = goalsAt(0);
    t.why = `Knees were ${last.knee}/10 last time. Same load, and use only the range that stays comfortable.`;
    return finish();
  }

  if (kg && top > 0) {
    const minMax = Math.min(...main.map((s) => e1rm(s.load, s.reps, s.rir)));
    const firstMax = e1rm(main[0].load, main[0].reps, main[0].rir);

    // Far too light, which is common while calibrating a new exercise.
    if (predictReps(minMax, top, rir) >= hi + 2) {
      const mid = (lo + hi) / 2;
      const fit = minMax / (1 + (mid + rir) / 30);
      const cap = Math.max(top + step, Math.floor((top * 1.25) / step) * step);
      const load = clamp(Math.floor(fit / step) * step, top, cap);
      if (load > top) {
        t.load = load;
        t.goals = goalsFor(minMax, load);
        t.change = 'up';
        t.why = `You had more in the tank than planned, so up ${tidy(load - top)} kg.`;
        return finish();
      }
    }
    if (allTop && avgRir >= rir - 1) {
      const load = top + step;
      if (predictReps(minMax, load, Math.max(0, rir - 1)) >= lo - 1) {
        t.load = load;
        t.goals = goalsFor(minMax, load);
        t.change = 'up';
        t.why = `You reached the top of the range, so up ${tidy(step)} kg.`;
      } else {
        // The next dumbbell is a big jump in percent: earn it with extra reps first.
        const g = Math.min(30, Math.min(...main.map((s) => s.reps)) + 1);
        t.goals = Array(t.sets).fill(g);
        t.reps = [lo, Math.max(hi, g)];
        t.change = 'reps';
        t.why = `${tidy(load)} kg would be a ${Math.round((step / top) * 100)}% jump. Build a few extra reps first.`;
      }
      return finish();
    }
    // Too heavy to reach the range with the planned reserve.
    const twoDown = work.length >= 2 && work.slice(-2).every((p) => p.sets[0].reps < lo);
    if (predictReps(firstMax, top, Math.max(0, rir - 1)) < lo - 1 || twoDown || tr.state === 'down') {
      const load = Math.max(step, Math.min(top - step, Math.floor((top * 0.9) / step) * step));
      if (load < top) {
        t.load = load;
        t.goals = goalsFor(firstMax, load);
        t.change = 'down';
        t.why = tr.state === 'down'
          ? 'This lift has slipped for a while. Step back, then build up again.'
          : `Reps fell below ${lo}. A lighter load puts you back in the range.`;
        return finish();
      }
    }
  } else if (allTop && avgRir >= rir - 1) {
    if (isLevels(ex) && top < maxLevel) {
      t.load = top + 1;
      t.goals = Array(t.sets).fill(lo);
      t.change = 'up';
      t.why = `You reached the top of the range. Next step: ${ex.levels[t.load].toLowerCase()}.`;
      return finish();
    }
    t.goals = Array(t.sets).fill(hi);
    t.why = ctx.exercises[ex.harder]
      ? `You own this one. ${ctx.exercises[ex.harder].name} is the next step when you want it.`
      : 'At the top of the range. Slow it down to keep it hard.';
    return finish();
  }

  t.goals = goalsAt(1);
  // Once added, the extra set stays until the load goes up.
  const keepExtra = last.date && main.length > slot.sets;
  if ((tr.state === 'flat' || keepExtra) && !opts.noExtraSet && volumeRoom(ctx, ex)) {
    t.sets += 1;
    t.goals = goalsAt(1);
    t.change = 'set';
    t.why = 'Progress had stalled, so one extra set until the load goes up.';
  } else if (avgRir < rir - 0.9) {
    t.why = `Last time went close to failure. Keep about ${rir} in reserve and the reps will still climb.`;
  } else {
    t.change = 'reps';
    t.why = 'Same load. Aim for one more rep where you can.';
  }
  return finish();

  function finish() {
    if (choice.why && t.why !== choice.why) t.why = `${choice.why} ${t.why}`;
    if (opts.deload) {
      t.sets = Math.max(1, Math.ceil(t.sets / 2));
      const from = t.last ? t.last.load : t.load;
      t.load = kg && from > step ? Math.max(step, roundTo(from * 0.9, step)) : from;
      t.goals = Array(t.sets).fill(lo);
      t.rir = Math.max(4, rir);
      t.change = 'deload';
      t.why = 'Deload: half the sets, a little lighter, nothing near failure.';
    } else if (opts.tired && t.sets > 2) {
      t.sets -= 1;
      t.why += ' One set less today because you feel tired.';
    }
    t.goals = t.goals.slice(0, t.sets);
    while (t.goals.length < t.sets) t.goals.push(t.goals[t.goals.length - 1] ?? lo);
    t.load = tidy(t.load);
    return t;
  }
}

/** Extra sets are only added while every main muscle stays under its weekly ceiling. */
function volumeRoom(ctx, ex) {
  const planned = plannedSets(ctx);
  const main = Object.entries(ex.muscles || {}).filter(([, s]) => s >= 1).map(([m]) => m);
  return main.length > 0 && main.every((m) => planned[m] + 1 <= (ctx.program.rules.weeklySets[m]?.[1] ?? 0));
}

// ---------- cardio ladder ----------
export function cardioLevel(ctx, sessionId, date) {
  const s = ctx.program.sessions[sessionId];
  const ladder = s?.ladder || [];
  const rules = ctx.program.rules;
  const logs = pastLogs(ctx, date).filter((l) => l.session === sessionId && l.cardio);
  let level = 0, streak = 0, why = 'Starting point. It gets longer once this feels easy.';
  for (const l of logs) {
    if (Number.isFinite(l.cardio.level) && l.cardio.level !== level) { level = clamp(l.cardio.level, 0, ladder.length - 1); streak = 0; }
    const knee = kneeScore(l);
    if (knee !== null && knee >= rules.knee.holdAt + 1) {
      level = Math.max(0, level - 1); streak = 0;
      why = `Knees were ${knee}/10 last time, so one step back.`;
    } else if (knee !== null && knee > rules.knee.okUpTo) {
      streak = 0; why = `Knees were ${knee}/10 last time. Repeat this step until they are calm.`;
    } else if (l.cardio.completed === false || num(l.effort) > (s.maxEffort ?? 9)) {
      streak = 0; why = 'Repeat this step until it feels manageable.';
    } else {
      streak += 1; why = `Good session. ${s.advanceAfter - streak} more like it and the next step opens.`;
      if (streak >= s.advanceAfter && level < ladder.length - 1) { level += 1; streak = 0; why = 'Two solid sessions in a row, so one step up.'; }
      else if (streak >= s.advanceAfter) why = 'Top of this ladder. Hold it, or ask your coach for a new one.';
    }
  }
  return { level, why, step: ladder[level] };
}

/** Expands a ladder step into timed segments for the guided timer. */
export function cardioSegments(step) {
  if (!step) return [];
  if (!step.repeat) return [{ label: step.name, sec: step.minutes * 60, hard: false }];
  const out = [];
  if (step.warm) out.push({ label: 'Warm-up walk', sec: step.warm * 60, hard: false });
  for (let i = 0; i < step.repeat; i++) {
    out.push({ label: step.work.label, sec: step.work.sec, hard: true, round: i + 1, of: step.repeat });
    if (step.ease && (i < step.repeat - 1 || !step.cool)) out.push({ label: step.ease.label, sec: step.ease.sec, hard: false });
  }
  if (step.cool) out.push({ label: 'Cool-down walk', sec: step.cool * 60, hard: false });
  return out;
}
export const cardioMinutes = (step) => Math.round(cardioSegments(step).reduce((s, x) => s + x.sec, 0) / 60);

// ---------- pairs ----------
/** Two dumbbell exercises may only share a pair at the same weight. Nobody re-plates between every set. */
export function dropMixedPairs(ctx, items, loadOf = (it) => it.load) {
  for (const key of new Set(items.map((i) => i.pair).filter(Boolean))) {
    const group = items.filter((i) => i.pair === key);
    if (new Set(group.filter((i) => isKg(ctx.exercises[i.ex])).map(loadOf)).size > 1) for (const i of group) i.pair = '';
  }
  return items;
}

// ---------- which session, and the full plan for it ----------
export function nextInRotation(ctx, date) {
  const rot = ctx.program.rotation;
  const done = pastLogs(ctx, date).filter((l) => rot.includes(l.session));
  return done.length ? rot[(rot.indexOf(done[done.length - 1].session) + 1) % rot.length] : rot[0];
}

/** Session id for a date. Future strength days step through the rotation. */
export function sessionFor(ctx, date, today = date) {
  const slot = ctx.program.schedule[weekday(date)];
  if (slot !== 'strength') return ctx.program.sessions[slot] ? slot : null;
  const rot = ctx.program.rotation;
  let i = rot.indexOf(nextInRotation(ctx, date > today ? addDays(today, 1) : date));
  if (date > today) {
    const todayDone = ctx.logs.some((l) => l.date === today && rot.includes(l.session) && hasWork(l));
    for (let d = today; d < date; d = addDays(d, 1)) {
      if (ctx.program.schedule[weekday(d)] === 'strength' && !(d === today && todayDone)) i += 1;
    }
  }
  return rot[i % rot.length];
}

export function buildSession(ctx, sessionId, date, opts = {}) {
  const s = ctx.program.sessions[sessionId];
  if (!s) return null;
  const plan = { date, session: sessionId, title: s.name, type: s.type, source: 'engine', deload: false, coachNote: '' };
  if (s.type === 'cardio') {
    const c = cardioLevel(ctx, sessionId, date);
    return { ...plan, cardio: { level: c.level, step: c.step, mode: s.mode || 'walk' }, coachNote: `${s.note || ''} ${c.why}`.trim(), minutes: cardioMinutes(c.step), items: [] };
  }
  const deload = s.type === 'strength' ? (opts.deload ?? deloadStatus(ctx, date).active) : false;
  plan.deload = deload;
  plan.items = (s.items || [])
    .map((slot) => nextTarget(ctx, slot, date, { deload, tired: opts.tired, noExtraSet: opts.tired || s.type !== 'strength' }))
    .filter(Boolean);
  dropMixedPairs(ctx, plan.items);
  plan.minutes = estimateMinutes(ctx, plan);
  plan.coachNote = deload ? `Deload week. ${deloadStatus(ctx, date).reason} Leave feeling fresh.`.replace('  ', ' ') : sessionNote(ctx, plan, s);
  return plan;
}

function sessionNote(ctx, plan, s) {
  const up = plan.items.filter((i) => i.change === 'up').map((i) => ctx.exercises[i.ex].name);
  if (up.length) return `Going up today: ${up.join(', ')}.`;
  return s.note || '';
}

export function estimateMinutes(ctx, plan) {
  // Rest comes after every set, or after both sets of a pair. The last one does not count.
  const strength = plan.type === 'strength', setup = plan.type === 'mobility' ? 8 : 15;
  let sec = strength ? 300 : 0;
  const groups = new Map();
  plan.items.forEach((it, i) => {
    const k = it.pair || `#${i}`;
    groups.set(k, [...(groups.get(k) || []), it]);
  });
  for (const items of groups.values()) {
    for (const it of items) {
      const ex = ctx.exercises[it.ex];
      const one = ex.unit === 'sec' ? mean(it.goals) : mean(it.goals) * 3.5;
      sec += it.sets * (one * (ex.perSide ? 2 : 1) + setup);
    }
    sec += Math.max(...items.map((it) => it.sets)) * Math.max(...items.map((it) => it.rest));
  }
  return Math.max(1, Math.round((sec - (plan.items.at(-1)?.rest || 0)) / 60));
}

/** The plan for a date: one written by a coach wins, otherwise computed fresh. */
export function planFor(ctx, date, opts = {}) {
  const written = ctx.plans[date];
  if (written && (!opts.session || opts.session === written.session)) return completePlan(ctx, written, date);
  const id = opts.session || sessionFor(ctx, date, opts.today || date);
  return id ? buildSession(ctx, id, date, opts) : null;
}

/** Fills gaps in a hand-written or AI-written plan. */
export function completePlan(ctx, plan, date) {
  const s = ctx.program.sessions[plan.session];
  const p = { type: s?.type || 'strength', title: s?.name || 'Workout', deload: false, coachNote: '', source: 'coach', ...plan, date };
  if (p.type === 'cardio') {
    const c = s ? cardioLevel(ctx, plan.session, date) : { level: 0 };
    p.cardio = { mode: s?.mode || 'walk', level: c.level, step: c.step, ...(plan.cardio || {}) };
    if (plan.cardio && Number.isFinite(plan.cardio.level) && !plan.cardio.step) p.cardio.step = s?.ladder?.[plan.cardio.level];
    p.minutes ??= cardioMinutes(p.cardio.step);
    p.items = [];
    return p;
  }
  p.items = (plan.items || []).filter((i) => ctx.exercises[i.ex]).map((i) => {
    const ex = ctx.exercises[i.ex];
    const slot = (s?.items || []).find((x) => x.ex === i.ex);
    const reps = i.reps || slot?.reps || ex.reps || [8, 12];
    const auto = nextTarget(ctx, { ex: i.ex, sets: i.sets || slot?.sets || 3, reps, rir: i.rir ?? slot?.rir ?? 2, rest: i.rest ?? slot?.rest, pair: i.pair ?? slot?.pair }, date, { keepExercise: true, noExtraSet: true });
    const goals = i.goals || (i.load !== undefined && num(i.load) !== auto.load ? Array(auto.sets).fill(reps[0]) : auto.goals);
    return { ...auto, change: i.change || 'coach', why: i.why || auto.why, load: i.load ?? auto.load, goals: Array.from({ length: auto.sets }, (_, n) => goals[n] ?? goals[goals.length - 1]) };
  });
  dropMixedPairs(ctx, p.items);
  p.minutes ??= estimateMinutes(ctx, p);
  return p;
}

export function newLog(plan, date, nowIso) {
  const log = {
    id: `${date}-${plan.session}`, date, session: plan.session, title: plan.title, type: plan.type,
    status: 'in_progress', source: 'app', deload: !!plan.deload, startedAt: nowIso, finishedAt: null,
    minutes: null, effort: null, knee: { during: null, nextMorning: null }, notes: '', coachNote: plan.coachNote || '',
  };
  if (plan.type === 'cardio') {
    log.cardio = { mode: plan.cardio.mode, level: plan.cardio.level, step: plan.cardio.step, completed: true, km: null };
    log.entries = [];
  } else {
    log.entries = plan.items.map(entryFrom);
  }
  return log;
}
export function entryFrom(it) {
  return {
    ex: it.ex, pair: it.pair || '', note: '',
    target: { sets: it.sets, load: it.load, reps: it.reps, goals: it.goals, rir: it.rir, rest: it.rest, change: it.change, why: it.why, last: it.last },
    sets: it.goals.map((g) => ({ load: it.load, reps: g, rir: it.rir, done: false })),
  };
}

// ---------- what a coach would notice ----------
export function insights(ctx, date) {
  const out = [];
  const add = (kind, text) => out.push({ kind, text });
  const logs = pastLogs(ctx, addDays(date, 1));
  if (!logs.length) { add('info', 'No workouts logged yet. Your current loads are set as the starting point.'); return out; }

  const d = deloadStatus(ctx, date);
  if (d.active) add('warn', `Deload: ${d.reason}`);

  const knees = logs.slice(-6).map(kneeScore).filter((x) => x !== null);
  const rules = ctx.program.rules;
  if (knees.length && knees[knees.length - 1] >= rules.knee.regressAt) add('warn', `Knee discomfort hit ${knees[knees.length - 1]}/10. Knee-heavy work steps down automatically.`);
  else if (knees.length >= 3 && knees.every((k) => k <= rules.knee.okUpTo)) add('good', 'Knees calm through recent sessions.');

  const ids = new Set(logs.flatMap((l) => (l.entries || []).map((e) => e.ex)));
  for (const id of ids) {
    const ex = ctx.exercises[id];
    if (!ex || ex.group === 'mobility') continue;
    const t = trend(ctx, id, addDays(date, 1));
    if (t.state === 'up' && t.count >= 4 && t.pct >= 3) add('good', isKg(ex) ? `${ex.name}: estimated strength up ${t.pct.toFixed(0)}%.` : `${ex.name}: clearly stronger than a few sessions ago.`);
    if (t.state === 'flat') {
      const last = history(ctx, id).at(-1);
      const topped = !isKg(ex) && last.sets.every((s) => s.reps >= (ex.reps?.[1] ?? 99) - 1);
      add('info', topped && ctx.exercises[ex.harder] ? `${ex.name}: you own it. Swap to ${ctx.exercises[ex.harder].name.toLowerCase()} when ready.` : `${ex.name}: flat for ${t.count} sessions.`);
    }
    if (t.state === 'down') add('warn', `${ex.name}: slipping. Check sleep and food.`);
  }

  const first = logs[0].date;
  const thisWeek = weekStart(date);
  if (first < addDays(thisWeek, -6)) {
    const lastWeek = weeklySets(ctx, addDays(thisWeek, -7), addDays(thisWeek, -1));
    const low = Object.entries(rules.weeklySets).filter(([m, [min]]) => lastWeek[m] < min).map(([m]) => m);
    if (low.length) add('info', `Under target last week: ${low.join(', ')}.`);
  }
  return out;
}

export function streakWeeks(ctx, date) {
  const need = Math.max(1, ctx.program.rotation.length);
  let n = 0;
  for (let w = weekStart(date); ; w = addDays(w, -7)) {
    const c = ctx.logs.filter((l) => l.type === 'strength' && hasWork(l) && l.date >= w && l.date <= addDays(w, 6)).length;
    if (c >= need) n += 1;
    else if (w !== weekStart(date)) return n;
  }
}

// ---------- validation, used before saving AI-written files ----------
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !Number.isNaN(toUtc(d)) && addDays(d, 0) === d;
export function validateLog(log, ctx, path) {
  const e = [];
  if (!isDate(log.date)) e.push('date must be YYYY-MM-DD');
  if (!['strength', 'cardio', 'mobility', 'extra'].includes(log.type)) e.push(`unknown type "${log.type}"`);
  if (!['in_progress', 'done', 'skipped'].includes(log.status)) e.push(`unknown status "${log.status}"`);
  if (path && path !== `logs/${log.id}.json`) e.push(`file name must match id "${log.id}"`);
  if (log.id && log.date && !String(log.id).startsWith(log.date)) e.push('id must start with the date');
  for (const k of ['during', 'nextMorning']) {
    const v = log.knee?.[k];
    if (v !== null && v !== undefined && !(typeof v === 'number' && v >= 0 && v <= 10)) e.push(`knee.${k} must be 0-10 or null`);
  }
  for (const [i, x] of (log.entries || []).entries()) {
    if (!ctx.exercises[x.ex]) e.push(`entries[${i}]: unknown exercise "${x.ex}"`);
    for (const [j, s] of (x.sets || []).entries()) {
      if (![s.load, s.reps].every((v) => typeof v === 'number' && v >= 0)) e.push(`entries[${i}].sets[${j}]: load and reps must be numbers`);
      if (typeof s.done !== 'boolean') e.push(`entries[${i}].sets[${j}]: done must be true or false`);
    }
  }
  return e;
}
export function validatePlan(plan, ctx, path) {
  const e = [];
  if (!isDate(plan.date)) e.push('date must be YYYY-MM-DD');
  if (path && path !== `plans/${plan.date}.json`) e.push('file name must be the date');
  if (!ctx.program.sessions[plan.session]) e.push(`unknown session "${plan.session}"`);
  for (const [i, x] of (plan.items || []).entries()) {
    if (!ctx.exercises[x.ex]) e.push(`items[${i}]: unknown exercise "${x.ex}"`);
    if (x.load !== undefined && typeof x.load !== 'number') e.push(`items[${i}]: load must be a number`);
    if (x.reps && !(Array.isArray(x.reps) && x.reps.length === 2 && x.reps[0] <= x.reps[1])) e.push(`items[${i}]: reps must be [low, high]`);
    if (x.sets !== undefined && !(Number.isInteger(x.sets) && x.sets >= 1 && x.sets <= 10)) e.push(`items[${i}]: sets must be 1-10`);
    if (x.goals && !(Array.isArray(x.goals) && x.goals.length && x.goals.every((g) => typeof g === 'number'))) e.push(`items[${i}]: goals must be a list of numbers`);
  }
  return e;
}
export function validateProgram(program, exercises) {
  const e = [];
  for (const id of program.rotation || []) if (!program.sessions[id]) e.push(`rotation: unknown session "${id}"`);
  for (const d of DAYS) {
    const v = program.schedule?.[d];
    if (v !== 'strength' && v !== 'rest' && !program.sessions[v]) e.push(`schedule.${d}: unknown "${v}"`);
  }
  for (const [id, s] of Object.entries(program.sessions || {})) {
    if (s.type === 'cardio') { if (!s.ladder?.length) e.push(`${id}: cardio needs a ladder`); continue; }
    for (const it of s.items || []) {
      if (!exercises[it.ex]) e.push(`${id}: unknown exercise "${it.ex}"`);
      if (!(Array.isArray(it.reps) && it.reps[0] <= it.reps[1])) e.push(`${id}/${it.ex}: reps must be [low, high]`);
      if (!(it.sets >= 1 && it.sets <= 10)) e.push(`${id}/${it.ex}: sets must be 1-10`);
    }
  }
  for (const [id, x] of Object.entries(exercises)) {
    for (const k of ['easier', 'harder']) if (x[k] && !exercises[x[k]]) e.push(`exercises.${id}.${k}: unknown "${x[k]}"`);
    if (x.load === 'levels' && !x.levels?.length) e.push(`exercises.${id}: levels missing`);
  }
  return e;
}
