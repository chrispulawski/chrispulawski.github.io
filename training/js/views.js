// Everything that turns state into HTML. No side effects in here.
import * as E from './engine.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
export const fmtClock = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const asDate = (d) => new Date(`${d}T12:00:00`);
const fmtDate = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => asDate(d).toLocaleDateString('en-GB', o);
const shortDate = (d) => fmtDate(d, { day: 'numeric', month: 'short' });

const paths = {
  today: '<path d="M3 9v6M6 6.5v11M18 6.5v11M21 9v6M6 12h12"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 2.8v4M16 2.8v4"/>',
  progress: '<path d="M3.5 17.5l5.5-6 4 3.500 7.500-9M15.500 6h5v5"/>',
  plan: '<path d="M4 7h9M17.500 7H20M4 17h2.500M11 17h9"/><circle cx="15.200" cy="7" r="2.300"/><circle cx="8.800" cy="17" r="2.300"/>',
  check: '<path d="M5 12.500l4.700 4.700L19.500 7.300"/>', plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  left: '<path d="M14.500 5.500L8 12l6.500 6.500"/>', right: '<path d="M9.500 5.500L16 12l-6.500 6.500"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  play: '<path d="M8 5.500v13l10.500-6.500z" fill="currentColor"/>', pause: '<path d="M8.500 5.500v13M15.500 5.500v13"/>',
};
export const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${paths[n]}</svg>`;
const btn = (act, label, cls = '', data = '') => `<button type="button" class="${cls}" data-act="${act}" ${data}>${label}</button>`;

const repsText = (r) => (r[0] === r[1] ? `${r[0]}` : `${r[0]}–${r[1]}`);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const exOf = (ctx, id) => ctx.exercises[id] || { name: id, load: 'kg', unit: 'reps', muscles: {}, cues: [], swaps: [] };
const setText = (ex, s) => {
  const r = ex.unit === 'sec' ? `${s.reps} s` : `${s.reps}`;
  if (E.isKg(ex)) return `${esc(s.load)} kg × ${esc(r)}`;
  if (E.isLevels(ex)) return `${esc(E.loadText(ex, s.load))} × ${esc(r)}`;
  return ex.unit === 'sec' ? esc(r) : `${esc(r)} reps`;
};
/** "14 kg × 9, 9, 8" while the load stays the same, every set in full otherwise. */
const setsLine = (ex, sets) => (sets.length > 1 && sets.every((s) => s.load === sets[0].load)
  ? `${E.isKg(ex) || E.isLevels(ex) ? `${esc(E.loadText(ex, sets[0].load))} × ` : ''}${sets.map((s) => esc(s.reps)).join(', ')}${ex.unit === 'sec' ? ' s' : E.isKg(ex) || E.isLevels(ex) ? '' : ' reps'}`
  : sets.map((s) => setText(ex, s)).join(', '));
const presc = (ex, sets, reps, load) => {
  const l = E.isKg(ex) || E.isLevels(ex) ? `, ${E.loadText(ex, load).toLowerCase()}` : '';
  return `${sets} × ${repsText(reps)}${ex.unit === 'sec' ? ' s' : ''}${ex.perSide ? ' per side' : ''}${l}`;
};
const CHANGE = { up: 'Heavier', down: 'Lighter', set: 'Extra set', new: 'New', deload: 'Deload', coach: 'Coach' };

// ---------- connect ----------
export function connectView(ui) {
  const token = 'https://github.com/settings/personal-access-tokens/new?name=Training%20app&description=Reads%20and%20writes%20my%20training%20data&expires_in=366&contents=write';
  return `<main class="connect type-strength"><header class="field"><h1>Connect your training log</h1>
    <p>Your workouts live in your own private GitHub repo. This device needs a key to it, once.</p></header>
    <form class="wrap" data-form="connect">
      ${ui.iosTip ? '<p class="note"><b>On iPhone, install first.</b> Tap Share, then Add to Home Screen, and open the app from there. The Home Screen app keeps its own key.</p>' : ''}
      <ol class="steps">
        <li><a href="${token}" target="_blank" rel="noopener">Open the key page on GitHub</a>.</li>
        <li>Under Repository access choose <b>Only select repositories</b> and pick your training-data repo.</li>
        <li>Under Permissions make sure <b>Contents</b> is <b>Read and write</b>.</li>
        <li>Generate the key, copy it and paste it here.</li>
      </ol>
      <label for="repo">Repository</label><input id="repo" name="repo" value="${esc(ui.repo)}" autocapitalize="off" autocorrect="off" spellcheck="false" required>
      <label for="token">Key</label><input id="token" name="token" type="password" placeholder="github_pat_…" autocomplete="off" required>
      <p class="error" role="alert">${esc(ui.error || '')}</p>
      <button class="main">${ui.busy ? 'Checking…' : 'Connect'}</button>
      <p class="dim">The key stays on this device and is only ever sent to GitHub.</p>
    </form></main>`;
}

// ---------- shell ----------
const TABS = [['today', 'Today'], ['calendar', 'Calendar'], ['progress', 'Progress'], ['plan', 'Plan']];
export function shell(ui, body, type, sync) {
  return `<nav class="tabs" aria-label="Main">${TABS.map(([id, n]) => btn('tab', `${icon(id)}<span>${n}</span>`, ui.tab === id ? 'on' : '', `data-id="${id}" ${ui.tab === id ? 'aria-current="page"' : ''}`)).join('')}${syncView(sync, 'rail')}</nav>
  <main class="type-${esc(type)}">${body}</main>`;
}
export function syncText(s) {
  if (s.state === 'syncing') return 'Syncing';
  if (s.state === 'error') return 'Sync problem';
  if (s.pending) return s.state === 'offline' ? 'Offline, saved here' : 'Saved here';
  return s.state === 'offline' ? 'Offline' : 'Synced';
}
export const syncView = (s, cls = '') => btn('sync', `<i class="dot ${s.state === 'error' ? 'bad' : s.pending || s.state === 'offline' ? 'wait' : ''}"></i><span data-live="sync">${syncText(s)}</span>`, `sync ${cls}`, 'aria-label="Sync status. Tap to sync now"');

// ---------- today ----------
/** Optional sessions such as abs. They never replace or tick off the day's workout. */
const isExtra = (l) => l.type === 'extra';
function extras(ctx, ui) {
  const list = Object.entries(ctx.program.sessions).filter(([id, s]) => s.optional && !ctx.logs.some((l) => l.date === ui.date && l.session === id));
  return list.length ? `<section><h2>Optional extra</h2><p class="dim">Any day you feel like it. Not part of the schedule.</p><div class="row">${list.map(([id, s]) => btn('session', `${esc(s.name)}, about ${E.buildSession(ctx, id, ui.date).minutes} min`, 'soft', `data-id="${esc(id)}"`)).join('')}</div></section>` : '';
}
function weekStrip(ctx, ui) {
  const mon = E.weekStart(ui.date);
  return `<div class="week">${btn('shift-week', icon('left'), 'ghost', 'data-n="-7" aria-label="Previous week"')}${E.DAYS.map((d, i) => {
    const date = E.addDays(mon, i);
    const logs = ctx.logs.filter((l) => l.date === date && E.hasWork(l) && !isExtra(l));
    const planned = date >= ui.today && !logs.length ? E.planFor(ctx, date, { today: ui.today }) : null;
    const type = logs[0]?.type || planned?.type || '';
    return btn('date', `<span>${E.DAY_NAMES[d][0]}</span><b>${+date.slice(8)}</b><i class="pip ${logs.length ? 'full' : ''} t-${esc(type)}"></i>`,
      `${date === ui.date ? 'on' : ''} ${date === ui.today ? 'now' : ''}`, `data-date="${date}" aria-label="${fmtDate(date)}${logs.length ? ', done' : ''}"`);
  }).join('')}${btn('shift-week', icon('right'), 'ghost', 'data-n="7" aria-label="Next week"')}</div>`;
}

function header(ctx, ui, sync, { title, sub, progress, busy }) {
  const day = ui.date === ui.today ? 'Today' : ui.date === E.addDays(ui.today, 1) ? 'Tomorrow' : ui.date === E.addDays(ui.today, -1) ? 'Yesterday' : '';
  return `<header class="field"><div class="top"><span>${day ? `${day}, ` : ''}${fmtDate(ui.date, { weekday: day ? undefined : 'long', day: 'numeric', month: 'long' })}</span>${syncView(sync)}</div>
    <h1>${esc(title)}</h1><p>${sub}</p>${progress ? `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${progress[1]}" aria-valuenow="${progress[0]}"><i style="width:${(progress[0] / Math.max(1, progress[1])) * 100}%"></i></div>` : ''}
    ${busy ? '' : weekStrip(ctx, ui)}</header>`;
}

const scale = (act, from, to, value, data = '') => `<div class="scale">${Array.from({ length: to - from + 1 }, (_, i) => btn(act, i + from, value === i + from ? 'on' : '', `data-v="${i + from}" aria-pressed="${value === i + from}" ${data}`)).join('')}</div>`;

function morningCheck(ctx, ui) {
  if (ui.date !== ui.today) return '';
  const log = ctx.logs.filter((l) => l.status === 'done' && l.type !== 'mobility' && !isExtra(l) && l.date === E.addDays(ui.today, -1) && (l.knee?.nextMorning ?? null) === null).at(-1);
  if (!log) return '';
  return `<section class="ask"><h2>Knees this morning, after ${esc(log.title)}?</h2><p class="dim">0 is nothing, 10 is the worst. This steers how hard the next leg work gets.</p>${scale('morning', 0, 10, null, `data-id="${esc(log.id)}"`)}</section>`;
}

const backToLog = (logs) => (logs.length ? btn('pick-log', 'Back to logged workout', 'soft', `data-id="${esc((logs.filter((l) => !isExtra(l)).at(-1) || logs.at(-1)).id)}"`) : '');
export function todayView(ctx, ui, sync) {
  const logs = ctx.logs.filter((l) => l.date === ui.date && l.status !== 'skipped').sort((a, b) => a.id.localeCompare(b.id));
  const log = logs.find((l) => l.id === ui.logId) || logs.find((l) => l.status === 'in_progress') || logs.filter((l) => !isExtra(l)).at(-1) || (ui.date < ui.today ? logs.at(-1) : null);
  if (log && !ui.previewing) return logView(ctx, ui, sync, log, logs);

  const past = ui.date < ui.today;
  const plan = ui.session || !past ? E.planFor(ctx, ui.date, { today: ui.today, session: ui.session, tired: ui.feel === 'tired' }) : null;
  if (!plan) {
    const html = header(ctx, ui, sync, { title: past ? 'Nothing logged' : 'Rest day', sub: past ? 'Trained anyway? Add it now.' : 'Recovery is part of the plan.' });
    return { type: 'rest', html: `${html}<div class="wrap">${morningCheck(ctx, ui)}${btn('choose', past ? 'Log a workout' : 'Train anyway', 'main')}${extras(ctx, ui)}${backToLog(logs)}</div>` };
  }
  const s = ctx.program.sessions[plan.session];
  const sub = `${esc(s?.focus || '')}<br>About ${plan.minutes} min${plan.items?.length ? `, ${plan.items.length} exercises` : ''}`;
  const body = plan.type === 'cardio' ? cardioPreview(plan) : `<ol class="list">${plan.items.map((it, i) => {
    const ex = exOf(ctx, it.ex);
    const pairStart = it.pair && plan.items[i + 1]?.pair === it.pair;
    return `<li class="${pairStart ? 'paired' : ''}"><details><summary><span class="nm">${esc(ex.name)}</span>${CHANGE[it.change] ? `<em class="tag ${it.change}">${CHANGE[it.change]}</em>` : ''}<span class="sub">${esc(presc(ex, it.sets, it.reps, it.load))}</span></summary>
      <p>${esc(it.why)}</p>${howTo(ex)}</details></li>`;
  }).join('')}</ol>`;
  const written = ctx.plans[ui.date] && plan.source !== 'engine';
  return { type: plan.type, html: `${header(ctx, ui, sync, { title: plan.title, sub })}
    <div class="wrap cols"><div>${morningCheck(ctx, ui)}
      ${plan.type === 'strength' && ui.date >= ui.today ? `<div class="feel" role="group" aria-label="How do you feel?"><span>How do you feel?</span>${['fresh', 'normal', 'tired'].map((f) => btn('feel', cap(f), (ui.feel || 'normal') === f ? 'on' : '', `data-v="${f}" aria-pressed="${(ui.feel || 'normal') === f}"`)).join('')}</div>` : ''}
      ${body}</div>
      <aside>${plan.coachNote ? `<section class="coach"><h2>${written ? 'From your coach' : 'Today’s focus'}</h2><p>${esc(plan.coachNote)}</p>${written ? btn('drop-plan', 'Use the automatic plan instead', 'link', `data-date="${ui.date}"`) : ''}</section>` : ''}
      ${insightList(ctx, ui)}
      <div class="row">${btn('choose', 'Change session', 'soft')}${backToLog(logs)}</div>${s?.optional ? '' : extras(ctx, ui)}</aside></div>
    <div class="dock">${btn('start', past ? 'Log this workout' : `Start ${esc(plan.title)}`, 'main')}</div>` };
}

function insightList(ctx, ui) {
  if (ui.date !== ui.today) return '';
  const list = E.insights(ctx, ui.today).slice(0, 5);
  return `<section><h2>What the log says</h2><ul class="signals">${list.map((i) => `<li class="${i.kind}">${esc(i.text)}</li>`).join('')}</ul></section>`;
}
const howTo = (ex) => (ex.cues?.length ? `<ul class="cues">${ex.cues.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '');

