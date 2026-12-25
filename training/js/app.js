import * as E from './engine.js';
import * as V from './views.js';
import { Store, browserDisk } from './store.js';

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app'), sheet = $('#sheet'), live = $('#live');
const local = {
  get(k) { try { return JSON.parse(localStorage.getItem(`training:${k}`)); } catch { return null; } },
  set(k, v) { if (v === null) localStorage.removeItem(`training:${k}`); else localStorage.setItem(`training:${k}`, JSON.stringify(v)); },
};
const num = (s) => { const v = parseFloat(String(s).replace(',', '.')); return Number.isFinite(v) && v >= 0 ? v : null; };
const today = () => E.localToday();

const ui = {
  tab: 'today', today: today(), date: today(), month: today().slice(0, 7), logId: null, entry: null, set: null,
  session: null, feel: 'normal', previewing: false, noting: null, chartEx: local.get('chartEx'), open: new Set(),
  cardio: local.get('cardio'), timer: local.get('timer'),
  repo: `${location.hostname.split('.')[0] || 'you'}/training-data`, error: '', busy: false,
};
let config = local.get('config');

const store = new Store({ disk: browserDisk(), onChange: (what) => { if (what === 'data') { cache = null; requestRender(); } else paintSync(); } });
let cache = null;
const files = () => ({
  program: store.get('program.json'), exercises: store.get('exercises.json'), baselines: store.get('baselines.json') || {},
  profile: store.get('profile.json') || {}, body: store.get('body.json') || { entries: [] },
});
function ctx() {
  if (!cache) cache = { ...files(), logs: store.list('logs'), plans: Object.fromEntries(store.list('plans').map((p) => [p.date, p])) };
  return cache;
}

// ---------- sync ----------
let syncTimer;
const saveSoon = (ms = 6000) => { clearTimeout(syncTimer); syncTimer = setTimeout(() => store.sync(), ms); };
const syncState = () => ({ ...store.status, pending: store.pending() });
function paintSync() {
  const s = syncState();
  document.querySelectorAll('.sync').forEach((b) => {
    $('.dot', b).className = `dot ${s.state === 'error' ? 'bad' : s.pending || s.state === 'offline' ? 'wait' : ''}`;
    $('[data-live=sync]', b).textContent = V.syncText(s);
  });
  if (!ctx().program) render();
}
const saveLog = (log, ms) => { store.set(`logs/${log.id}.json`, log); saveSoon(ms); };
const logById = (id) => structuredClone(store.get(`logs/${id}.json`));

// ---------- render ----------
// Background changes must never redraw under a finger or a keyboard.
let waiting = false, pressing = false;
const typing = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) && app.contains(document.activeElement);
function requestRender() {
  if (waiting) return;
  waiting = true;
  const tryIt = () => { if (pressing || typing()) return setTimeout(tryIt, 300); if (waiting) render(); };
  requestAnimationFrame(tryIt);
}
function render() {
  waiting = false;
  if (!config) { app.innerHTML = V.connectView(ui); document.body.className = 'plain-page'; return; }
  const c = ctx(), sync = syncState();
  if (!c.program || !c.exercises) {
    const bad = sync.state === 'error' || sync.state === 'offline';
    app.innerHTML = `<main class="connect type-strength"><header class="field"><h1>${bad ? 'Could not load your data' : 'Loading your training'}</h1><p>${V.esc(bad ? sync.message : sync.state === 'ok' ? 'This repo has no program.json yet.' : 'First time on this device.')}</p></header><div class="wrap row"><button class="soft" data-act="sync">Try again</button><button class="link danger" data-act="disconnect">Use another key</button></div></main>`;
    return;
  }
  document.body.className = '';
  let html, type = 'rest';
  if (ui.tab === 'today') ({ html, type } = V.todayView(c, ui, sync));
  else if (ui.tab === 'calendar') html = V.calendarView(c, ui, sync);
  else if (ui.tab === 'progress') html = V.progressView(c, ui, sync);
  else html = V.planView(c, ui, sync, config);
  app.innerHTML = V.shell(ui, html, type, sync);
  document.querySelectorAll('.chart').forEach((el) => { V.drawChart(el); });
  tick();
}
const go = (patch) => { Object.assign(ui, patch); render(); scrollTo(0, 0); };
const say = (text) => { live.textContent = text; live.classList.add('show'); clearTimeout(say.t); say.t = setTimeout(() => live.classList.remove('show'), 3200); };
function openSheet(html) {
  sheet.innerHTML = `<button type="button" class="x" data-act="close" aria-label="Close">${V.icon('close')}</button>${html}`;
  if (!sheet.open) sheet.showModal();
}
const closeSheet = () => { if (sheet.open) sheet.close(); };

