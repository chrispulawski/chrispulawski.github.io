// A small made-up program, so tests need no personal data.
const slot = (ex, sets, reps, rir, pair) => ({ ex, sets, reps, rir, rest: 60, ...(pair ? { pair } : {}) });
export const make = () => ({
  profile: { nutrition: null },
  exercises: {
    bench: { name: 'Bench', group: 'push', load: 'kg', step: 1, unit: 'reps', knee: 0, muscles: { chest: 1 }, start: 10, reps: [8, 12], cues: [], swaps: [] },
    raise: { name: 'Raise', group: 'push', load: 'kg', step: 1, unit: 'reps', knee: 0, muscles: { shoulders: 1 }, start: 3, reps: [12, 20], cues: [], swaps: [] },
    pull: { name: 'Pull-up', group: 'pull', load: 'levels', levels: ['Thick', 'Medium', 'Small', 'Bodyweight'], unit: 'reps', knee: 0, muscles: { back: 1 }, start: 2, reps: [5, 8], cues: [], swaps: [] },
    squat: { name: 'Box squat', group: 'legs', load: 'kg', step: 1, unit: 'reps', knee: 2, easier: 'step', muscles: { quads: 1 }, start: 8, reps: [8, 12], cues: [], swaps: [] },
    step: { name: 'Step-up', group: 'legs', load: 'none', unit: 'reps', knee: 1, muscles: { quads: 1 }, reps: [10, 15], cues: [], swaps: [] },
  },
  baselines: { bench: { sets: [8, 8, 8].map((reps) => ({ load: 14, reps, rir: 1.5 })) } },
  program: {
    name: 'Test', schedule: { mon: 'strength', tue: 'run', wed: 'strength', thu: 'rest', fri: 'strength', sat: 'run', sun: 'rest' }, rotation: ['a', 'b'],
    rules: { weeklySets: { chest: [4, 16], shoulders: [4, 16], back: [4, 16], quads: [4, 12] }, knee: { okUpTo: 2, holdAt: 3, regressAt: 5, calmSessionsToReturn: 2 }, deload: { minWeeks: 4, maxWeeks: 8, fallingLifts: 3 }, layoffDays: 14 },
    sessions: {
      a: { name: 'A', type: 'strength', items: [slot('bench', 3, [8, 12], 2, 'A'), slot('pull', 3, [5, 8], 2, 'A'), slot('squat', 3, [8, 12], 3)] },
      b: { name: 'B', type: 'strength', items: [slot('bench', 3, [8, 12], 2), slot('raise', 3, [12, 20], 1)] },
      abs: { name: 'Abs', type: 'extra', optional: true, items: [slot('step', 2, [10, 15], 2)] },
      run: { name: 'Run', type: 'cardio', mode: 'run', maxEffort: 8, advanceAfter: 2, ladder: [{ name: 'Walk', minutes: 30 }, { name: 'Run-walk', warm: 5, repeat: 8, work: { label: 'Run', sec: 60 }, ease: { label: 'Walk', sec: 120 }, cool: 5 }] },
    },
  },
  body: { entries: [] }, logs: [], plans: {},
});
export const log = (date, session, entries, extra = {}) => ({
  id: `${date}-${session}`, date, session, title: session, type: 'strength', status: 'done', knee: { during: 0, nextMorning: 0 },
  entries: Object.entries(entries).map(([ex, sets]) => ({ ex, note: '', sets: sets.map(([load, reps, rir]) => ({ load, reps, rir, done: true })) })), ...extra,
});
