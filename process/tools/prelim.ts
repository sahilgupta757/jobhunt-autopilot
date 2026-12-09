// prelim - the card-only ordering rank. ORDERS the queue; never drops a role.
// It scores only the dimensions a job card can show (no stack, no level). The number is a rank. It is never
// compared to a threshold and never quoted to the candidate as a match. The floor belongs to `match`, which
// comes from a full JD read. An earlier version applied the `match` threshold to `prelim` and deleted 83 of
// 116 harvested roles unread.
//
// Reach has four tiers. Home and anywhere both score REACH_POINTS.home. Near scores less.
// A location that is blank, or stated but not recognisable, scores unstated_points from
// inputs.toml until the JD is read.
//
// Usage through engine.ts: `prelim '<json row>'`, a row with `role` (or `title`), `company` and `location`.
import * as C from '../constants.ts'
import { PY_WS, PYFLOAT, pyJson, type PyFloat } from '../lib/py.ts'
import { jsonLoads } from '../lib/pyjson.ts'
import type { Out } from './io.ts'

// Python's \w and \b are Unicode-aware. JS's are ASCII, so spell them out.
const W = '[\\p{L}\\p{N}_]'
const B = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`
// Python's \s is its isspace set and its . excludes only \n, so rewrite both. \b and \w come out as above.
function pySrc(src: string): string {
  let out = '', inClass = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') {
      const n = src[++i]
      out += n === 's' ? (inClass ? PY_WS : `[${PY_WS}]`) : c + n
    } else if (c === '[') { inClass = true; out += c }
    else if (c === ']') { inClass = false; out += c }
    else out += c === '.' && !inClass ? '[^\\n]' : c
  }
  return out
}
const rx = (src: string, flags = 'iu'): RegExp =>
  new RegExp(pySrc(src).replaceAll('<b>', B).replaceAll('<w>', W), flags)

// re.escape for the characters that matter under the u flag.
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&')

// One regex for a token list, matching whole words so that 'india' does not read 'Indiana'.
// A lone `*` between two words of a token stands for at most one word: "customer * engineer" reads "customer success engineer" too.
const tokenSrc = (t: string): string => escapeRe(t).replaceAll(' \\* ', '(?:[ \\-][a-z0-9]+)?[ \\-]')
function matcher(tokens: readonly string[]): RegExp {
  if (!tokens.length) return /(?!x)x/u
  return new RegExp('(?<![a-z0-9])(?:' + tokens.map(tokenSrc).join('|') + ')(?![a-z0-9])', 'u')
}

function tiers(): [RegExp, RegExp, RegExp] {
  const c = C.cfg()
  return [matcher(c.home_tokens), matcher(c.anywhere_tokens), matcher(c.near_tokens)]
}

// The word lists come from [prelim] in inputs.toml and the titles from [targets]. The engine names no field. Each list is
// matched as whole words in the lower-cased title, or company name for the aggregators. A phrase is literal text, never a pattern.
const SENIOR_DEFAULT = ['senior', 'sr', 'sr.', 'staff', 'principal', 'lead', 'head', 'distinguished', 'chief']
const MANAGER_DEFAULT = ['manager', 'director']
const lower = (xs: readonly string[]): string[] => xs.map((x) => x.trim().toLowerCase()).filter(Boolean)

interface Words { strong: RegExp; medium: RegExp; weak: RegExp; dStrong: RegExp; dWeak: RegExp; senior: RegExp; manager: RegExp; aggregator: RegExp; penalty: RegExp; fallback: RegExp | null }
let wordsMemo: Words | undefined
function words(): Words {
  if (wordsMemo) return wordsMemo
  const c = C.cfg(), p = c.prelim
  const empty = !(p.core_strong.length || p.core_medium.length || p.core_weak.length || p.domain_strong.length || p.domain_weak.length)
  const titles = lower([...c.targets_primary, ...c.targets_secondary, ...c.equivalent_titles])
  return wordsMemo = {
    strong: matcher(lower(p.core_strong)), medium: matcher(lower(p.core_medium)), weak: matcher(lower(p.core_weak)),
    dStrong: matcher(lower(p.domain_strong)), dWeak: matcher(lower(p.domain_weak)),
    senior: matcher(p.senior_words.length ? lower(p.senior_words) : SENIOR_DEFAULT),
    manager: matcher(p.manager_words.length ? lower(p.manager_words) : MANAGER_DEFAULT),
    aggregator: matcher(lower(p.aggregators)), penalty: matcher(lower(p.penalty_words)),
    fallback: empty && titles.length ? matcher(titles) : null,
  }
}

// 'home', 'anywhere', 'near' or 'unstated' for a card's location text.
export function reachTier(location: string | null | undefined): string {
  const loc = (location || '').toLowerCase()
  const [home, anywhere, near] = tiers()
  if (home.test(loc)) return 'home'
  if (anywhere.test(loc)) return 'anywhere'
  if (near.test(loc)) return 'near'
  return 'unstated'
}

// Python truthiness for the values a JSON row can hold.
function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === 'object') {
    if (PYFLOAT in v) return (v as PyFloat)[PYFLOAT] !== 0
    return Object.keys(v).length > 0
  }
  return true
}

// Return [score, breakdown]. Card-visible dimensions only, out of 100. Never a verdict.
export function prelim(title: unknown, company: unknown = '', location: unknown = ''): [number, Record<string, unknown>] {
  const t = (truthy(title) ? title : '') as string
  const c = (truthy(company) ? company : '') as string
  if (typeof t !== 'string' || typeof c !== 'string') throw new TypeError('expected string or bytes-like object')
  const w = C.PRELIM_WEIGHTS
  const pen = C.PRELIM_PENALTIES

  const wd = words()
  const lt = t.toLowerCase()
  let fd: number
  if (wd.strong.test(lt) || wd.fallback?.test(lt)) fd = w['fd']
  else if (wd.medium.test(lt)) fd = 16
  else if (wd.weak.test(lt)) fd = 6
  else fd = 0

  let ai: number
  if (wd.dStrong.test(lt)) ai = w['ai']
  else if (wd.dWeak.test(lt)) ai = 18
  else ai = 0

  const tier = reachTier((truthy(location) ? location : '') as string)
  const reach = Object.hasOwn(C.REACH_POINTS, tier) ? C.REACH_POINTS[tier] : C.cfg().unstated_points

  let lvl: number
  if (wd.senior.test(lt)) lvl = w['level']
  else if (wd.manager.test(lt)) lvl = 8
  else lvl = 5

  let penalty = 0
  const why: string[] = []
  if (wd.aggregator.test(c.toLowerCase())) { penalty += pen['aggregator']; why.push('aggregator/reposter') }
  if (wd.penalty.test(lt)) { penalty += pen['presales']; why.push('penalty word in the title') }

  const score = Math.max(0, Math.min(100, fd + ai + reach + lvl + penalty))
  return [score, {
    [`fd_${w['fd']}`]: fd, [`ai_${w['ai']}`]: ai, [`reach_${w['reach']}`]: reach,
    [`level_${w['level']}`]: lvl, reach_tier: tier,
    penalty, penalty_why: why.join('; '),
  }]
}

export function main(argv: string[], out: Out = (s) => { process.stdout.write(s) }): number {
  if (argv.length !== 1) {
    process.stderr.write("usage: engine.ts prelim '<json row with role, company, location>'\n")
    return 2
  }
  let row: Record<string, unknown>
  try {
    const parsed = jsonLoads(argv[0])
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) || PYFLOAT in parsed) throw new Error('not an object')
    row = parsed as Record<string, unknown>
  } catch (exc) {
    process.stderr.write(`prelim: the argument is not a JSON object: ${(exc as Error).message}\n`)
    return 2
  }
  const title = truthy(row['role']) ? row['role'] : truthy(row['title']) ? row['title'] : ''
  const [s, b] = prelim(title, Object.hasOwn(row, 'company') ? row['company'] : '',
                        Object.hasOwn(row, 'location') ? row['location'] : '')
  out(pyJson({ prelim: s, ...b }, { indent: 1 }) + '\n')
  return 0
}
