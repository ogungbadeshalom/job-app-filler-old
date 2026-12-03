import { FieldPath } from './types'
import { LocalStorageFile } from './file'

export type AiField = {
  index: number
  label: string
  fieldType: string
  path: FieldPath
  /** Allowed/selectable values for dropdown/select fields. When present, the
   *  model MUST answer with one of these exact strings so the answer can match
   *  a real option on the form (previously the model invented answers that no
   *  actual dropdown option matched -> NO CHANGE). */
  options?: string[]
}

export type AiAnswer = {
  index: number
  answer: string | null
}

export type AiSettings = {
  apiBase: string
  apiKey: string
  model: string
  resumeText: string
  /** Optional resume file (base64), attached to file-upload fields by Apply All. */
  resumeFile?: LocalStorageFile | null
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  apiBase: 'https://freeinference.org/v1/chat/completions',
  apiKey: '',
  model: 'deepseek-v4-flash',
  resumeText: '',
  resumeFile: null,
}

export function buildAiPrompt(resumeText: string, fields: AiField[]): {
  system: string
  user: string
} {
  const fieldList = fields
    .map((f) => {
      const base = `{"index": ${f.index}, "label": ${JSON.stringify(f.label)}, "fieldType": "${f.fieldType}"}`
      // When the field has selectable options, tell the model what it may pick
      // from (so its answer can match a real option instead of being a free-form
      // guess that no dropdown option equals).
      if (Array.isArray(f.options) && f.options.length > 0) {
        return `${base.slice(0, -1)}, "options": ${JSON.stringify(f.options)}}`
      }
      return base
    })
    .join(',\n')
  return {
    system:
      'You fill job application forms from a resume. You MUST answer EVERY field — never leave a field unanswered. ' +
      'Rules: ' +
      '(1) Use exact values from the resume when they exist (name, email, URLs, employer names, schools, dates). ' +
      '(2) For open questions (e.g. "Why do you want to work here?", "What challenges do you expect?"), write a concise, professional, compelling 1-3 sentence answer derived from the resume\'s skills, experience, and projects. ' +
      '(3) For a "cover letter" field, write a SHORT original cover letter of 2-4 sentences — greet, state interest in the role, one line on relevant experience, sign off. NEVER paste the resume text verbatim into the cover letter or any other field; always paraphrase and keep it brief. ' +
      '(4) For yes/no and eligibility questions, infer the best answer from the resume; if the resume does not clearly contradict it, answer "Yes" when the applicant\'s experience plausibly relates, otherwise "No". ' +
      '(5) For missing personal facts (country, city, phone), infer from the resume (e.g. education location); if truly unknowable, give the most reasonable answer. ' +
      '(6) Never invent specific employers, schools, titles, dates, phone numbers, or URLs that are not present in the resume. ' +
      '(7) If a field lists "options", your answer MUST be one of those exact option strings (pick the closest real option; prefer the resume value when it is present among the options). ' +
      '(8) Answer EACH field independently from ITS OWN label and ITS OWN options. Two fields with similar-looking labels (e.g. "Country" and "State/Province", or two different dropdown questions) are DIFFERENT questions — never reuse the answer you gave to one field just because another field looks similar. If a field has options, choose a real option that correctly answers THAT field\'s question. If a field has no options, still answer it from its own label, not from a neighboring field. ' +
      'Answer every question; only use null if the field is truly not applicable. Keep every answer concise (never more than 4 sentences) so the whole response stays small.',
    user: `RESUME TEXT:\n"""\n${resumeText}\n"""\n\nFORM FIELDS:\n[${fieldList}]\n\nReturn JSON: {"answers": [{"index": 0, "answer": "value"}, ...]} — one entry for EVERY field index.`,
  }
}

export function parseAiResponse(text: string): AiAnswer[] {
  const cleaned = text
    .replace(/```json/g, '')
    .replace(/```/g, '')
    .trim()
  try {
    const parsed = JSON.parse(cleaned)
    const answers = parsed.answers ?? parsed
    if (!Array.isArray(answers)) return []
    return answers
      .filter((a: any) => a && typeof a.index === 'number')
      .map((a: any) => ({ index: a.index, answer: a.answer ?? null }))
  } catch {
    // last resort: try to find the first {...} block
    const m = cleaned.match(/\{[\s\S]*\}/)
    if (!m) return []
    try {
      return parseAiResponse(m[0])
    } catch {
      return []
    }
  }
}