// ---------- timers, sound, screen ----------
let audio;
function wakeAudio() { try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state !== 'running') audio.resume(); } catch { /* no sound */ } }
function beep(times = 2) {
  navigator.vibrate?.([200, 100, 200]);
  if (!audio) return;
  for (let i = 0; i < times; i++) {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.25;
    o.frequency.value = 880; o.connect(g).connect(audio.destination);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.start(t); o.stop(t + 0.22);
  }
}
let lock;
async function keepAwake(on) {
  try { if (on && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } else if (!on && lock) { await lock.release(); } } catch { /* optional */ }
}
function setTimer(t) { ui.timer = t; local.set('timer', t); tick(); }
const startTimer = (sec, label) => { wakeAudio(); setTimer({ end: Date.now() + sec * 1000, total: sec, label }); };

const segAt = (segs, t) => { let i = 0; while (i < segs.length && t >= segs[i].sec) t -= segs[i++].sec; return { i, left: i < segs.length ? segs[i].sec - t : 0 }; };
const cardioElapsed = () => { const c = ui.cardio; return c ? c.base + (c.runAt ? (Date.now() - c.runAt) / 1000 : 0) : 0; };
let lastSeg = null;
function tick() {
  const bar = $('#timer'), t = ui.timer;
  if (t) {
    const left = (t.end - Date.now()) / 1000;
    if (left <= -4) setTimer(null);
    else {
      if (left <= 0 && !t.rang) { t.rang = true; local.set('timer', t); if (left > -2) beep(); }
      bar.hidden = false;
      $('b', bar).textContent = left > 0 ? V.fmtClock(Math.ceil(left)) : 'Go';
      $('span', bar).textContent = t.label;
      $('i', bar).style.transform = `scaleX(${Math.max(0, Math.min(1, left / t.total))})`;
    }
  }
  if (!ui.timer) bar.hidden = true;
  document.body.classList.toggle('timing', !!ui.timer);

  const box = $('[data-cardio]');
  if (ui.cardio) {
    const log = store.get(`logs/${ui.cardio.id}.json`);
    const segs = E.cardioSegments(log?.cardio?.step);
    if (!log || log.status === 'done') { ui.cardio = null; local.set('cardio', null); }
    else {
      const { i, left } = segAt(segs, cardioElapsed());
      if (lastSeg !== null && i !== lastSeg && ui.cardio?.runAt) beep(i >= segs.length ? 4 : segs[i].hard ? 3 : 1);
      lastSeg = i;
      if (box?.dataset.cardio === ui.cardio.id) {
        const s = segs[i];
        $('[data-live=seg]', box).textContent = s ? `${s.label}${s.of > 1 ? `, ${s.round} of ${s.of}` : ''}` : 'Session complete';
        $('[data-live=segclock]', box).textContent = V.fmtClock(Math.ceil(left));
        $('[data-live=segnext]', box).textContent = segs[i + 1] ? `Next: ${segs[i + 1].label}, ${V.fmtClock(segs[i + 1].sec)}` : s && segs.length > 1 ? 'Last part' : '';
        box.querySelectorAll('.segs i').forEach((el, k) => { el.classList.toggle('past', k < i); el.classList.toggle('cur', k === i); });
      }
    }
  } else lastSeg = null;
}
setInterval(tick, 250);

