import { createRoot } from 'react-dom/client'
import React from 'react'

import { RegisterInputs as workday } from './app/services/formFields/workday'
import { RegisterInputs as greenhouse } from './app/services/formFields/greenhouse'
import { RegisterInputs as greenhouseReact } from './app/services/formFields/greenhouseReact'
import { RegisterInputs as ashby } from './app/services/formFields/ashby'
import { FIELD_REGISTRY } from './app/services/formFields/baseFormInput'
import { AiField } from '@src/shared/utils/ai'
import { localStorageToFile } from '@src/shared/utils/file'
import { contentScriptAPI } from './app/services/contentScriptApi'
import { sleep } from '@src/shared/utils/async'

type InputSetup = (node: Node) => Promise<void>

/**
 * Module-level run guard: React's `busy` state is asynchronous — two rapid
 * clicks can both pass `if (busy) return` before the re-render lands, firing
 * two concurrent aiAutofill calls (double LLM spend + racing fills of the
 * same fields). The synchronous flag closes the race for real.
 */
let applyAllInFlight = false
const inputRegistrars: [string, InputSetup][] = [
  ['myworkdayjobs.com', workday],
  ['myworkdaysite.com', workday],
  ['job-boards.greenhouse.io', greenhouseReact],
  ['boards.greenhouse.io', greenhouse],
  ['boards.eu.greenhouse.io', greenhouse],
  ['ashbyhq.com', ashby],
]
const noopRegistrar: InputSetup = async () => {}
const getRegisterInput = (domain: string): InputSetup => {
  return (
    inputRegistrars.find((site) => {
      return domain.endsWith(site[0])
    })?.[1] ?? noopRegistrar
  )
}

const run = async () => {
  const RegisterInputs = getRegisterInput(window.location.host)
  const observer = new MutationObserver(async (_) => {
    // The button must mount FIRST and survive anything field-registration
    // throws (a throwing RegisterInputs once killed run() before mountAiButton,
    // so the button never appeared on some boards).
    try {
      mountAiButton()
    } catch {}
    try {
      RegisterInputs(document)
    } catch {}
  })
  observer.observe(document.body, {
    childList: true,
    subtree: true,
  })

  // Never-give-up button keeper (JobberSoft overlay design): a React-hydrated
  // page (new Greenhouse boards) or a multi-step form that rebuilds <body>
  // destroys the button host on every re-render. Re-attach on the next frame
  // AFTER the page's own update — rate-limited so a page that re-renders on
  // every frame only costs us a handful of re-mounts, then one a second.
  let queued = false
  let recent: number[] = []
  const keep = () => {
    queued = false
    const el = document.getElementById('jaf-ai-button')
    if (el && el.isConnected) return
    const now = Date.now()
    recent = recent.filter((at) => now - at < 2000)
    if (recent.length >= 10) return
    recent.push(now)
    try {
      mountAiButton()
      // a manual popover is closed when its host is re-appended: re-show it
      const host = document.getElementById('jaf-ai-button')
      if (host && typeof host.showPopover === 'function' && !host.matches(':popover-open')) {
        host.showPopover()
      }
    } catch {}
  }
  const keepObserver = new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(keep)
  })
  keepObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['open'],
  })
  setInterval(keep, 1000)

  try {
    mountAiButton()
  } catch {}
  try {
    RegisterInputs(document)
  } catch {}
}

/**
 * Read a dropdown/select field's real option list, opening its menu once if it
 * is currently closed. React-select and classic select2 menus only render their
 * option nodes while open, so their `options` getter returns [] during a cold
 * collect — previous behavior left those fields option-less in the LLM prompt,
 * which is exactly where the model "copies one answer across similar dropdown
 * questions" (no real options to tell them apart). Briefly opening the menu
 * once enriches the prompt with each field's OWN options.
 */
async function enrichOptions(field: any): Promise<string[]> {
  const existing: string[] = field?.options
  if (Array.isArray(existing) && existing.length > 0) return existing
  if (
    typeof field?.openDropdown !== 'function' ||
    typeof field?.closeDropdown !== 'function'
  ) {
    return (Array.isArray(existing) ? existing : [])
  }
  try {
    field.openDropdown()
    await sleep(150) // let the menu render its option nodes
    const opts: string[] = field.options ?? []
    try { field.closeDropdown() } catch {}
    return Array.from(new Set(opts.filter(Boolean)))
  } catch {
    // never let a collection-side menu toggle break the whole fill; the
    // fill-time bestOptionMatch() still snaps a text answer to a real option.
    try { field.closeDropdown() } catch {}
    return (Array.isArray(existing) ? existing : [])
  }
}