function cardioPreview(plan) {
  const segs = E.cardioSegments(plan.cardio.step);
  return `<section><h2>${esc(plan.cardio.step?.name || 'Free session')}</h2>${segBar(segs, -1)}<ul class="plain">${groupSegs(segs).map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>`;
}
function groupSegs(segs) {
  const hard = segs.find((s) => s.hard);
  if (!hard) return segs.map((s) => `${Math.round(s.sec / 60)} min at a pace where you can talk`);
  const i = segs.indexOf(hard);
  const easy = segs[i + 1] && !/Cool/.test(segs[i + 1].label) ? segs[i + 1] : null;
  const line = (s) => `${s.label}, ${fmtClock(s.sec)}`;
  return [i ? line(segs[0]) : null, `${hard.of > 1 ? `${hard.of} rounds: ` : ''}${line(hard)}${easy ? `, then ${line(easy).toLowerCase()}` : ''}`, /Cool/.test(segs.at(-1).label) ? line(segs.at(-1)) : null].filter(Boolean);
}
const segBar = (segs, at) => `<div class="segs">${segs.map((s, i) => `<i class="${s.hard ? 'hard' : ''} ${i < at ? 'past' : ''} ${i === at ? 'cur' : ''}" style="flex:${s.sec}"></i>`).join('')}</div>`;

