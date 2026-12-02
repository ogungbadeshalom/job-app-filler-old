import { createRoot } from 'react-dom/client'
import React from 'react'

import { RegisterInputs as workday } from './app/services/formFields/workday'
import { RegisterInputs as greenhouse } from './app/services/formFields/greenhouse'
import { RegisterInputs as greenhouseReact } from './app/services/formFields/greenhouseReact'
import { RegisterInputs as ashby } from './app/services/formFields/ashby'
import { FIELD_REGISTRY } from './app/services/formFields/baseFormInput'
import { AiField } from '@src/shared/utils/ai'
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
  }))
    .filter(
      (f) =>
        f.fieldType !== 'FileInput' &&
        FIELD_REGISTRY[f.index].element.isConnected
    )
}

/** Global floating "Apply All" button. Persistent: re-mounted by the observer. */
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
        if (fields.length === 0) {
          status('No form fields detected on this page.')
          return
        }

        // 1) Fill every field that already has a saved answer (no API needed).
        let filled = 0
        const filledIndexes = new Set<number>()
        for (const [i, field] of FIELD_REGISTRY.entries()) {
          if (!field.element.isConnected) continue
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
            const saved = (res.data || []) as { index: number }[]
            const byIndex = new Map(saved.map((s) => [s.index, s]))
            for (const f of aiFields) {
              if (byIndex.has(f.index)) {
                const field = FIELD_REGISTRY[f.index]
                await field.fill().catch(() => {})
                field.triggerReactUpdate()
                filled++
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
        status(`Applied ${filled} fields ✓`)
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