/** Collect all discovered fields into AiField descriptors (live fields only). */
async function collectFields(): Promise<AiField[]> {
  // Snapshot the connected fields up front: enrichment awaits menu opens, and
  // the ATS can re-render/regrow the registry meanwhile; a stable snapshot
  // keeps each descriptor's index pointing at the field it answered.
  const connected = FIELD_REGISTRY.map((field, index) => ({ field, index })).filter(
    ({ field }) => {
      const live = field.element.isConnected
      // File fields are handled by resume-attach, never sent to the LLM (the
      // model answers them with text, which then blows up File.fill()).
      const ftype = String(field.fieldType)
      return (
        live &&
        ftype !== 'FileInput' &&
        ftype !== 'SingleFileUpload' &&
        ftype !== 'MultiFileUpload'
      )
    }
  )
  const out: AiField[] = []
  for (const { field, index } of connected) {
    const options = await enrichOptions(field as any)
    out.push({
      index,
      label: field.fieldName || field.fieldType,
      fieldType: field.fieldType as string,
      path: field.path,
      // For dropdown/select fields, hand the LLM the real option list so its
      // answer can match (never a free-form guess). Enriched by opening the
      // menu once for react/select2 dropdowns; native <select> fields expose
      // their options directly. Fuzzy fill() still snaps answers at fill time.
      ...(options.length > 0 ? { options } : {}),
    })
  }
  return out
}

/** Collect live file-upload fields (for resume attachment). */
function collectFileFields() {
  return FIELD_REGISTRY.filter((f) => {
    if (!f.element.isConnected) return false
    if (
      f.fieldType !== 'FileInput' &&
      f.fieldType !== 'SingleFileUpload' &&
      f.fieldType !== 'MultiFileUpload'
    ) {
      return false
    }
    // NEVER attach the resume to a cover-letter upload field — the cover
    // letter is a different document. This was dropping the user's resume
    // into the cover letter file box ("it only fills resume + cover letter").
    const label = String(f.fieldName || '').toLowerCase()
    if (label.includes('cover') && label.includes('letter')) return false
    if (label.includes('coverletter')) return false
    return true
  })
}

/**
 * Find a step-advance button (Continue / Next) on the page.
 * HARD RULE: never matches Submit / Apply / Finish / Review — those send the
 * application. Only pure navigation buttons text like "Continue", "Next",
 * "Continue to next step" are candidates.
 */
function findContinueButton(): HTMLElement | null {
  const buttons = [
    ...document.querySelectorAll<HTMLElement>(
      // NEVER input[type="submit"]: value-as-label inputs ("Save and
      // Continue", "Next") submit the form on the final step regardless of
      // their label — submission is always the human's click.
      'button, [role="button"], input[type="button"]'
    ),
  ]
  const text = (el: HTMLElement) =>
    (el.textContent || el.getAttribute('value') || '').replace(/\s+/g, ' ').trim()
  const isNav = (t: string) =>
    /^(continue|next|continue to next step|continue to next|next step|save and continue|continue later)$/i.test(t)
  const isSubmit = (t: string) =>
    /submit|apply|finish|review|send|confirm|complete|done|hire/i.test(t)
  return (
    buttons.find((b) => {
      const t = text(b)
      if (!t) return false
      const visible =
        b.getClientRects().length > 0 &&
        b.getBoundingClientRect().height > 0 &&
        !(b as HTMLButtonElement).disabled
      // Only the button's OWN label decides. (A parent/textContent check is
      // wrong: the parent nearly always contains the whole form, including a
      // "Submit Application" button, which would falsely reject Continue.)
      return visible && isNav(t) && !isSubmit(t)
    }) || null
  )
}

/**
 * Global floating "Apply All" button. Persistent: re-mounted by the observer.
 * Structure follows JobberSoft's proven overlay design:
 *  - shadow root with all:initial — the ATS's own reset/z-index/box-sizing
 *    can't restyle or break the button on any board
 *  - top-layer popover ("manual") — drawn above everything the page has,
 *    whatever its z-indexes, and immune to body transforms breaking "fixed"
 *  - appended to <body> (never directly under <html>): React-hydrated pages
 *    (the new Greenhouse boards) throw the whole <html> away if an extension
 *    node sits under it, which took the button with it a second after it
 *    appeared
 */