// ---------- a workout being logged or edited ----------
export const countSets = (log) => {
  const all = (log.entries || []).flatMap((e) => e.sets);
  return [all.filter((s) => s.done).length, all.length];
};
function logView(ctx, ui, sync, log, logs) {
  const done = log.status === 'done';
  const [n, total] = countSets(log);
  const sub = log.type === 'cardio' ? esc(log.cardio?.step?.name || cap(log.cardio?.mode))
    : done ? `Done. ${plural(n, 'set')}${log.minutes ? ` in ${esc(log.minutes)} min` : ''}` : `${n} of ${plural(total, 'set')} done`;
  const body = log.type === 'cardio' ? cardioLog(log, ui) : `<ol class="work">${log.entries.map((e, i) => entryView(ctx, ui, log, e, i)).join('')}</ol>
    <div class="row">${btn('add-ex', 'Add exercise', 'soft')}${done || n >= total ? '' : btn('finish', 'Finish early', 'soft', `data-id="${esc(log.id)}"`)}</div>`;
  const summary = done ? `<section class="coach"><h2>How it went</h2><dl class="facts"><div><dt>Effort</dt><dd>${esc(log.effort ?? '–')}<small>/10</small></dd></div>${isExtra(log) ? '' : `<div><dt>Knees</dt><dd>${esc(log.knee?.during ?? '–')}<small>/10</small></dd></div><div><dt>Next morning</dt><dd>${esc(log.knee?.nextMorning ?? '–')}<small>/10</small></dd></div>`}</dl>${log.notes ? `<p>${esc(log.notes)}</p>` : ''}${btn('finish', 'Edit these', 'link', `data-id="${esc(log.id)}"`)}</section>` : '';
  const tabs = logs.length > 1 ? `<div class="chips">${logs.map((l) => btn('pick-log', esc(l.title), l.id === log.id ? 'on' : '', `data-id="${esc(l.id)}"`)).join('')}</div>` : '';
  return { type: log.type, html: `${header(ctx, ui, sync, { title: log.title, sub, progress: log.type !== 'cardio' && !done ? [n, total] : null, busy: !done })}
    <div class="wrap cols" data-log="${esc(log.id)}"><div>${tabs}${done ? morningCheck(ctx, ui) : ''}${body}</div>
    <aside>${summary}${log.coachNote && !done ? `<section class="coach"><h2>Today’s focus</h2><p>${esc(log.coachNote)}</p></section>` : ''}
      <div class="row">${btn('choose', 'Add another session', 'soft')}${btn('delete-log', 'Delete workout', 'link danger', `data-id="${esc(log.id)}"`)}</div>${done ? extras(ctx, ui) : ''}</aside></div>
    ${done || (log.type !== 'cardio' && n < total) ? '' : `<div class="dock">${btn('finish', 'Finish workout', 'main', `data-id="${esc(log.id)}"`)}</div>`}` };
}

