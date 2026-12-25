# Training

A personal training app: log workouts, see the calendar and progress, and get the next session worked out from the log.
Plain HTML, CSS and JavaScript with no build step and no dependencies. Works offline and installs to a phone's Home Screen.

This repo holds **no personal data**. Workouts, program and plans are JSON files in a separate private repo,
read and written through the GitHub API with a key that stays on the device.

| File | Role |
|---|---|
| `js/engine.js` | Progression, knee rules, deloads, volume, validation. Pure functions. The data repo keeps a copy in `tools/engine.js` |
| `js/store.js` | Offline storage and sync, with three-way merging |
| `js/views.js` | State to HTML, charts, the chatbot briefing |
| `js/app.js` | Actions, timers, start-up |
| `sw.js` | Offline app shell. Add new files to `SHELL` |

Tests: `cd training && node --test test/*.test.js`. After changing the engine, copy it to the data repo.

The Archivo typeface is under the SIL Open Font License, see `fonts/OFL.txt`.
