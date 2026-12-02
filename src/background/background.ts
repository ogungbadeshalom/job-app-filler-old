import { AiField, AiSettings, buildAiPrompt, parseAiResponse } from '@src/shared/utils/ai'

/**
 * Handles AI autofill requests from the content script.
 * Content scripts cannot fetch cross-origin, so the LLM call happens here.
 */

chrome.runtime.onMessage.addListener(
  (message: any, _sender, sendResponse: (response: any) => void) => {
    if (message?.type !== 'AI_AUTOFILL') {
      return undefined
    }
    const { settings, fields } = message as {
      settings: AiSettings
      fields: AiField[]
    }

    const { system, user } = buildAiPrompt(settings.resumeText, fields)

    fetch(settings.apiBase, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify({
        model: settings.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0,
        max_tokens: 8000,
      }),
    })
      .then(async (res) => {
        const data = await res.json()
        if (!res.ok) {
          throw new Error(data?.error?.message || `API error ${res.status}`)
        }
        const content: string = data?.choices?.[0]?.message?.content ?? ''
        sendResponse({ ok: true, answers: parseAiResponse(content) })
      })
      .catch((err: Error) => {
        sendResponse({ ok: false, error: err.message })
      })
    return true // keep the message channel open for the async response
  }
)