function entryView(ctx, ui, log, e, i) {
  const ex = exOf(ctx, e.ex);
  const open = ui.entry === i;
  const n = e.sets.filter((s) => s.done).length;
  const partner = e.pair ? log.entries.find((x, j) => j !== i && x.pair === e.pair) : null;
  const t = e.target;
  const paired = e.pair && log.entries[i + 1]?.pair === e.pair;
  const head = `<button type="button" class="head" data-act="open" data-i="${i}" aria-expanded="${open}"><span class="nm">${esc(ex.name)}</span>
    <span class="sub">${open && t ? esc(presc(ex, t.sets, t.reps, t.load)) : n ? e.sets.filter((s) => s.done).map((s) => (E.isKg(ex) ? `${esc(s.load)}×${esc(s.reps)}` : esc(s.reps))).join('  ') : t ? esc(presc(ex, t.sets, t.reps, t.load)) : 'Not started'}</span>
    <span class="count ${n >= e.sets.length ? 'ok' : ''}">${n >= e.sets.length ? icon('check') : `${n}/${e.sets.length}`}</span></button>`;
  if (!open) return `<li class="${paired ? 'paired' : ''}">${head}</li>`;
  const cur = ui.set ?? e.sets.findIndex((s) => !s.done);
  const simple = ex.group === 'mobility';
  return `<li class="open ${paired ? 'paired' : ''}">${head}<div class="body">
    ${t?.why && !simple ? `<p class="why">${CHANGE[t.change] ? `<em class="tag ${esc(t.change)}">${CHANGE[t.change]}</em> ` : ''}${esc(t.why)}</p>` : ''}
    ${t?.last && !simple ? `<p class="dim">${t.last.date ? `Last on ${shortDate(t.last.date)}` : 'Your starting point'}: ${E.isKg(ex) || E.isLevels(ex) ? `${esc(E.loadText(ex, t.last.load))}, ` : ''}${esc(t.last.reps.join('/'))}, ${esc(t.last.rir)} left</p>` : ''}
    ${partner ? `<p class="dim">Pair: one set here, one set of ${esc(exOf(ctx, partner.ex).name.toLowerCase())}, then rest.</p>` : ''}
    <ol class="sets">${e.sets.map((s, j) => (j === cur ? setEditor(ex, s, i, j, simple) : `<li>${btn('edit-set', `<span>${j + 1}</span><b>${setText(ex, s)}</b>${simple ? '' : `<small>${s.done ? `${esc(s.rir)} left` : 'planned'}</small>`}${s.done ? icon('check') : '<i class="ring"></i>'}`, s.done ? 'done' : '', `data-i="${i}" data-j="${j}"`)}</li>`)).join('')}</ol>
    ${e.note || ui.noting === i ? `<label class="lbl" for="note${i}">Note</label><textarea id="note${i}" data-in="note" data-i="${i}" rows="2">${esc(e.note)}</textarea>` : ''}
    <div class="tools">${btn('add-set', 'Add set', '', `data-i="${i}"`)}${e.sets.length > 1 ? btn('cut-set', 'Remove set', '', `data-i="${i}"`) : ''}${btn('swap', 'Swap', '', `data-i="${i}"`)}${e.note || ui.noting === i ? '' : btn('note', 'Note', '', `data-i="${i}"`)}${btn('cut-ex', 'Remove', '', `data-i="${i}"`)}</div>
    <details class="how"><summary>How to do it</summary>${howTo(ex)}</details></div></li>`;
}

function setEditor(ex, s, i, j, simple) {
  const d = `data-i="${i}" data-j="${j}"`;
  const step = (field, val, by, unit) => `<div class="step">${btn('step', icon('minus'), '', `${d} data-f="${field}" data-n="${-by}" aria-label="Less ${unit}"`)}
    <label><input data-in="${field}" ${d} inputmode="decimal" value="${esc(val)}" aria-label="${unit}"><span>${unit}</span></label>${btn('step', icon('plus'), '', `${d} data-f="${field}" data-n="${by}" aria-label="More ${unit}"`)}</div>`;
  const load = E.isKg(ex) ? step('load', s.load, ex.step || 1, `kg ${ex.loadNote || ''}`.trim())
    : E.isLevels(ex) ? `<div class="step">${btn('step', icon('minus'), '', `${d} data-f="load" data-n="-1" aria-label="Easier"`)}<label><b class="lvl">${esc(E.loadText(ex, s.load))}</b><span>resistance</span></label>${btn('step', icon('plus'), '', `${d} data-f="load" data-n="1" aria-label="Harder"`)}</div>` : '';
  const sec = ex.unit === 'sec';
  return `<li class="edit"><div class="n">Set ${j + 1}</div><div class="steppers">${load}${step('reps', s.reps, sec ? 5 : 1, `${sec ? 'seconds' : 'reps'}${ex.perSide ? ' per side' : ''}`)}</div>
    ${simple ? '' : `<div class="rir" role="group" aria-label="Reps left in the tank"><span>${sec ? 'Effort left' : 'Reps left in the tank'}</span>${[0, 1, 2, 3, 4].map((v) => btn('rir', v === 4 ? '4+' : v, Math.round(s.rir) === v || (v === 4 && s.rir > 4) ? 'on' : '', `${d} data-v="${v}" aria-pressed="${Math.round(s.rir) === v}"`)).join('')}</div>`}
    <div class="row">${sec ? btn('hold', `Time ${esc(s.reps)} s`, 'soft', d) : ''}${btn('save-set', s.done ? 'Update set' : 'Set done', 'main', d)}${s.done ? btn('undo-set', 'Undo', 'soft', d) : ''}</div></li>`;
}