// ---------- workout helpers ----------
const currentLog = () => { const id = $('[data-log]')?.dataset.log; return id ? logById(id) : null; };
/** Next set to do. Stays inside a pair and alternates, then moves down the list. */
function nextUp(log, from = 0) {
  const open = (e) => e.sets.some((s) => !s.done);
  const groupOf = (i) => log.entries.map((e, k) => k).filter((k) => k === i || (log.entries[i].pair && log.entries[k].pair === log.entries[i].pair));
  const pick = (idx) => idx.filter((k) => open(log.entries[k])).sort((a, b) => log.entries[a].sets.filter((s) => s.done).length - log.entries[b].sets.filter((s) => s.done).length || a - b)[0];
  const here = log.entries[from] ? pick(groupOf(from)) : undefined;
  if (here !== undefined) return here;
  const first = log.entries.findIndex(open);
  return first === -1 ? null : pick(groupOf(first));
}
function startWorkout() {
  const c = ctx();
  const plan = E.planFor(c, ui.date, { today: ui.today, session: ui.session, tired: ui.feel === 'tired' }) || E.buildSession(c, ui.session, ui.date);
  const log = E.newLog(plan, ui.date, new Date().toISOString());
  log.feel = ui.feel;
  let n = 2; const base = log.id;
  while (store.get(`logs/${log.id}.json`)) log.id = `${base}-${n++}`;
  if (ui.date !== ui.today) log.startedAt = null;
  wakeAudio(); keepAwake(ui.date === ui.today);
  Object.assign(ui, { logId: log.id, entry: log.entries.length ? 0 : null, set: null, session: null, previewing: false });
  saveLog(log);
  go({});
}
const draftFor = (log) => {
  const [n, total] = V.countSets(log);
  const mins = log.startedAt && log.date === ui.today ? Math.min(240, Math.round((Date.now() - new Date(log.startedAt)) / 60000)) : null;
  const timed = log.cardio && ui.cardio?.id === log.id ? Math.round(cardioElapsed() / 60) : null;
  return { effort: log.effort, knee: log.knee?.during ?? null, minutes: log.minutes ?? (timed || (mins > 2 ? mins : log.cardio ? E.cardioMinutes(log.cardio.step) : null)), notes: log.notes, left: total - n };
};
let draft = null;
const readDraft = () => { const f = $('form[data-form=finish]', sheet); if (f) { draft.minutes = f.minutes.value; draft.notes = f.notes.value; } };
const program = () => structuredClone(store.get('program.json'));
const saveProgram = (p) => { store.set('program.json', p); saveSoon(1500); };

let picking = null; // what the exercise sheet will do with the choice
function pickExercise(opts, done) { picking = { ...opts, done }; openSheet(V.exerciseSheet(ctx(), opts)); }
const freshEntry = (id, pair = '', rest) => {
  const x = ctx().exercises[id];
  return E.entryFrom(E.nextTarget(ctx(), { ex: id, sets: 3, reps: x.reps || [8, 12], rir: 2, pair, rest }, ui.date, { keepExercise: true, noExtraSet: true }));
};

