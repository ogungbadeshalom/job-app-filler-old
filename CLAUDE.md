# CLAUDE.md — Apply All (Job App Filler)

Chrome MV3 extension that auto-fills job applications on ATS boards (Greenhouse, Ashby, Workday) with saved answers + an AI LLM call, attaches a resume file, and optionally clicks Continue/Next (never Submit). User: Shalom — runs a job-application agency; the extension is used by his workers on real forms. **Every dollar of AI cost is real; the extension itself must be reliable. He has had bad experiences: button disappearing, fields not filled, cover letter = resume dump. Accuracy and screenshots-as-proof are mandatory.**

## Stack
- TypeScript, React (preact-compat), webpack 5 (`webpack.common.js`), Manifest V3, `chrome.storage.local`, service worker message passing.
- Build: `npm run build` → `dist/`. Install = chrome://extensions → Load unpacked → `dist/`.
- Test harnesses are plain Node + `playwright` (repo has playwright-core deps; run with the system chromium at `/root/.cache/ms-playwright/`).

## Architecture (what goes where)
- `src/contentScript/contentScript.ts` — entry; registers field input classes per host; throws if no resumeText/apiKey.
- `src/inject/inject.tsx` — **the Apply All floating button + the fill pipeline**. Mounts `#jaf-ai-button`; on click: (0) attach stored resume file to file fields, (1) fill fields that already have a saved answer (except `Textarea` — always AI-fresh so stale cover letters can't win), (2) ask AI only for missing fields, fill by **field path** (`{section, fieldType, fieldName}`) not registry index (indexes drift on ATS re-render), (3) click a Continue/Next button if present (never Submit). Status text is shown in a small dark bubble above the button.
- `src/background/background.ts` — `aiAutofill` handler; fetches `settings.apiBase` with `Authorization: Bearer <apiKey>`, body `{model, messages, temperature:0, max_tokens:8000}`, parses the model's JSON into `{index, answer:{path, value}}[]`.
- `src/popup/app/App.tsx` — settings UI (API base/key/model, resume file upload, resume text), pdfjs-based PDF text extraction (v3.1.1+), instructions.
- `src/inject/app/services/formFields/<ats>/` — per-ATS field adapters: TextInput, Textarea, Dropdown* , Checkbox*, File, NumberInput, AddressSearchable. Each adapter exposes `{type, index, section, fieldName, fieldType, element, answer(), fill(), currentValue(), triggerReactUpdate()}`; `File` adapters expose `attachFile(file)`.
- `src/shared/utils/crossContextCommunication/` — service-worker ⇄ page messaging (contentScriptAPI.send).
- `src/shared/utils/fieldFillerQueue.ts` — serialize fills so React re-renders don't race.

## THE BUTTON — read this first (v3.2.0 bug was a 20-line mystery)
The button mounts into a **shadow root** host (`all:initial`, `position:fixed;bottom:16px;right:16px;z-index:2147483647`) appended to `document.body` (never directly under `<html>`: React-hydrated boards like the new Greenhouse job-boards throw the whole `<html>` away if an extension node sits under it, which first took the button with it). A MutationObserver + a **never-give-up keeper**: rate-limited (max 10 remounts per 2s, then 1/s via setInterval) and re-attached on `requestAnimationFrame` AFTER the page's own update — ported from JobberSoft Capture's overlay (reference zip studied 2026-12-03).

**KNOWN BUG (fixed in working tree, unverified until a headed rebuild/proof): the shadow host was mounted with `style.visibility = 'hidden'` and never restored → button existed (all existence checks passed) but was invisible on every board.** The fix: removed the hide line; host is visible the moment it mounts. `verify-10forms.js` now checks **computed visibility + bounding rect**, not just existence — never regress to existence-only checks.

## Fill technique that WORKS (do not "simplify")
- Classic Greenhouse (boards.greenhouse.io): `new InputEvent("input", { bubbles: true })` — non-bubbling events never reach React's root listener and the re-render wipes the DOM value.
- Greenhouse React (job-boards.greenhouse.io): use the native prototype value setter (`Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set`) + `dispatchEvent(new Event('input', { bubbles: true }))`. NEVER `onChange({currentTarget})` — React reads `event.target.value`.
- File attach: set `input.files` via DataTransfer + dispatch `change` (Ashby); React props `onChange({target:{files}})` (greenhouseReact); drag-drop fake event with dataTransfer.files (classic GH); delete-button loop + onDrop (Workday). Do NOT attach resume to cover-letter file fields.
- Fill by path, never by registry index; ATS re-renders re-register fields and indexes drift.

## VERIFIED (2026-12-03, 10 live forms, mock LLM at 127.0.0.1:8798)
`gh-gitlab ×4 (2 OK 6 filled + 2 "no form detected" that ARE legitimately form-less listing pages), vercel ×3 (9/6/9 filled), gh-embed-gitlab (6 filled), ashby-linear (11 filled)`: button mounted+visible, no hang, status settles, text fields persist in DOM (Daniel Morgan / shallyboy2022@gmail.com …). Covered by `verify-10forms.js` (urls from live board APIs; note several earlier URLs were dead 302s — always verify job ID liveness first).

## DROPDOWN OPTION MATCHING — VERIFIED (2026-12-03, commit 500ab21, mock at 127.0.0.1:8797)
The former #1 gap is FIXED. Two layers: (1) the AI prompt now carries each dropdown's real `options` list and the rules demand an exact-option answer; (2) at fill time `bestOptionMatch()` (fuzzy: exact → normalized → acronym "USA"/"US" → jaccard/overlap/prefix) snaps stored/LLM answers to a real option, so `greenhouseReact` Dropdown/DropdownSearchable/DropdownMultiSearchable no longer require exact `innerText ===` and skip the click. Re-ran `verify-10forms.js` against live boards: **all 10 forms button=Y hang=no**, text fields filled, and the GH React **country dropdown now registers a real selected value in the DOM (`"United States of America"`)** — previously NO CHANGE. Ashby showed no react-select dropdowns (its form uses text/date inputs — dd=0 expected). A `-test` manifest version suffix made Chromium hang `launchPersistentContext` (sw=0); the test manifest must use a plain semver (e.g. `3.2.1`).

## KNOWN GAPS / NEXT WORK (honest state)
1. **DONE — dropdown option matching (Greenhouse React)**: fixed in 500ab21 (options in AI request + fuzzy answer→option at fill). Remaining refinement if countries/timezones with large option lists ever mismatch: feed the react-select open-menu options into the prompt too (currently best-effort `options` getter reads the open menu, but menus are closed during `collectFields()` → returns `[]` for react dropdowns; the country still filled because the mock answered exactly "United States"). A follow-up could open each react menu once during collection to enrich the LLM prompt.
2. **pdfjs worker wiring**: `pdfjs-dist` installed, `App.tsx` uses it, but `webpack.common.js` CopyPlugin needs the worker file pattern (`pdf.worker.min.mjs`) so `chrome.runtime.getURL('pdf.worker.min.mjs')` resolves in the popup.
3. manifest `host_permissions` must stay: `https://api.deepseek.com/*`, `https://freeinference.org/*`, `https://api.openai.com/*` — **NO `http://127.0.0.1/*` in shipped builds** (test-only; `grep -c 127.0.0.1 dist/manifest.json` must be 0 before ship). Version bumps: manifest `version` + a git tag; keep the zip in `/root/tunnel-serve/job-app-filler-current.zip` and the public trycloudflare link fresh when shipping.
4. Some Greenhouse job listing pages are form-less (form mounts lazily or is an iframe-less "apply elsewhere" page) — button correctly says "No form fields detected"; don't treat as a bug.

## Test loop
1. Mock LLM: `node mock-llm.js` (`MOCK_PORT=8798` default; resume-aware: Daniel Morgan, shallyboy2022@gmail.com, github.com/danielmorgan-dev, San Francisco, United States, short cover letter; now dropdown-option-aware — answers real options from the `options` array in the prompt). Needs the **test manifest** (`host_permissions` + `http://127.0.0.1/*`) — patch via the saved `/tmp/manifest-prod.json`. **WARNING: do NOT use a `-test` version suffix** — Chromium 159's MV3 loader hangs `launchPersistentContext` (sw=0, no service worker) on a non-semver extension version. Use a plain valid version, e.g. `3.2.1`.
2. Build: `npm run build` (~2 min, 3 pre-existing webpack warnings are fine). `npx`/`npm` may not be on PATH — run `./node_modules/.bin/webpack --config webpack.prod.js`.
3. `node verify-10forms.js` (headed; use `xvfb-run -a` — the standing `Xvfb :98` can hang headed launches; chromium 159 + playwright-core at `/root/job-app-filler/node_modules` with `NODE_PATH` + `PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright`). Screenshots land in `/tmp/jaf-shots/`; send them to the user as proof.
4. Prod ship: restore prod manifest, rebuild, `grep -c '127.0.0.1' dist/manifest.json` = 0, zip → `/root/tunnel-serve/job-app-filler-current.zip`, restart cloudflared tunnel, verify the public URL returns 200, send the link.

## Environment quirks (this box)
- The old `Xvfb :99` (1600x1000, root, from Oct) is flaky/broken for Playwright launches, and the standing `Xvfb :98` can HANG headed extension loads (`launchPersistentContext` with `--load-extension` times out) — prefer `xvfb-run -a` (fresh display), which is reliable. Headed launch takes ~10-20s; timeouts at 180s usually mean stale profiles in `/tmp/jaf-*` — `pkill -f chrome-linux64` + delete profiles + retry. Do NOT run two Xvfb on the same display.
- `npx tsc --noEmit` shows one pre-existing node_modules error (`mdx/types`) — unrelated, ignore.
- Memory is tight (3.8G): don't leave Chromium profiles around.

## Git
Main branch. Recent commits: v3.1.0 (path-based fills, cover-letter rule, 8k tokens, auto-Continue), v3.1.1 (pdfjs extract, file-field cover-letter exclusion), v3.2.0 (shadow-root button + keeper, invisible-button fix), 500ab21 (dropdown option matching: options in AI prompt + fuzzy answer→option at fill). **Commit the working tree before starting new work.** Never fabricate verification results — if it wasn't proven live, say so.