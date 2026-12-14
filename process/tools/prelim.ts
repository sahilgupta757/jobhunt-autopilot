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
import { Exit, type Out } from './io.ts'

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
function matcher(tokens: readonly string[]): RegExp {
  if (!tokens.length) return /(?!x)x/u
  return new RegExp('(?<![a-z0-9])(?:' + tokens.map(escapeRe).join('|') + ')(?![a-z0-9])', 'u')
}

function tiers(): [RegExp, RegExp, RegExp] {
  const c = C.cfg()
  return [matcher(c.home_tokens), matcher(c.anywhere_tokens), matcher(c.near_tokens)]
}

// Parts 1 and 2 belong to the target role, so their title tiers come from [match] in inputs.toml: each a regex in
// this file's dialect (<b> a word boundary, <w> a word character) and its points, the first match winning. A tier's
// points are capped at the part's PRELIM_WEIGHTS value. stated 2026-12-14
type Tiers = readonly (readonly [RegExp, number])[]
let tierMemo: [Tiers, Tiers] | undefined
function titleTiers(): [Tiers, Tiers] {
  if (tierMemo) return tierMemo
  const m = C.cfg().match
  const w = C.PRELIM_WEIGHTS
  const build = (key: string, list: readonly C.TitleTier[], cap: number): Tiers => list.map((t) => {
    try { return [rx(t.re), Math.min(t.points, cap)] as const } catch (e) {
      process.stderr.write(`inputs.toml: match.${key} has a bad regex ${JSON.stringify(t.re)}: ${(e as Error).message}\n`)
      throw new Exit(2)
    }
  })
  tierMemo = [build('part1_title_tiers', m.part1_title_tiers, w['fd']), build('part2_title_tiers', m.part2_title_tiers, w['ai'])]
  return tierMemo
}
const tierPoints = (tiers: Tiers, t: string): number => tiers.find(([re]) => re.test(t))?.[1] ?? 0

const SENIOR = rx('<b>(senior|sr\\.?|staff|principal|lead|head|distinguished|chief)<b>')
const MANAGER = rx('<b>(manager|director)<b>')

const AGGREGATOR = rx('jobgether|ladders|dice<b>|monster')
const PRESALES = rx('pre[\\s\\-]?sales')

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

  const [part1, part2] = titleTiers()
  const fd = tierPoints(part1, t)
  const ai = tierPoints(part2, t)

  const tier = reachTier((truthy(location) ? location : '') as string)
  const reach = Object.hasOwn(C.REACH_POINTS, tier) ? C.REACH_POINTS[tier] : C.cfg().unstated_points

  let lvl: number
  if (SENIOR.test(t)) lvl = w['level']
  else if (MANAGER.test(t)) lvl = 8
  else lvl = 5

  let penalty = 0
  const why: string[] = []
  if (AGGREGATOR.test(c)) { penalty += pen['aggregator']; why.push('aggregator/reposter') }
  if (PRESALES.test(t)) { penalty += pen['presales']; why.push('pre-sales framing') }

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