function cardioLog(log, ui) {
  const c = log.cardio || {};
  const segs = E.cardioSegments(c.step);
  const running = ui.cardio?.id === log.id;
  const modes = ['walk', 'run', 'bike', 'row', 'elliptical', 'hike', 'swim', 'other'];
  return `${segs.length && log.status !== 'done' ? `<section class="clock" data-cardio="${esc(log.id)}"><p class="lab" data-live="seg">Ready</p><div class="big" data-live="segclock">${fmtClock(segs[0].sec)}</div><p class="dim" data-live="segnext"></p>
    <div data-live="segbar">${segBar(segs, 0)}</div><div class="row">${btn('cardio-go', running && ui.cardio.runAt ? `${icon('pause')} Pause` : `${icon('play')} ${running ? 'Resume' : 'Start timer'}`, 'soft', `data-id="${esc(log.id)}"`)}${running ? btn('cardio-skip', 'Next part', 'soft', `data-id="${esc(log.id)}"`) : ''}</div></section>` : ''}
    <section class="form"><label for="mode">Activity</label><select id="mode" data-in="c-mode">${modes.map((m) => `<option ${m === c.mode ? 'selected' : ''} value="${m}">${cap(m)}</option>`).join('')}</select>
    <label for="km">Distance in km, optional</label><input id="km" inputmode="decimal" data-in="c-km" value="${esc(c.km ?? '')}">
    <label class="tick"><input type="checkbox" data-in="c-completed" ${c.completed !== false ? 'checked' : ''}> I finished the planned session</label></section>`;
}

export function finishSheet(log, draft) {
  return `<form data-form="finish" data-id="${esc(log.id)}"><h2>Finish ${esc(log.title)}</h2>
    <p class="lbl">How hard was it overall?</p>${scale('fin-effort', 1, 10, draft.effort)}
    ${isExtra(log) ? '' : `<p class="lbl">Knee discomfort during the session?</p>${scale('fin-knee', 0, 10, draft.knee)}`}
    <label class="lbl" for="fmin">Minutes</label><input id="fmin" name="minutes" inputmode="numeric" value="${esc(draft.minutes ?? '')}">
    <label class="lbl" for="fnote">Notes for you and your coach</label><textarea id="fnote" name="notes" rows="3">${esc(draft.notes ?? '')}</textarea>
    ${draft.left ? `<p class="dim">${plural(draft.left, 'set')} not ticked off. They will not count.</p>` : ''}
    <button class="main">Save workout</button></form>`;
}
export function chooseSheet(ctx, ui) {
  const ids = Object.keys(ctx.program.sessions);
  return `<h2>Choose a session</h2><ul class="pick">${ids.map((id) => {
    const s = ctx.program.sessions[id];
    return `<li>${btn('session', `<i class="pip full t-${esc(s.type)}"></i><b>${esc(s.name)}</b><span>${esc(s.focus || '')}</span>`, '', `data-id="${esc(id)}"`)}</li>`;
  }).join('')}</ul>`;
}
export function exerciseSheet(ctx, { title, swaps = [], q = '' }) {
  const item = (id) => `<li>${btn('choose-ex', `<b>${esc(ctx.exercises[id].name)}</b><span>${esc(Object.keys(ctx.exercises[id].muscles || {}).join(', ') || 'mobility')}</span>`, '', `data-id="${esc(id)}"`)}</li>`;
  const ids = Object.keys(ctx.exercises).filter((id) => ctx.exercises[id].name.toLowerCase().includes(q.toLowerCase()));
  const good = swaps.filter((id) => ctx.exercises[id]);
  return `<h2>${esc(title)}</h2><input type="search" id="exq" data-in="ex-search" placeholder="Search exercises" aria-label="Search exercises" value="${esc(q)}">
    <div data-live="exlist">${!q && good.length ? `<h3>Good swaps</h3><ul class="pick">${good.map(item).join('')}</ul>` : ''}
    ${['push', 'pull', 'legs', 'core', 'mobility'].map((g) => { const l = ids.filter((id) => ctx.exercises[id].group === g); return l.length ? `<h3>${cap(g)}</h3><ul class="pick">${l.map(item).join('')}</ul>` : ''; }).join('') || '<p class="dim">Nothing matches.</p>'}</div>`;
}

