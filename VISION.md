# Vision — Job App Filler (job-app-filler)

A Manifest-V3 browser extension that auto-fills job application forms. It discovers fields on ATS boards (Workday, Greenhouse classic + React, Ashby), fills them from locally stored answers and an uploaded resume file, and uses an optional LLM (any OpenAI-compatible endpoint) for the remaining fields. The user sees exactly one control: the global "✨ Apply All" floating button. The extension never alters form layout, never shows per-field widgets, costs $0 to run, and stores all data in `chrome.storage.local`.

The factory's job for this repo is **defect elimination**: find, reproduce, and fix every bug, crash, and failed interaction — not to add features or rearchitect.

## Goals

- Zero uncaught exceptions: neither the content script (isolated world) nor the injected script (page world) may throw during page load, field registration, or Apply All execution. An exception in one field's `RegisterInputs` must never prevent the Apply All button from mounting.
- The Apply All button is visible and clickable on every page with a supported form, at all times — including after React SPA re-renders (the MutationObserver re-mount must keep it alive).
- Form layout is never changed: no injected element may increase a field's height, move ATS controls, or write non-user text ("jaf", logo text) into inputs.
- Every supported ATS field type fills correctly: text inputs, React-controlled inputs (native setter + input event), dropdowns, searchable dropdowns, checkboxes (`checked`, not `value`), multi-select, address, and file uploads (resume attach must land a real file on Greenhouse classic/react, Ashby, and Workday upload fields).
- Apply All is deterministic and staged: fields with stored answers fill without any network call; only remaining fields go to the LLM; the status line reports the count of each (`Applied N fields ✓ + M file(s) ✓`).
- Storage schema `answers1010` (`{autoIncrement, store: [[id, record]]}`) stays backward-compatible: reads tolerate both the Map-like array and missing keys; writes never corrupt existing answers.
- `npm run build` exits cleanly and produces a loadable `dist/`; `tsc --noEmit` has no new errors (pre-existing `mui-markdown/mdx` type error is known and allowed).
- Every regression that reached a user (button not visible, inflated fields, crash on form load) stays fixed across rebuilds: a re-introduction of any of them is a P0 defect.

## Target users

- **Shalom (owner)** — installs the built `zip` into branded Chrome/Edge, uses it on real ATS applications, and judges fixes by screenshots plus the status line. He rejects text-only claims.
- **End users** — non-technical job seekers who load the unpacked extension; they see only the button and the popup (resume upload, resume text, LLM config).
- **Consumer APIs** — the DOM itself and `chrome.storage.local`: correctness is judged by what the ATS actually renders after Apply All, not by internal state.

## Principles

- **$0 forever** — no paid API, no subscription, no server. The LLM must be any OpenAI-compatible endpoint the user configures (DeepSeek, freeinference.org, localhost). Never hard-code a paid provider or introduce a required external service.
- **One button, no widgets** — the ONLY injected UI is the Apply All button. Never re-add per-field widget rows (Fill/Save/MoreInfo), logos, or icons. Dead widget code (`src/inject/app/App.tsx`, `FieldWidgetButtons`, `MoreInfoPopper`) stays dead — deleting it is fine, re-activating it is a violation.
- **Evidence over claims** — every PR must paste reproducible command output: the repro script run, the before/after field dump, the status line, and (for visual issues) screenshots. "Should work now" is not evidence.
- **No layout mutation** — a fix is wrong if it changes a field's height, the ATS's spacing, or where upload controls sit.
- **Local-first** — data lives in `chrome.storage.local`; nothing leaves the browser except the optional user-configured LLM request from the background service worker.
- **Dependency-light** — no new runtime dependencies unless the fix requires it; build stays on webpack + the existing toolchain.
- **Root cause, not symptom** — a crash swallowed by a `try/catch` with no logged cause is a defect; the underlying throw must be found and fixed.
- **Stable bridge** — the content-script ↔ injected-script bridge (DOM CustomEvents with UUID event names, `Client`/`Server`) must never break; messages must resolve or time out cleanly.

## Out of scope

- New features, new ATS support, UI redesigns, or rearchitectures (the factory fixes defects only).
- Moving away from Manifest V3 / the two-script split / the CustomEvents bridge.
- Workday's closed shadow-root traversal gap (a known limitation; a fix is only in scope if it is a defect, not an enhancement — confirm before touching).
- Paid services of any kind (BetterContact, Apollo, ZoomInfo, hosted LLM keys).
- Rebranding, licensing, or attribution changes (BSD attribution was deliberately removed at the owner's request — never re-add it).
- Anything outside this repo: Pluck, Applyr, JobPond, JobBidder, n8n, or other projects.

## Quality bar

- Every behavior change ships with a reproduction: the exact failing input/page + the exact failing output, and the same run after the fix showing the pass. Live proof uses Playwright's OSS Chromium under `xvfb-run -a` (`--load-extension` is blocked in branded Chrome 137+) with a clean profile per run.
- The AI path is tested against the local mock LLM (`mock-llm.js`, returns `{choices:[{message:{content: JSON.stringify({answers})}}]}`). A test that adds `http://127.0.0.1/*` to manifest `host_permissions` must REVERT that line before the build ships.
- Fills are verified three ways, not one: (a) DOM dump reading `.checked` for checkboxes (`.value` stays `"on"`), (b) `chrome.storage.local.get('answers1010')` for stored-answer truth, (c) screenshot for the rendered form. The button's status text is the acceptance line.
- Visual fixes include screenshots before and after, verified by a vision model; the user insists on screenshots during debugging, not just at the end.
- `npm run build` exits with code 0; the built `dist/` loads unpacked in branded Chrome.
- A fix that fails verification twice pauses the factory — no third attempt without a human.
- Any change that re-introduces a field-inflation, hidden-button, or load-crash regression is rejected even if its own feature works.

## Protected areas

Paths/topics that always need a human; the factory never merges changes touching them — they go to the owner's inbox.

- **`src/static/manifest.json`** — host_permissions (never ship a localhost/test origin), name/version (version bumps are owner-controlled), content script declarations.
- **`src/shared/utils/ai.ts`** — the AI prompt tiers ("answer all questions" graduated rules: exact resume facts, professional prose for open questions, inferred yes/no and location, never invent employers/schools/URLs/numbers) are core behavior; changes require owner sign-off.
- **`verify-*.js`, `mock-llm.js`, `repro-*.js`** — verification scripts are the factory's own evidence semantics; append-only, never silently weakened.
- **`dist/`** — build output; never commit or hand-edit.
- **`answers1010` storage schema** — its shape and key names are a contract with all installed copies; migrations are destructive and owner-approved.
- **The Apply All button itself** — its id (`jaf-ai-button`), position (bottom-right), label, and the mount-before-registration + observer re-mount order are load-bearing. Style tweaks need owner confirmation; functional changes need both a repro and a screenshot.
- **Credentials, API keys, `.env`, personal data** — never read, printed, or committed.
- Backlog size — the factory works only on the defects it is asked to fix; no self-appointed feature work.