const acts = {
  tab: (d) => { Object.assign(ui, { logId: null, session: null, previewing: false }); if (d.id === 'today') ui.date = ui.today; if (d.id === 'calendar') ui.month = ui.date.slice(0, 7); go({ tab: d.id }); },
  sync: () => store.sync(),
  date: (d) => go({ date: d.date, logId: null, session: null, entry: null, set: null, previewing: false }),
  'shift-week': (d) => go({ date: E.addDays(ui.date, +d.n), logId: null, session: null, entry: null, set: null, previewing: false }),
  'go-date': (d) => go({ tab: 'today', date: d.date, logId: null, session: null, entry: null, previewing: false }),
  'cal-date': (d) => { ui.date = d.date; ui.month = d.date.slice(0, 7); render(); },
  month: (d) => { const [y, m] = ui.month.split('-').map(Number); const k = y * 12 + m - 1 + +d.n; ui.month = `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`; ui.date = ui.month === ui.today.slice(0, 7) ? ui.today : `${ui.month}-01`; render(); },
  feel: (d) => { ui.feel = d.v; render(); },
  choose: () => openSheet(V.chooseSheet(ctx(), ui)),
  session: (d) => { closeSheet(); go({ session: d.id, previewing: true, logId: null }); },
  'back-to-log': () => go({ previewing: false, session: null }),
  'drop-plan': (d) => { store.remove(`plans/${d.date}.json`); saveSoon(1000); render(); },
  start: startWorkout,
  'pick-log': (d) => go({ logId: d.id, entry: null, set: null }),
  morning: (d) => { const log = logById(d.id); log.knee = { ...log.knee, nextMorning: +d.v }; saveLog(log, 500); say('Saved. The next leg work adjusts to that.'); render(); },

  open: (d) => { ui.entry = ui.entry === +d.i ? null : +d.i; ui.set = null; render(); },
  'edit-set': (d) => { ui.entry = +d.i; ui.set = +d.j; render(); },
  step: (d) => {
    const log = currentLog(), s = log.entries[d.i].sets[d.j], ex = ctx().exercises[log.entries[d.i].ex];
    const max = d.f === 'load' ? (E.isLevels(ex) ? ex.levels.length - 1 : 200) : 999;
    s[d.f] = Math.min(max, Math.max(0, +((+s[d.f] || 0) + +d.n).toFixed(2)));
    ui.set = +d.j; saveLog(log); render();
  },
  rir: (d) => { const log = currentLog(); log.entries[d.i].sets[d.j].rir = +d.v; ui.set = +d.j; saveLog(log); render(); },
  'save-set': (d) => {
    const log = currentLog(), e = log.entries[d.i], s = e.sets[d.j], again = s.done;
    s.done = true;
    if (!again) e.sets.forEach((x) => { if (!x.done) x.load = s.load; });
    ui.set = null;
    if (!again && log.status !== 'done') {
      const next = nextUp(log, +d.i);
      if (next === null) { ui.entry = null; setTimer(null); say('That was the last set. Finish when ready.'); }
      else {
        const ne = log.entries[next], ex = ctx().exercises[ne.ex], ns = ne.sets.find((x) => !x.done);
        ui.entry = next;
        if (log.date === ui.today) startTimer(e.target?.rest || 60, `Next: ${ex?.name || ne.ex}, ${ns.reps} ${ex?.unit === 'sec' ? 's' : 'reps'}`);
      }
    }
    saveLog(log); render();
    if (!again) $('li.open')?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  },
  'undo-set': (d) => { const log = currentLog(); log.entries[d.i].sets[d.j].done = false; saveLog(log); render(); },
  'add-set': (d) => { const log = currentLog(), e = log.entries[d.i]; e.sets.push({ ...e.sets.at(-1), done: false }); ui.set = null; saveLog(log); render(); },
  'cut-set': (d) => { const log = currentLog(); log.entries[d.i].sets.pop(); ui.set = null; saveLog(log); render(); },
  hold: (d) => { const s = currentLog().entries[d.i].sets[d.j]; startTimer(s.reps, 'Hold'); },
  note: (d) => { ui.noting = +d.i; render(); $(`#note${+d.i}`)?.focus(); },
  'cut-ex': (d) => { const log = currentLog(); if (log.entries[d.i].sets.some((s) => s.done) && !confirm('Remove this exercise and its logged sets?')) return; log.entries.splice(d.i, 1); ui.entry = null; saveLog(log); render(); },
  swap: (d) => {
    const log = currentLog(), e = log.entries[d.i];
    pickExercise({ title: `Swap ${ctx().exercises[e.ex]?.name || e.ex}`, swaps: ctx().exercises[e.ex]?.swaps }, (id) => {
      const l = logById(log.id), old = l.entries[d.i], neu = freshEntry(id, old.pair, old.target?.rest);
      if (old.sets.some((s) => s.done)) { old.sets = old.sets.filter((s) => s.done); l.entries.splice(+d.i + 1, 0, neu); ui.entry = +d.i + 1; } else l.entries[d.i] = neu;
      ui.set = null; saveLog(l); render();
    });
  },
  'add-ex': () => { const id = currentLog().id; pickExercise({ title: 'Add an exercise' }, (ex) => { const l = logById(id); l.entries.push(freshEntry(ex)); ui.entry = l.entries.length - 1; ui.set = null; saveLog(l); render(); }); },
  'choose-ex': (d) => { const p = picking; closeSheet(); p?.done(d.id); },
  'delete-log': (d) => { if (!confirm('Delete this workout from your log?')) return; store.remove(`logs/${d.id}.json`); saveSoon(500); setTimer(null); go({ logId: null, entry: null }); },

  'cardio-go': (d) => {
    wakeAudio();
    if (ui.cardio?.id !== d.id) ui.cardio = { id: d.id, base: 0, runAt: Date.now() };
    else if (ui.cardio.runAt) ui.cardio = { id: d.id, base: cardioElapsed(), runAt: null };
    else ui.cardio.runAt = Date.now();
    keepAwake(!!ui.cardio.runAt); local.set('cardio', ui.cardio); render();
  },
  'cardio-skip': (d) => { const segs = E.cardioSegments(store.get(`logs/${d.id}.json`).cardio.step); ui.cardio.base += segAt(segs, cardioElapsed()).left + 0.01; local.set('cardio', ui.cardio); tick(); },

  finish: (d) => { const log = logById(d.id); draft = draftFor(log); openSheet(V.finishSheet(log, draft)); },
  'fin-effort': (d) => { readDraft(); draft.effort = +d.v; mark(d, 'fin-effort'); },
  'fin-knee': (d) => { readDraft(); draft.knee = +d.v; mark(d, 'fin-knee'); },
  close: closeSheet,

  'tpl-swap': (d) => pickExercise({ title: 'Swap in the program', swaps: ctx().exercises[ctx().program.sessions[d.s].items[d.i].ex]?.swaps }, (id) => { const p = program(), it = p.sessions[d.s].items[d.i]; it.ex = id; it.reps = ctx().exercises[id].reps || it.reps; saveProgram(p); render(); }),
  'tpl-add': (d) => pickExercise({ title: 'Add to the program' }, (id) => { const p = program(); p.sessions[d.s].items.push({ ex: id, sets: 2, reps: ctx().exercises[id].reps || [8, 12], rir: 2, rest: ctx().exercises[id].rest || 60 }); saveProgram(p); render(); }),
  'tpl-cut': (d) => { const p = program(); if (p.sessions[d.s].items.length < 2) return say('A session needs at least one exercise.'); if (!confirm('Remove this exercise from the program?')) return; p.sessions[d.s].items.splice(d.i, 1); saveProgram(p); render(); },

  brief: async () => {
    const text = V.briefing(ctx(), ui.today);
    try { await navigator.clipboard.writeText(text); say('Briefing copied. Paste it into any chatbot.'); }
    catch { openSheet(`<h2>Briefing</h2><p>Select all and copy.</p><textarea rows="12" readonly>${V.esc(text)}</textarea>`); }
  },
  'paste-plan': () => openSheet('<form data-form="paste"><h2>Paste a plan</h2><p>Paste the whole answer. The app finds the plan inside it.</p><label class="hide" for="pasted">Plan</label><textarea id="pasted" name="plan" rows="10" required></textarea><p class="error" role="alert"></p><button class="main">Use this plan</button></form>'),
  export: () => {
    const data = Object.fromEntries([...store.files].filter(([, f]) => !f.deleted).map(([p, f]) => [p, f.data]));
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: `training-backup-${ui.today}.json` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
  disconnect: async () => {
    if (store.pending() && !confirm('Some changes have not reached GitHub yet and would be lost. Disconnect anyway?')) return;
    if (!store.pending() && !confirm('Disconnect this device? Your data stays in the repo.')) return;
    await store.disconnect(); config = null; cache = null; local.set('config', null); local.set('timer', null); ui.timer = null; render();
  },
  'timer-add': (d) => { if (!ui.timer) return; const end = Math.max(ui.timer.end, Date.now()) + +d.n * 1000; setTimer({ ...ui.timer, end, rang: false, total: Math.max(ui.timer.total, (end - Date.now()) / 1000) }); },
  'timer-off': () => setTimer(null),
};
const mark = (d, act) => sheet.querySelectorAll(`[data-act=${act}]`).forEach((b) => { b.classList.toggle('on', b.dataset.v === d.v); b.setAttribute('aria-pressed', b.dataset.v === d.v); });

// Typing writes straight to the data and never redraws the field.
const inputs = {
  load: (el, d) => setField(el, d, 'load'), reps: (el, d) => setField(el, d, 'reps'),
  note: (el, d) => { const log = currentLog(); log.entries[d.i].note = el.value; saveLog(log); },
  'c-mode': (el) => { const log = currentLog(); log.cardio.mode = el.value; saveLog(log); },
  'c-km': (el) => { const log = currentLog(); log.cardio.km = num(el.value); saveLog(log); },
  'c-completed': (el) => { const log = currentLog(); log.cardio.completed = el.checked; saveLog(log); },
  'ex-search': (el) => { const box = document.createElement('div'); box.innerHTML = V.exerciseSheet(ctx(), { ...picking, q: el.value }); $('[data-live=exlist]', sheet).innerHTML = $('[data-live=exlist]', box).innerHTML; },
};
function setField(el, d, f) { const v = num(el.value); if (v === null) return; const log = currentLog(); log.entries[d.i].sets[d.j][f] = v; ui.set = +d.j; saveLog(log); }
const changes = {
  'chart-ex': (el) => { ui.chartEx = el.value; local.set('chartEx', el.value); el.blur(); render(); },
  day: (el, d) => { const p = program(); p.schedule[d.day] = el.value; saveProgram(p); el.blur(); render(); },
  'tpl-sets': (el, d) => tpl(el, d, (it, v) => { it.sets = Math.min(10, Math.max(1, Math.round(v))); }),
  'tpl-lo': (el, d) => tpl(el, d, (it, v) => { it.reps[0] = Math.max(1, Math.round(v)); it.reps[1] = Math.max(it.reps[0], it.reps[1]); }),
  'tpl-hi': (el, d) => tpl(el, d, (it, v) => { it.reps[1] = Math.max(1, Math.round(v)); it.reps[0] = Math.min(it.reps[0], it.reps[1]); }),
};
function tpl(el, d, fn) { const v = num(el.value), p = program(); if (v) { fn(p.sessions[d.s].items[d.i], v); saveProgram(p); } }

const forms = {
  async connect(f) {
    Object.assign(ui, { repo: f.repo.value.trim(), busy: true, error: '' });
    const token = f.token.value.trim();
    $('button', f).textContent = 'Checking…';
    try {
      if (!/^[\w.-]+\/[\w.-]+$/.test(ui.repo)) throw new Error('Write the repository as owner/name.');
      config = await store.check({ repo: ui.repo, token });
      local.set('config', config);
      navigator.storage?.persist?.();
      ui.busy = false;
      await store.open(config);
      render(); await store.sync(); render();
      if (config.private === false) say('Careful: this repo is public, so anyone can read your log.');
    } catch (err) { ui.busy = false; config = null; ui.error = err.message; $('.error', f).textContent = err.message; $('button', f).textContent = 'Connect'; }
  },
  finish(f) {
    readDraft();
    const log = logById(f.dataset.id), was = log.status;
    Object.assign(log, { status: 'done', effort: draft.effort, minutes: num(draft.minutes), notes: draft.notes.trim(), knee: { ...log.knee, during: draft.knee }, finishedAt: log.finishedAt || new Date().toISOString() });
    closeSheet(); setTimer(null); keepAwake(false);
    ui.entry = null; ui.set = null;
    saveLog(log, 100); go({ logId: log.id });
    if (was !== 'done') say('Saved. Well done.');
  },
  body(f) {
    const weight = num(f.weight.value), waist = num(f.waist.value);
    if (!weight) return;
    const b = structuredClone(store.get('body.json') || { entries: [] });
    b.entries = [...b.entries.filter((x) => x.date !== ui.today), { date: ui.today, weight, waist }].sort((x, y) => x.date.localeCompare(y.date));
    store.set('body.json', b); saveSoon(500); document.activeElement?.blur(); render(); say('Weight saved.');
  },
  paste(f) {
    const text = f.plan.value;
    try {
      const plan = JSON.parse(text.slice(text.indexOf('{"') === -1 ? text.indexOf('{') : Math.min(text.indexOf('{'), text.indexOf('{"')), text.lastIndexOf('}') + 1));
      plan.date ||= ui.today; plan.source = 'coach';
      const bad = E.validatePlan(plan, ctx());
      if (!plan.items?.length && ctx().program.sessions[plan.session]?.type !== 'cardio') bad.push('the plan has no exercises');
      if (bad.length) throw new Error(`Please fix: ${bad.join('; ')}`);
      store.set(`plans/${plan.date}.json`, plan); saveSoon(500); closeSheet();
      go({ tab: 'today', date: plan.date, logId: null, session: null }); say('Plan added.');
    } catch (err) { $('.error', f).textContent = err instanceof SyntaxError ? 'No readable plan found. Copy the whole answer, including the code block.' : err.message; }
  },
};

// ---------- events ----------
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (el) acts[el.dataset.act]?.(el.dataset, el);
  else if (ev.target === sheet) closeSheet();
});
document.addEventListener('pointerdown', () => { pressing = true; });
for (const e of ['pointerup', 'pointercancel']) document.addEventListener(e, () => setTimeout(() => { pressing = false; }, 60));
document.addEventListener('input', (ev) => inputs[ev.target.dataset.in]?.(ev.target, ev.target.dataset));
document.addEventListener('change', (ev) => changes[ev.target.dataset.in]?.(ev.target, ev.target.dataset));
document.addEventListener('focusin', (ev) => { if (ev.target.matches?.('.step input')) ev.target.select(); });
document.addEventListener('submit', (ev) => { ev.preventDefault(); forms[ev.target.dataset.form]?.(ev.target); });
document.addEventListener('toggle', (ev) => { const k = ev.target.dataset?.key; if (k) ui.open[ev.target.open ? 'add' : 'delete'](k); }, true);
document.addEventListener('pointermove', (ev) => { const c = ev.target.closest?.('.chart'); if (c) V.hoverChart(c, ev.clientX); });
document.addEventListener('pointerout', (ev) => { const c = ev.target.closest?.('.chart'); if (c && !c.contains(ev.relatedTarget)) V.hoverChart(c, null); });
addEventListener('resize', () => document.querySelectorAll('.chart').forEach((el) => { V.drawChart(el); }));
addEventListener('online', () => store.sync());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (store.pending()) store.sync(); return; }
  const now = today();
  if (now !== ui.today) { if (ui.date === ui.today) ui.date = now; ui.today = now; render(); }
  if (ui.timer || ui.cardio?.runAt) keepAwake(true);
  store.sync();
});
setInterval(() => { if (!document.hidden && config) store.sync(); }, 45000);

// ---------- start ----------
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
ui.iosTip = /iPhone|iPad/.test(navigator.userAgent) && !standalone;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (config) {
  await store.open(config);
  // Reopen a workout that was under way.
  const active = ctx().logs.find((l) => l.status === 'in_progress' && l.date === ui.today && l.entries?.length);
  if (active) { ui.logId = active.id; ui.entry = nextUp(active); }
}
render();
store.sync();
