import { Server } from '@src/shared/utils/crossContextCommunication/server'
import { FieldPath, Answer } from '@src/shared/utils/types'
import { EVENT_LISTENER_ID, loadApp } from './app/App'
import { answers1010, migrate1010 } from './utils/storage/Answers1010'
import { convert106To1010, convert1010To106 } from './utils/storage/DataStore'
import { SavedAnswer } from './utils/storage/DataStoreTypes'
import { migrateEducation } from './utils/storage/migrateEducationSectionNames'
import { AiField, AiSettings, DEFAULT_AI_SETTINGS } from '@src/shared/utils/ai'

// Regiser server and methods accessible to injected script.
const server = new Server(process.env.CONTENT_SCRIPT_URL)
server.register('addAnswer', async (newAnswer: Answer) => {
  const answer1010 = answers1010.add(convert106To1010(newAnswer))
  return convert1010To106(answer1010)
})

server.register('updateAnswer', async (newAnswer: Answer) => {
  const answer1010 = answers1010.update(
    convert106To1010(newAnswer) as SavedAnswer
  )
  return convert1010To106(answer1010)
})

server.register('getAnswer', async (fieldPath: FieldPath) => {
  return answers1010.search(fieldPath).map((record) => convert1010To106(record))
})

server.register('deleteAnswer', async (id: number) => {
  return answers1010.delete(id)
})

server.register('getAiSettings', async () => {
  const stored = await chrome.storage.local.get('aiSettings')
  return { ...DEFAULT_AI_SETTINGS, ...(stored.aiSettings || {}) } as AiSettings
})

server.register('saveAiSettings', async (settings: AiSettings) => {
  await chrome.storage.local.set({ aiSettings: settings })
  return true
})

/**
 * AI autofill: collect fields, ask the LLM (via background SW), store answers.
 * Returns saved answers keyed by the incoming field index.
 */
server.register('aiAutofill', async (fields: AiField[]) => {
  const stored = await chrome.storage.local.get('aiSettings')
  const settings = { ...DEFAULT_AI_SETTINGS, ...(stored.aiSettings || {}) }
  if (!settings.resumeText.trim()) {
    throw new Error('No resume text saved. Open the extension popup and paste your resume first.')
  }
  if (!settings.apiKey.trim()) {
    throw new Error('No API key saved. Open the extension popup and add your LLM API key.')
  }
  const response: any = await chrome.runtime.sendMessage({
    type: 'AI_AUTOFILL',
    settings,
    fields,
  })
  if (!response || !response.ok) {
    throw new Error(response?.error || 'AI request failed')
  }
  const saved: { index: number; answer: Answer }[] = []
  for (const a of response.answers as { index: number; answer: string | null }[]) {
    const field = fields.find((f) => f.index === a.index)
    if (!field || a.answer === null || a.answer === undefined) continue
    const answer: Answer = {
      path: field.path,
      answer: a.answer,
    }
    // Replace any STALE previously-saved answer for this exact field path.
    // search() returns oldest-first and fill() uses answers[0], so appending
    // alone would never overwrite the old (e.g. resume-text pasted into the
    // cover letter by an earlier run) — delete the old record first.
    // CRITICAL: search() is FUZZY (elasticlunr) — filter to fieldName-equality
    // before deleting, or deleting one field's stale record wipes a
    // similarly-named field's fresh record saved earlier in this same batch.
    if (answer.path) {
      const existing = answers1010.search(answer.path).filter(
        (old) => old.fieldName === answer.path?.fieldName
      )
      for (const old of existing) {
        answers1010.delete(old.id)
      }
    }
    const storedAnswer = answers1010.add(convert106To1010(answer))
    saved.push({ index: a.index, answer: convert1010To106(storedAnswer) })
  }
  return saved
})

// inject script
function injectScript(filePath: string) {
  const script = document.createElement('script')
  script.src = chrome.runtime.getURL(filePath)
  script.setAttribute('async', 'true')
  script.type = 'module'
  script.onload = function () {
    script.remove()
  }
  ;(document.head || document.documentElement).appendChild(script)
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'SHOW_WHATS_NEW') {
    document.dispatchEvent(new CustomEvent(EVENT_LISTENER_ID))
  }
})

const run = async () => {
  await answers1010.load()
  await migrate1010()
  await migrateEducation()
  injectScript('inject.js')
  loadApp()
}

run()
