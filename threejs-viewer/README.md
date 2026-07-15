# threejs-viewer

Three.js model viewer with an LLM-driven model generation pipeline. Load and browse `defineModels([...])` scene scripts in-browser, or request a new model from a text prompt and have Claude Code generate it.

## Run

```
npm install
npm start
```

Serves the app at `http://localhost:5000` (override with `PORT`).

## Viewer

- `index.html` / `main.js` — Three.js scene (OrbitControls, lights, grid), a script picker backed by `GET /api/models`, and a "request a new model" panel.
- `scene-builder.js` — shared model-loading logic (`evalModelsScript`, `createModelLoader`) used by both `main.js` and the offscreen screenshot renderer, so the two never drift on what a model descriptor means.
- `models/models.js` — the format convention, documented in its header comment. Supported descriptor types: `box`, `sphere`, `cone`, `cylinder`, `torus`, `plane`, `gltf`. Each has optional `position`/`rotation`/`scale` `[x,y,z]` arrays and a `color` (hex int or CSS string); `gltf` needs a `url`.
- `models/*.js` — generated/hand-written scene scripts, each a single `defineModels([...])` call, loaded dynamically via `eval()`.

## Server (`server.js`)

- `GET /api/health`
- `GET /api/models` — lists `models/*.js` scripts
- `GET /api/paradigms` — lists available generation paradigms (`method0`..`method3`)
- `POST /api/generate/:paradigm` — body `{ prompt: string }`, runs the given generator and writes a new `models/*.js` file. Each request is logged (via `generators/logger.js`) with a pointer to that run's own log file.

## Generation paradigms (`generators/`)

Each paradigm shells out to the `claude` CLI (see `generators/shared.js#runClaude`) with the model-format convention (from `models/models.js`) and `MODEL_VALIDATION.md` fed in as grounding, and increasing amounts of self-checking:

- **method0** — one-shot: Claude writes the file directly, no self-checking.
- **method1** — two-stage: Claude first expands the prompt into a written spec (saved as `<name>.spec.md`), then writes the model from that spec.
- **method2** — self-validating: Claude writes, runs `scripts/validate-model.js` itself via Bash, and fixes/re-validates in a bounded loop; the server independently re-runs the validator rather than trusting Claude's own "PASS".
- **method3** — visually-validating: Claude writes a draft, `render/capture.js` renders it headlessly from four angles (front/side/top/iso), and Claude judges its own screenshots (saved under `<name>.shots/attemptN/`), revising until it approves or `MAX_ATTEMPTS` is hit. The judgment trail is saved as `<name>.review.json`.

All generators refuse to touch any file outside their intended target (`shared.js#diffUnexpectedChanges` diffs `git status` before/after).

- `generators/logger.js` — every `generate()` call gets its own log file under `logs/` (gitignored), capturing each Claude CLI turn as it streams in (assistant text, tool calls, tool results, final result) — the only way to see method2/method3's internal write/validate/fix or write/render/judge iterations, not just the final outcome. The response from `POST /api/generate/:paradigm` includes `logFile` pointing at it.

## Validation

- `MODEL_VALIDATION.md` — the full checklist (code correctness, geometry integrity, polygon budget, transform sanity, performance, sandboxing) a generated model script should satisfy.
- `scripts/validate-model.js` — the programmatic subset of that checklist that can be checked statically (schema/types/forbidden APIs/size), runnable standalone (`node scripts/validate-model.js <path>`) or from method2/method3.

## Screenshot rendering (`render/`)

- `render/viewer.html` + `render/viewer.js` — a headless variant of the main viewer that loads one model, positions the camera at a requested angle, and signals `window.__renderDone`/`window.__renderError`.
- `render/capture.js` — drives headless Chrome via `puppeteer-core` (needs a local Chrome/Chromium; set `CHROME_PATH` if it's not in one of the default locations) against the app's own running server to capture `front`/`side`/`top`/`iso` screenshots for a model.