// ---------- calendar ----------
export function calendarView(ctx, ui, sync) {
  const first = `${ui.month}-01`;
  const start = E.weekStart(first);
  const cells = Array.from({ length: 42 }, (_, i) => E.addDays(start, i)).filter((d, i) => i < 35 || d.slice(0, 7) === ui.month || E.addDays(start, 35).slice(0, 7) === ui.month);
  const month = ctx.logs.filter((l) => l.date.startsWith(ui.month) && E.hasWork(l));
  const count = (t) => month.filter((l) => l.type === t).length;
  const logs = ctx.logs.filter((l) => l.date === ui.date && E.hasWork(l));
  const plan = !logs.some((l) => !isExtra(l)) && ui.date >= ui.today ? E.planFor(ctx, ui.date, { today: ui.today }) : null;
  return `<header class="field"><div class="top"><span>${month.length ? `${count('strength')} strength, ${count('cardio')} endurance, ${count('mobility')} mobility` : 'No workouts this month yet'}</span>${syncView(sync)}</div>
    <div class="monthnav">${btn('month', icon('left'), 'ghost', 'data-n="-1" aria-label="Previous month"')}<h1>${fmtDate(first, { month: 'long', year: 'numeric' })}</h1>${btn('month', icon('right'), 'ghost', 'data-n="1" aria-label="Next month"')}</div></header>
    <div class="wrap cols cal"><div><div class="grid" role="grid"><div class="dow">${E.DAYS.map((d) => `<span>${E.DAY_NAMES[d].slice(0, 2)}</span>`).join('')}</div>${cells.map((d) => {
      const l = ctx.logs.filter((x) => x.date === d && E.hasWork(x));
      const p = !l.some((x) => !isExtra(x)) && d >= ui.today && d <= E.addDays(ui.today, 28) ? E.planFor(ctx, d, { today: ui.today }) : null;
      return btn('cal-date', `<b>${+d.slice(8)}</b>${l.map((x) => `<i class="t-${esc(x.type)} full"></i>`).join('')}${p ? `<i class="t-${esc(p.type)}"></i>` : ''}`,
        `${d.slice(0, 7) === ui.month ? '' : 'out'} ${d === ui.date ? 'on' : ''} ${d === ui.today ? 'now' : ''}`, `data-date="${d}" aria-label="${fmtDate(d)}${l.length ? `, ${esc(l.map((x) => x.title).join(', '))} done` : p ? `, ${esc(p.title)} planned` : ''}"`);
    }).join('')}</div>
    <p class="key"><span><i class="t-strength full"></i>Strength</span><span><i class="t-cardio full"></i>Endurance</span><span><i class="t-mobility full"></i>Mobility</span><span><i class="t-strength"></i>Planned</span></p></div>
    <section class="day"><h2>${fmtDate(ui.date)}</h2>${logs.map((l) => dayLog(ctx, l)).join('') || (plan ? '' : '<p class="dim">Nothing logged.</p>')}${plan ? `<p>${esc(plan.title)} is planned, about ${plan.minutes} min.</p>` : ''}
    <div class="row">${btn('go-date', logs.length ? 'Open and edit' : ui.date < ui.today ? 'Log a workout' : 'Open the plan', 'soft', `data-date="${ui.date}"`)}</div></section></div>`;
}
function dayLog(ctx, l) {
  const facts = [l.minutes ? `${l.minutes} min` : '', l.effort ? `effort ${l.effort}/10` : '', l.knee?.during !== null && l.knee?.during !== undefined ? `knees ${l.knee.during}/10` : '', l.cardio?.km ? `${l.cardio.km} km` : ''].filter(Boolean).join(', ');
  return `<article class="done-log t-${esc(l.type)}"><h3>${esc(l.title)}</h3><p class="dim">${esc(facts)}</p>${l.cardio?.step ? `<p>${esc(l.cardio.step.name)}</p>` : ''}
    <ul class="plain">${(l.entries || []).map((e) => { const ex = exOf(ctx, e.ex); const s = e.sets.filter((x) => x.done); return s.length ? `<li><b>${esc(ex.name)}</b><span>${setsLine(ex, s)}</span></li>` : ''; }).join('')}</ul>${l.notes ? `<p>${esc(l.notes)}</p>` : ''}</article>`;
}

