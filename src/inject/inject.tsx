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

type InputSetup = (node: Node) => Promise<void>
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
  try {
    mountAiButton()
  } catch {}
  try {
    RegisterInputs(document)
  } catch {}
}

/** Collect all discovered fields into AiField descriptors (live fields only). */
function collectFields(): AiField[] {
  return FIELD_REGISTRY.map((field, index) => ({
    index,
    label: field.fieldName || field.fieldType,
    fieldType: field.fieldType as string,
    path: field.path,
  })).filter(
    (f) =>
      f.fieldType !== 'FileInput' &&
      FIELD_REGISTRY[f.index].element.isConnected
  )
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
      'button, [role="button"], input[type="submit"], input[type="button"]'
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
 * Global floating "Apply All" button. Persistent: re-mounted by the observer. */
function mountAiButton() {
  const containerId = 'jaf-ai-button'
  const existing = document.getElementById(containerId)
  if (existing) {
    existing.style.display = 'flex'
    return
  }
  const rootElement = document.createElement('div')
  rootElement.id = containerId
  rootElement.style.cssText =
    'position:fixed;bottom:16px;right:16px;z-index:2147483647;display:flex;'
  document.body.appendChild(rootElement)
  createRoot(rootElement).render(
    <AiButton
      onClick={async (status) => {
        const fields = collectFields()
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
            if (!res.ok) {
              status(
                `${filled} filled from saved answers. AI: ${
                  String(res.data?.message || 'failed')
                }`
              )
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
              const field = FIELD_REGISTRY.find(
                (ff) =>
                  ff.element.isConnected &&
                  ff.fieldType === p.fieldType &&
                  ff.fieldName === p.fieldName &&
                  (ff.section || '') === (p.section || '')
              )
              if (!field) continue
              await field.fill().catch(() => {})
              field.triggerReactUpdate()
              aiFilled++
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
    if (busy) return
    setBusy(true)
    setStatus('')
    try {
      await onClick(setStatus)
    } finally {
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