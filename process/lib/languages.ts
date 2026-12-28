// Language needs, judged by level. The candidate's levels are the [languages] table of inputs.toml. `stated` 2026-12-28
//   [languages.<Name>]  level = what they have, apply_up_to = the highest a role may ask for, say = the words a form gets
export const LEVELS = ['basic', 'conversational', 'business', 'fluent'] as const
export type Level = typeof LEVELS[number]
export type Language = { level: Level; apply_up_to: Level; say: string }
export type Languages = Readonly<Record<string, Language>>
export const SCALE = 'basic is JLPT N5 or N4 and CEFR A1 or A2, conversational is N3 and B1, business is N2, B2 and C1, fluent is N1, C2 and native'

const rank = (l: Level): number => LEVELS.indexOf(l)
export const isLevel = (v: unknown): v is Level => (LEVELS as readonly unknown[]).includes(v)

// The checked table, or null when the profile has none. `fail` names the first bad key and does not return.
export function parseLanguages(t: unknown, fail: (msg: string) => never): Languages | null {
  if (t === undefined) return null
  if (typeof t !== 'object' || t === null || Array.isArray(t)) return fail('[languages] must hold one table for each language')
  const out: Record<string, Language> = {}
  for (const [name, v] of Object.entries(t as Record<string, unknown>)) {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return fail(`[languages.${name}] must be a table with level and apply_up_to`)
    const { level, apply_up_to, say } = v as Record<string, unknown>
    if (!isLevel(level)) return fail(`key languages.${name}.level must be one of ${LEVELS.join(', ')}`)
    const up = apply_up_to ?? level
    if (!isLevel(up)) return fail(`key languages.${name}.apply_up_to must be one of ${LEVELS.join(', ')}`)
    if (rank(up) < rank(level)) return fail(`key languages.${name}.apply_up_to is below level`)
    if (say !== undefined && typeof say !== 'string') return fail(`key languages.${name}.say must be a string`)
    out[name] = { level, apply_up_to: up, say: say ?? '' }
  }
  return Object.freeze(out)
}

const find = (langs: Languages | null, name: string): Language | undefined => {
  const n = name.toLowerCase()
  return langs ? Object.entries(langs).find(([k]) => k.toLowerCase() === n)?.[1] : n === 'english' ? { level: 'fluent', apply_up_to: 'fluent', say: '' } : undefined
}
// May the candidate apply to a role that asks for this language at this level?
export function allows(langs: Languages | null, name: string, level: Level): boolean {
  const l = find(langs, name)
  return !!l && rank(level) <= rank(l.apply_up_to)
}

// The common words of each language a European advert may be written in. The text's language is the one whose words it holds most.
const WORDS: Record<string, RegExp> = {
  English: /\b(the|and|with|for|you|our|are|will)\b/giu, German: /\b(und|der|die|das|mit|für|wir|sie|ist|dein|deine|eine)\b/giu,
  Dutch: /\b(het|een|van|voor|met|wij|jij|je|bij|zijn|naar)\b/giu, French: /\b(les|des|vous|nous|une|dans|avec|pour|est|votre)\b/giu,
  Spanish: /\b(los|las|para|con|una|del|por|nuestro|tus|como)\b/giu,
}
const share = (s: string, re: RegExp): number => (s.match(re)?.length ?? 0) / Math.max(1, s.replace(/\s/gu, '').length)

// The language a job text is mainly written in, or '' when it cannot be told.
export function mainLanguage(text: string): string {
  // An advert given in two languages is open to a reader of either, so another script counts only when it outweighs the Latin letters.
  const latin = share(text, /\p{sc=Latin}/gu), kana = share(text, /[\p{sc=Hiragana}\p{sc=Katakana}]/gu), han = share(text, /\p{sc=Han}/gu), hangul = share(text, /\p{sc=Hangul}/gu)
  if (hangul > latin) return 'Korean'
  if (kana + han > latin) return kana > 0.05 ? 'Japanese' : 'Chinese'
  const [best] = Object.entries(WORDS).map(([k, re]) => [k, text.match(re)?.length ?? 0] as const).sort((a, b) => b[1] - a[1])
  return best[1] >= 5 ? best[0] : ''
}

// A card title that already shows a language need above the candidate's: written in that language's script, or naming a level.
// A title is short, so any kana or hanzi counts. JLPT levels belong to Japanese. "Bilingual" with no level reads as business.
const JLPT: Record<string, Level> = { n5: 'basic', n4: 'basic', n3: 'conversational', n2: 'business', n1: 'fluent' }
export function titleBlocked(title: string, langs: Languages | null): boolean {
  if (/no japanese (is )?(required|needed)|japanese not required/iu.test(title)) return false
  const n = /(?<![a-z0-9])(n[1-5])(?![a-z0-9])/iu.exec(title)?.[1]?.toLowerCase()
  if (n) return !allows(langs, 'Japanese', JLPT[n])
  if (/[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(title)) return !allows(langs, 'Japanese', 'business')
  if (/\p{sc=Han}/u.test(title)) return !allows(langs, 'Japanese', 'business') && !allows(langs, 'Chinese', 'business')
  if (/\p{sc=Hangul}/u.test(title)) return !allows(langs, 'Korean', 'business')
  const named = /\b(fluent|business|native|bilingual)[- ](?:level )?(japanese|german|dutch|french|chinese|mandarin|korean|arabic|spanish)\b/iu.exec(title)
  if (named) return !allows(langs, named[2].toLowerCase() === 'mandarin' ? 'Chinese' : named[2], /fluent|native/iu.test(named[1]) ? 'fluent' : 'business')
  return /\bbilingual\b/iu.test(title) && !Object.entries(langs ?? {}).some(([k, l]) => k.toLowerCase() !== 'english' && rank(l.apply_up_to) >= rank('business'))
}