function mountAiButton() {
  const containerId = 'jaf-ai-button'
  const existing = document.getElementById(containerId)
  if (existing) {
    existing.style.display = 'flex'
    return
  }
  const host = document.createElement('div')
  host.id = containerId
  host.style.cssText = 'all:initial;position:fixed;bottom:16px;right:16px;z-index:2147483647;display:flex;'
  // NOTE: never set visibility:hidden here — the button must be visible the
  // moment it mounts. (A prior "hide until ready" line made it invisible on
  // every board while the existence checks still passed.)
  const root = host.attachShadow({ mode: 'open' })
  const inner = document.createElement('div')
  root.appendChild(inner)
  ;(document.body ?? document.documentElement).appendChild(host)

  createRoot(inner).render(
    <div
      style={{
        position: 'fixed',
        bottom: 16,
        right: 16,
        zIndex: 2147483647,
        fontFamily: '-apple-system, Segoe UI, system-ui, sans-serif',
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <AiButton
        onClick={async (status) => {
          const fields = await collectFields()
          const fileFields = collectFileFields()
          if (fields.length === 0 && fileFields.length === 0) {
            status('No form fields detected on this page.')
            return
          }

        // 0) Attach the stored resume file to every file-upload field.
        let filesAttached = 0
        if (fileFields.length > 0) {
          const settingsRes = await contentScriptAPI
            .send('getAiSettings')
            .catch(() => null)
          const storedResume = settingsRes?.ok
            ? (settingsRes.data as any)?.resumeFile
            : null
          if (storedResume) {
            try {
              const resumeFile = localStorageToFile(storedResume)
              for (const field of fileFields) {
                const ok = await (
                  field as any
                )
                  .attachFile?.(resumeFile)
                  .catch(() => false)
                if (ok) filesAttached++
              }
            } catch {}
          }
        }

        // 1) Fill fields that already have a saved answer (no API needed) —
        // EXCEPT essay/textareas (cover letter, open questions): those must
        // always be regenerated by AI so a stale saved answer (e.g. resume
        // text pasted into the cover letter by an earlier run) can't win.
        let filled = 0
        const filledIndexes = new Set<number>()
        for (const [i, field] of FIELD_REGISTRY.entries()) {
          if (!field.element.isConnected) continue
          if (field.fieldType === 'Textarea') continue // always AI-fresh
          const answers = await field.answer().catch(() => [])
          if (answers.length > 0) {
            await field.fill().catch(() => {})
            field.triggerReactUpdate()
            filled++
            filledIndexes.add(i)
          }
        }

        // 2) Ask AI only for the fields still missing an answer.
        const aiFields = fields.filter((f) => !filledIndexes.has(f.index))
        let aiFilled = 0
        if (aiFields.length > 0) {
          status(`Asking AI for ${aiFields.length} fields...`)
          try {
            const res = await contentScriptAPI.send(
              'aiAutofill',
              aiFields,
              120000
            )
            console.log('[jaf] aiAutofill resolved, ok=', res?.ok)
            if (!res?.ok) {
              // Surface the REAL failure reason (bridge Error messages from
              // contentScript like 'No API key saved…' arrive as
              // data.message), never a generic 'failed'.
              const reason = String(
                res?.data?.message ||
                  (res as any)?.error ||
                  'AI request failed — check your API key/model/base URL'
              )
              status(`${filled} filled from saved answers. AI: ${reason}`)
              return
            }
            const saved = (res.data || []) as {
              index: number
              answer: { path?: { section?: string; fieldType?: string; fieldName?: string } }
            }[]
            if (saved.length === 0) {
              status(
                `${filled} filled from saved answers. AI returned NO usable answers (unparseable or empty response) — check your API key/model.`
              )
              return
            }
            // Fill by PATH, not by index: the AI saved each answer under the
            // field's path {section, fieldType, fieldName}. Ashby/Greenhouse
            // re-render the form while the LLM is thinking, re-registering
            // fields (FIELD_REGISTRY grows, indexes drift), so FIELD_REGISTRY[index]
            // at fill time can point at a different field than the one the AI
            // answered. Locate the connected field whose path matches instead.
            for (const s of saved) {
              const p = s.answer?.path
              if (!p) continue
              // never run File fill logic from AI text answers
              if (/file|upload/i.test(String(p.fieldType))) continue
              const field = FIELD_REGISTRY.find(
                (ff) =>
                  ff.element.isConnected &&
                  ff.fieldType === p.fieldType &&
                  ff.fieldName === p.fieldName &&
                  (ff.section || '') === (p.section || '')
              )
              if (!field) {
                console.log('[jaf] fill target NOT FOUND for', p.fieldName, p.fieldType)
                continue
              }
              const before = String((field as any).currentValue?.() ?? '').slice(0, 20)
              await field.fill().catch((e) => console.log('[jaf] fill threw', e))
              field.triggerReactUpdate()
              const after = String((field as any).currentValue?.() ?? '').slice(0, 20)
              if (before !== after) {
                console.log('[jaf] filled', p.fieldName, '=>', JSON.stringify(after))
                aiFilled++
              } else if (after !== '') {
                // already carried the correct value before this run — the DOM
                // is right, count it. An empty after = the fill never landed
                // (unmatched dropdown option etc.) — do NOT count it.
                console.log('[jaf] already correct', p.fieldName)
                aiFilled++
              } else {
                console.log('[jaf] NO CHANGE on', p.fieldName, '(', p.fieldType, ')')
              }
            }
          } catch (err) {
            status(
              `${filled} filled from saved answers. AI error: ${
                String((err as Error).message || err)
              }`
            )
            return
          }
        }
        const total = filled + aiFilled
        // 3) Click a Continue/Next button IF one is present — never Submit
        // (submission is always the human's click). Advancing reveals the next
        // form section, which the MutationObserver re-registers for another
        // Apply All pass.
        let advanced = ''
        try {
          const nav = findContinueButton()
          if (nav) {
            nav.click()
            advanced = ' → clicked Continue'
          }
        } catch {}

        status(
          `${total} field${total === 1 ? '' : 's'} ✓` +
            (aiFilled ? ` (${aiFilled} from AI)` : '') +
            (filesAttached ? ` + ${filesAttached} file${filesAttached === 1 ? '' : 's'} ✓` : '') +
            advanced
        )
        }}
      />
    </div>
  )
}

const BUTTON_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  padding: '10px 18px',
  borderRadius: '24px',
  border: 'none',
  cursor: 'pointer',
  background: 'linear-gradient(135deg, #7c3aed, #4f46e5)',
  color: '#fff',
  fontSize: '15px',
  fontWeight: 600,
  fontFamily: 'sans-serif',
  boxShadow: '0 4px 14px rgba(0,0,0,0.35)',
}

const AiButton: React.FC<{
  onClick: (setStatus: (s: string) => void) => Promise<void>
}> = ({ onClick }) => {
  const [busy, setBusy] = React.useState(false)
  const [status, setStatus] = React.useState<string>('')
  const handle = async () => {
    if (busy || applyAllInFlight) {
      // synchronous guard: a second click during the LLM wait must never
      // fire a second concurrent aiAutofill (double API charge + racing
      // fills).
      setStatus('Already running — wait for the current run to finish.')
      return
    }
    applyAllInFlight = true
    setBusy(true)
    setStatus('')
    try {
      await onClick(setStatus)
    } finally {
      applyAllInFlight = false
      setBusy(false)
    }
  }
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: '4px',
      }}
    >
      {status && (
        <div
          style={{
            background: '#1b1b1f',
            color: '#fff',
            padding: '4px 10px',
            borderRadius: '6px',
            fontSize: '12px',
            maxWidth: '260px',
            fontFamily: 'sans-serif',
          }}
        >
          {status}
        </div>
      )}
      <button
        onClick={handle}
        disabled={busy}
        title="Apply All — autofill every field from your saved answers + AI"
        style={{ ...BUTTON_STYLE, cursor: busy ? 'wait' : 'pointer' }}
      >
        <span style={{ fontSize: '16px' }}>✨</span> Apply All
      </button>
    </div>
  )
}

/**
 * Prevent the injected script from running until the tab is revealed.
 * For example, when you open multiple tabs at once.
 */
if (!document.hidden) {
  run()
} else {
  const f = () => {
    run()
    document.removeEventListener('visibilitychange', f)
  }
  document.addEventListener('visibilitychange', f)
}