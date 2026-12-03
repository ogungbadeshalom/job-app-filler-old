/**
 * Resolve a (possibly fuzzy) answer to the single best real dropdown option.
 *
 * Job forms let the LLM/inventory produce an answer that may not exactly equal
 * any option label ("United States Of America" vs "USA", "Software Engineer"
 * vs "Software Engineer (Full-time)"). We must STILL pick a real option or the
 * dropdown gets no change. Match order:
 *   1. exact (trimmed, case-insensitive)
 *   2. candidate equals answer, ignoring punctuation/lowercase
 *   3. best scored fuzzy candidate (shared tokens / prefix / length ratio)
 *
 * Returns the matched option label, or null if nothing is a close enough fit.
 */
export function bestOptionMatch(
  answer: unknown,
  options: string[],
  threshold = 0.5
): string | null {
  const wanted = normalize(String(answer ?? ''))
  if (!wanted) return null

  // 1) exact / normalized-exact
  const exact = options.find((o) => normalize(o) === wanted)
  if (exact) return exact

  // 2) acronym: "USA" -> "United States of America", "US" -> "United States".
  // An answer with no spaces that equals the initials of a candidate's words is
  // a strong, unambiguous match.
  const acronymOption = options.find((o) => isAcronym(wanted, o))
  if (acronymOption) return acronymOption

  // 3) best scored fuzzy candidate
  let best: string | null = null
  let bestScore = -1
  for (const opt of options) {
    const want = normalize(opt)
    if (!want) continue
    const score = similarity(wanted, want)
    if (score > bestScore) {
      bestScore = score
      best = opt
    }
  }
  return bestScore >= threshold ? best : null
}

/** true if `short` (e.g. "USA") is the initials of the words of `full`. */
function isAcronym(short: string, full: string): boolean {
  if (short.length < 2 || short.includes(' ')) return false
  const initials = normalize(full)
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
  return initials === short
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 0..1 similarity: praise exact-equality of the whole phrase, shared word
 * overlap, and whether one is a prefix of the other. Good enough to pick the
 * real option among a handful of candidates without heavy NLP.
 */
function similarity(a: string, b: string): number {
  if (a === b) return 1
  const wordsA = a.split(' ').filter(Boolean)
  const wordsB = b.split(' ').filter(Boolean)
  const setB = new Set(wordsB)
  let shared = 0
  for (const w of wordsA) {
    if (setB.has(w)) {
      shared++
      setB.delete(w) // count each shared token once
    }
  }
  const union = new Set([...wordsA, ...wordsB]).size || 1
  const jaccard = shared / union
  let prefixBonus = 0
  const min = Math.min(a.length, b.length)
  if (min > 0 && a.slice(0, min) === b.slice(0, min)) prefixBonus = 0.15
  const overlap = (2 * shared) / (wordsA.length + wordsB.length || 1)
  // jaccard rewards token match, overlap rewards overall closeness; max so a
  // match is achieved even when candidate has extra words.
  return Math.max(jaccard, overlap, prefixBonus)
}