// ---------- progress ----------
export function progressView(ctx, ui, sync) {
  const used = new Set(ctx.logs.filter(E.hasWork).flatMap((l) => (l.entries || []).map((e) => e.ex)));
  const planned = ctx.program.rotation.flatMap((id) => ctx.program.sessions[id].items.map((i) => i.ex));
  const ids = [...new Set([...planned, ...used])].filter((id) => ctx.exercises[id] && ctx.exercises[id].group !== 'mobility');
  const id = ids.includes(ui.chartEx) ? ui.chartEx : ids[0];
  const ex = exOf(ctx, id);
  const kg = E.isKg(ex);
  const hist = E.history(ctx, id);
  const pts = hist.map((p) => ({ x: p.date, y: kg ? E.score(ex, p) : Math.max(...p.sets.map((s) => s.reps)), label: `${kg || E.isLevels(ex) ? `${E.loadText(ex, p.sets[0].load)} × ` : ''}${p.sets.map((s) => s.reps).join(', ')}` }));
  const mon = E.weekStart(ui.today);
  const week = E.weeklySets(ctx, mon, ui.today);
  const plan = E.plannedSets(ctx);
  const body = (ctx.body.entries || []).filter((b) => b.weight).sort((a, b) => a.date.localeCompare(b.date));
  const knees = E.pastLogs(ctx).map((l) => ({ x: l.date, y: E.kneeScore(l), label: l.title })).filter((p) => p.y !== null);
  const base = ctx.baselines[id];
  const weeks = E.streakWeeks(ctx, ui.today);
  const total = ctx.logs.filter(E.hasWork).length;
  return `<header class="field"><div class="top"><span>${plural(total, 'workout')} logged${weeks ? `, ${plural(weeks, 'full week')} in a row` : ''}</span>${syncView(sync)}</div><h1>Progress</h1></header>
  <div class="wrap duo">
    <section><h2>${kg ? 'Estimated strength' : ex.unit === 'sec' ? 'Longest hold' : 'Best set'}</h2><label class="hide" for="chartEx">Exercise</label><select id="chartEx" data-in="chart-ex">${ids.map((x) => `<option value="${esc(x)}" ${x === id ? 'selected' : ''}>${esc(ctx.exercises[x].name)}</option>`).join('')}</select>
      ${chart('strength', pts, kg ? 'kg, estimated one-rep max' : ex.unit === 'sec' ? 'seconds' : 'reps')}
      ${base ? `<p class="dim">Starting point: ${E.isKg(ex) || E.isLevels(ex) ? `${esc(E.loadText(ex, base.sets[0].load))}, ` : ''}${esc(base.sets.map((s) => s.reps).join('/'))}</p>` : ''}</section>
    <section><h2>Hard sets this week</h2><p class="dim">The shaded zone is the target. Helper muscles count half.</p>
      <ul class="bars">${Object.entries(ctx.program.rules.weeklySets).map(([m, [lo, hi]]) => { const max = 20; const pc = (v) => Math.min(100, (v / max) * 100); return `<li title="${esc(m)}: ${week[m]} done, ${plan[m]} planned, target ${lo}–${hi}"><span>${cap(esc(m))}</span><div><em style="left:${pc(lo)}%;width:${pc(hi) - pc(lo)}%"></em><i style="width:${pc(week[m])}%"></i></div><b>${week[m]}</b></li>`; }).join('')}</ul></section>
    <section><h2>Body weight</h2>${chart('weight', body.map((b) => ({ x: b.date, y: +b.weight, label: b.waist ? `waist ${b.waist} cm` : '' })), 'kg')}
      <form class="inline" data-form="body"><label>Weight, kg<input name="weight" inputmode="decimal" required></label><label>Waist, cm<input name="waist" inputmode="decimal"></label><button class="soft">Save</button></form>
      <p class="dim">Weigh in on the same two or three mornings a week and watch the trend, not the day.</p></section>
    <section><h2>Knee discomfort</h2>${chart('knee', knees, 'out of 10, worse of session and next morning', 10)}</section></div>`;
}
const charts = new Map();
export const chartData = (id) => charts.get(id);
function chart(id, pts, unit, max) {
  charts.set(id, { pts, unit, max });
  if (!pts.length) return `<div class="empty"><p>No data yet. The first ${id === 'weight' ? 'weigh-in' : 'logged session'} starts this line.</p></div>`;
  return `<figure><figcaption>${esc(unit)}</figcaption><div class="chart" data-chart="${id}" tabindex="0" role="img" aria-label="${plural(pts.length, 'point')}, latest ${(+pts.at(-1).y).toFixed(1)}"></div>
    <details><summary>Show as table</summary><table>${pts.slice().reverse().map((p) => `<tr><td>${shortDate(p.x)}</td><td>${+(+p.y).toFixed(1)}</td><td>${esc(p.label)}</td></tr>`).join('')}</table></details></figure>`;
}
/** Draws into a .chart element at its real width. */
export function drawChart(el) {
  const d = charts.get(el.dataset.chart);
  const w = el.clientWidth, h = 190, L = 34, R = 14, T = 14, B = 24;
  if (!d || !w) return;
  const x0 = asDate(d.pts[0].x).getTime(), x1 = asDate(d.pts.at(-1).x).getTime();
  const ys = d.pts.map((p) => p.y);
  let lo = d.max ? 0 : Math.min(...ys), hi = d.max || Math.max(...ys);
  if (!d.max) { const pad = Math.max((hi - lo) * 0.2, hi * 0.03, 1); lo = Math.max(0, lo - pad); hi += pad; }
  const raw = (hi - lo) / 5, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw);
  const X = (p) => (x1 === x0 ? (L + w - R) / 2 : L + ((asDate(p.x).getTime() - x0) / (x1 - x0)) * (w - L - R));
  const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (h - T - B);
  let grid = '';
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) grid += `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" class="grid-l"/><text x="${L - 7}" y="${Y(v) + 4}" text-anchor="end">${+v.toFixed(2)}</text>`;
  d.xy = d.pts.map((p) => [X(p), Y(p.y)]);
  const last = d.xy.at(-1);
  el.innerHTML = `<svg width="${w}" height="${h}">${grid}<text x="${x1 === x0 ? last[0] : L}" y="${h - 5}" text-anchor="${x1 === x0 ? 'middle' : 'start'}">${shortDate(d.pts[0].x)}</text>${x1 !== x0 ? `<text x="${w - R}" y="${h - 5}" text-anchor="end">${shortDate(d.pts.at(-1).x)}</text>` : ''}
    <polyline points="${d.xy.map((p) => p.join()).join(' ')}"/>${(d.xy.length < 25 ? d.xy : [last]).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.500"/>`).join('')}<line class="cross" y1="${T}" y2="${h - B}" hidden/></svg><div class="tip" hidden></div>`;
}
export function hoverChart(el, clientX) {
  const d = charts.get(el.dataset.chart);
  const tip = el.querySelector('.tip'), cross = el.querySelector('.cross');
  if (!d?.xy || !tip) return;
  if (clientX === null) { tip.hidden = true; cross.setAttribute('hidden', ''); return; }
  const x = clientX - el.getBoundingClientRect().left;
  let k = 0;
  d.xy.forEach((p, i) => { if (Math.abs(p[0] - x) < Math.abs(d.xy[k][0] - x)) k = i; });
  const p = d.pts[k];
  cross.setAttribute('x1', d.xy[k][0]); cross.setAttribute('x2', d.xy[k][0]); cross.removeAttribute('hidden');
  tip.innerHTML = `<b>${+(+p.y).toFixed(1)}</b> ${shortDate(p.x)}${p.label ? `<br>${esc(p.label)}` : ''}`;
  tip.hidden = false;
  tip.style.left = `${Math.min(Math.max(0, d.xy[k][0] - tip.offsetWidth / 2), el.clientWidth - tip.offsetWidth)}px`;
}

// ---------- plan & settings ----------
export function planView(ctx, ui, sync, config) {
  const types = { strength: 'Strength', rest: 'Rest' };
  for (const [id, s] of Object.entries(ctx.program.sessions)) if (!ctx.program.rotation.includes(id) && !s.optional) types[id] = s.name;
  const pr = ctx.profile.nutrition;
  return `<header class="field"><div class="top"><span>${esc(ctx.program.goal || '')}</span>${syncView(sync)}</div><h1>${esc(ctx.program.name)}</h1></header>
  <div class="wrap duo"><section><h2>Your week</h2><div class="sched">${E.DAYS.map((d) => { const v = ctx.program.schedule[d]; const t = v === 'strength' ? 'strength' : ctx.program.sessions[v]?.type || 'rest'; return `<label><i class="pip full t-${esc(t)}"></i><span>${E.DAY_NAMES[d]}</span><select id="day-${d}" data-in="day" data-day="${d}">${Object.entries(types).map(([id, n]) => `<option value="${esc(id)}" ${id === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`; }).join('')}</div>
    <p class="dim">Miss a strength day and nothing is lost. The rotation simply continues with the next workout.</p></section>
  <section><h2>Sessions</h2><p class="dim">These are the templates. Loads and reps are worked out from your log each time.</p>${Object.entries(ctx.program.sessions).map(([id, s]) => `<details class="tpl" data-key="tpl-${esc(id)}" ${ui.open?.has(`tpl-${id}`) ? 'open' : ''}><summary><i class="pip full t-${esc(s.type)}"></i><b>${esc(s.name)}</b><span>${esc(s.focus || '')}</span></summary>
    ${s.type === 'cardio' ? `<ol class="plain num">${s.ladder.map((l) => `<li>${esc(l.name)}</li>`).join('')}</ol><p class="dim">You move up after ${esc(s.advanceAfter)} good sessions, and back down if the knees complain.</p>` : `<ul class="edit-items">${s.items.map((it, i) => { const ex = exOf(ctx, it.ex); const a = `data-s="${esc(id)}" data-i="${i}"`; return `<li><b>${esc(ex.name)}</b><div><label>Sets<input ${a} data-in="tpl-sets" inputmode="numeric" value="${esc(it.sets)}"></label><label>${ex.unit === 'sec' ? 'Sec from' : 'Reps from'}<input ${a} data-in="tpl-lo" inputmode="numeric" value="${esc(it.reps[0])}"></label><label>to<input ${a} data-in="tpl-hi" inputmode="numeric" value="${esc(it.reps[1])}"></label>${btn('tpl-swap', 'Swap', '', a)}${btn('tpl-cut', 'Remove', '', a)}</div></li>`; }).join('')}</ul>${btn('tpl-add', 'Add exercise', 'soft', `data-s="${esc(id)}"`)}`}</details>`).join('')}</section>
  <section><h2>Work with an AI coach</h2><p>In Claude Code or Codex, open your training-data repo and say <q>What is my next training?</q> or tell it what you did. The app picks up the result within a minute.</p>
    <p>Any other chatbot works too. Copy the briefing, paste it there, then bring the plan it writes back here.</p>
    <div class="row">${btn('brief', 'Copy briefing', 'soft')}${btn('paste-plan', 'Paste a plan', 'soft')}</div></section>
  ${pr ? `<section><h2>Food and recovery</h2><ul class="plain"><li><b>Protein</b><span>${esc(pr.proteinGramsPerDay?.join('–'))} g a day</span></li><li><b>Calories</b><span>${esc(pr.calories)}</span></li><li><b>Weight trend</b><span>up ${esc(pr.weightGainPerMonthKg?.join('–'))} kg a month</span></li><li><b>Sleep</b><span>7 to 9 hours</span></li></ul></section>` : ''}
  <section><h2>Knee rules</h2><ul class="plain"><li><b>0–2</b><span>Fine. Progress as planned.</span></li><li><b>3–4</b><span>Same load, smaller range, no progress until calm.</span></li><li><b>5 or more</b><span>An easier exercise replaces the squat.</span></li></ul><p class="dim">Swelling, locking, giving way or pain at night is not a training question. See a physio or doctor.</p></section>
  <section><h2>This device</h2><ul class="plain"><li><b>Repo</b><span>${esc(config?.repo)}</span></li><li><b>Status</b><span>${esc(syncText(sync))}${sync.message ? `. ${esc(sync.message)}` : ''}</span></li></ul>
    <div class="row">${btn('sync', 'Sync now', 'soft')}${btn('export', 'Download backup', 'soft')}${btn('disconnect', 'Disconnect', 'link danger')}</div></section></div>`;
}

/** Plain-text context for a chatbot that cannot open the repo. */
export function briefing(ctx, today) {
  const next = E.planFor(ctx, today, { today });
  const logs = E.pastLogs(ctx).slice(-9).map((l) => ({ date: l.date, title: l.title, effort: l.effort, knee: l.knee, notes: l.notes || undefined, cardio: l.cardio && { ...l.cardio, step: l.cardio.step?.name }, sets: (l.entries || []).map((e) => `${e.ex}: ${e.sets.filter((s) => s.done).map((s) => `${s.load}x${s.reps}@${s.rir}`).join(', ')}${e.note ? ` (${e.note})` : ''}`).filter((t) => !t.endsWith(': ')) }));
  return `You are my strength coach. Today is ${today}. Review my recent training, comment briefly on form and progress, then write my next session.

Rules: follow the limits and preferences in PROFILE. Never pair exercises that need two different dumbbell weights. Leave 1-3 reps in reserve, change one thing at a time, respect the knee scores (0-2 fine, 3-4 hold, 5+ regress), 60 minutes at most. Sets are written load x reps @ reps in reserve. For exercises with levels the load is the level index, starting at 0.

End with ONE json code block in exactly this shape, using only exercise ids from the list:
{"date":"${today}","session":"strength-a","coachNote":"one or two sentences","items":[{"ex":"db-bench","sets":3,"reps":[8,12],"load":14,"rir":2,"rest":180,"why":"short reason"}]}

PROFILE ${JSON.stringify(ctx.profile)}
SESSIONS ${JSON.stringify(Object.fromEntries(Object.entries(ctx.program.sessions).map(([id, s]) => [id, s.items?.map((i) => `${i.ex} ${i.sets}x${i.reps.join('-')}`) || s.ladder?.map((l) => l.name)])))}
EXERCISES ${JSON.stringify(Object.fromEntries(Object.entries(ctx.exercises).map(([id, x]) => [id, x.levels || x.load])))}
STARTING POINT ${JSON.stringify(ctx.baselines)}
RECENT LOGS ${JSON.stringify(logs)}
WHAT THE LOG SAYS ${E.insights(ctx, today).map((i) => i.text).join(' ')}
THE APP WOULD SUGGEST ${JSON.stringify(next && { session: next.session, items: next.items?.map((i) => ({ ex: i.ex, sets: i.sets, reps: i.reps, load: i.load, goals: i.goals, rir: i.rir, why: i.why })) })}`;
}
