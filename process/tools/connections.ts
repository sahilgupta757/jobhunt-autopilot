// Selection over the connections list (Connections.csv, read from LinkedIn's Connections page), for the connections lane of /outreach.
// It imports nothing from outreach.ts at run time: the caller passes the inputs and a rank callback.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as C from '../constants.ts'
import { readDicts, type CsvRow } from '../lib/csv.ts'
import { foundBy, laneOf } from '../lib/lane.ts'
import { decodeStrict, pyStrip } from '../lib/py.ts'
import { sessionStamp } from '../lib/sessionName.ts'
import { isBlockedCompany, normaliseCompany } from './dedupe.ts'
import type { LaneInputs, ProspectInputs } from './outreach.ts'

export type Conn = { first: string; last: string; vanity: string; company: string; position: string; connected: string; headline: string }
export type Pick = {
  group: 'accepted' | 'referral' | 'senior' | 'recruiter'; vanity: string; name: string; company: string; position: string; connected: string
  about_role?: string; about_post?: string; role_title?: string; match?: number; location?: string
  headline?: string; found_by?: string   // how an accepted person was first found, for the draft and /retro
}

const WEEK_MS = 7 * 24 * 3600 * 1000

// The queue file in a run's .stage/, written only by `outreach queue`.
export const QUEUE_JSON = 'connections-queue.json'
export type QueueEntry = { vanity: string; name: string; company: string; about_role?: string; about_post?: string }
// The note a bare already-connected row carries. selectConnections lets such a row through.
export const ALREADY_NOTE = 'already a connection'
// record() writes the note as `<date> skipped: <note>`, after any older notes and a ` | `.
const ALREADY_RE = new RegExp(`(?:^|\\| )\\d{4}-\\d{2}-\\d{2} skipped: ${ALREADY_NOTE}$`, 'u')

// The connections list lives at my-profile/linkedin/Connections.csv, written by `li-msg.ts connections` from the Connections page
// (a LinkedIn export in the same columns still reads). JOBHUNT_CONNECTIONS_EXPORT overrides the path.
export function exportPath(): string {
  const o = (process.env['JOBHUNT_CONNECTIONS_EXPORT'] ?? '').trim()
  return o || join(C.profileDir(), 'linkedin', 'Connections.csv')
}

// The vanity of a profile URL, or the bare text lowercased. Same rule as outreach.ts normaliseVanity.
function vanityOf(v: string | undefined): string {
  let t = pyStrip(v ?? '').toLowerCase()
  const m = /\/in\/([^/?#\s]+)/u.exec(t)
  if (m) t = m[1]
  return t.replace(/^\/+|\/+$/gu, '')
}

export function readExport(path: string): Conn[] {
  let text = decodeStrict(readFileSync(path))
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const lines = text.split(/\r?\n/u)
  const at = lines.findIndex((l) => l.startsWith('First Name,Last Name,URL'))
  if (at < 0) return []
  const out: Conn[] = []
  for (const r of readDicts(lines.slice(at).join('\n')).rows) {
    const url = r['URL'] ?? ''
    if (!/\/in\/[^/?#\s]+/u.test(url)) continue
    const vanity = vanityOf(url)
    if (!vanity) continue
    out.push({
      first: pyStrip(r['First Name'] ?? ''), last: pyStrip(r['Last Name'] ?? ''), vanity,
      company: pyStrip(r['Company'] ?? ''), position: pyStrip(r['Position'] ?? ''), connected: pyStrip(r['Connected On'] ?? ''),
      headline: pyStrip(r['Headline'] ?? ''),
    })
  }
  return out
}

// Outreach run folders whose stamp is within 7 days.
function recentRuns(sessionsRoot: string): string[] {
  if (!existsSync(sessionsRoot)) return []
  const now = Date.now()
  const runs: string[] = []
  for (const name of readdirSync(sessionsRoot)) {
    const s = sessionStamp(name)
    if (!s || s.kind !== 'outreach') continue
    const t = Date.parse(`${s.date}T${s.time}:00`)
    if (Number.isNaN(t) || now - t > WEEK_MS) continue
    runs.push(join(sessionsRoot, name))
  }
  return runs
}

// Connections drafts written in the last 7 days: the conn-*.md files in recent outreach runs.
export function weekUsed(sessionsRoot: string): number {
  let n = 0
  for (const run of recentRuns(sessionsRoot)) {
    const dir = join(run, C.STAGE_DIR, C.OUTREACH_STAGE)
    if (!existsSync(dir)) continue
    n += readdirSync(dir).filter((f) => /^conn-.*\.md$/u.test(f)).length
  }
  return n
}

// The accepted people a past run queued, from recent runs' connections-queue.json.
export function readQueues(sessionsRoot: string): Pick[] {
  const out: Pick[] = []
  for (const run of recentRuns(sessionsRoot)) {
    const f = join(run, C.STAGE_DIR, QUEUE_JSON)
    if (!existsSync(f)) continue
    let data: unknown
    try { data = JSON.parse(readFileSync(f, 'utf8')) } catch { continue }
    if (!Array.isArray(data)) continue
    for (const x of data as Record<string, unknown>[]) {
      if (typeof x !== 'object' || x === null) continue
      const str = (k: string): string => (typeof x[k] === 'string' ? (x[k] as string).trim() : '')
      const vanity = vanityOf(str('vanity'))
      if (!vanity) continue
      const e: Pick = { group: 'accepted', vanity, name: str('name'), company: str('company'), position: '', connected: '',
                        found_by: str('about_role') ? 'roles' : str('about_post') ? 'posts' : 'people' }
      if (str('about_role')) e.about_role = str('about_role')
      if (str('about_post')) e.about_post = str('about_post')
      out.push(e)
    }
  }
  return out
}

// Accepts `DD Mon YYYY` (what li-msg.ts writes and the old export used) and anything Date.parse reads. Empty is the oldest.
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
export const dateKey = (s: string): number => {
  const m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/u.exec(pyStrip(s))
  const i = m ? MON.indexOf(m[2].toLowerCase()) : -1
  if (m && i >= 0) return Date.UTC(Number(m[3]), i, Number(m[1]))
  const t = Date.parse(s)
  return Number.isNaN(t) ? -Infinity : t
}
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
type Pick2 = { position: string; headline: string }
// A whole-word match of any term, for the headline words in recruiter_terms and senior_terms.
export const termTest = (terms: string[]): ((c: Pick2) => boolean) => {
  const res = terms.map((t) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(t)}(?![\\p{L}\\p{N}])`, 'iu'))
  return (c) => res.some((re) => re.test(`${c.position} ${c.headline}`))
}
// The person's own position and headline without the parts that name a past job or someone else's office, so "Ex-Director" and
// "Founder's Office" do not read as a director and a founder.
const nowText = (c: Conn): Conn => ({
  ...c, position: '', headline: `${c.position} | ${c.headline}`.split(/[|\u2022\u00b7,;/]|\s[-\u2013\u2014]\s/u).filter((s) => !PAST.test(s)).join(' | ')
    .replace(/\p{L}+['\u2019]s\s+office/giu, ' '),
})
const normName = (s: string): string => pyStrip(s).toLowerCase().replace(/\s+/gu, ' ')
const nameOf = (c: Conn): string => `${c.first} ${c.last}`.trim()

// A connection who works at a company on search.blocked_companies now. Only the current company matters, never a past one.
// `stated` 2026-12-28 With an empty Company column, only a headline part that says "at", "in" or "@" the company counts, and a
// part that says ex, former, previously or alumni does not. A headline that just lists names is left in, because it cannot say
// which one is current. `li-msg.ts current` settles those people on the profile before anything is drafted. `ours` 2026-12-28
const PAST = /(?<![\p{L}\p{N}])(?:ex|former|formerly|previously|alum(?:ni|nus|na)?)(?![\p{L}\p{N}])/iu
function atBlockedCompany(c: Conn): boolean {
  if (normaliseCompany(c.company)) return isBlockedCompany(c.company)
  const names = C.cfg().blocked_companies.map((b) => esc(pyStrip(b))).filter(Boolean)
  if (!names.length) return false
  const now = new RegExp(`(?:@\\s*|(?<![\\p{L}\\p{N}])(?:at|in)\\s+)(?:${names.join('|')})(?![\\p{L}\\p{N}])`, 'iu')
  return c.headline.split(/[|·]/u).some((part) => now.test(part) && !PAST.test(part))
}

export function selectConnections(
  allConns: Conn[], contacted: CsvRow[], prospects: CsvRow[], queue: Pick[],
  p: ProspectInputs, li: LaneInputs, weekUsedN: number,
  rank: (location: string, mode: string) => number = () => 0,
): { picks: Pick[]; reason: string } {
  const conns = allConns.filter((c) => !atBlockedCompany(c))
  const byConn = new Map(allConns.map((c) => [c.vanity, c]))
  const byVanity = new Map<string, CsvRow>()
  for (const r of contacted) { const v = vanityOf(r['vanity']); if (v) byVanity.set(v, r) }
  const nameCo = new Set<string>()
  for (const r of contacted) {
    const n = normName(r['name'] ?? ''), k = normaliseCompany(r['company'] ?? '')
    if (n && k && !vanityOf(r['vanity'])) nameCo.add(`${n}|${k}`)
  }
  const blocked = (v: string, name: string, company: string): boolean => {
    const r = byVanity.get(v)
    if (r) {
      if (r['status'] === 'accepted' && laneOf(r) !== 'connections') return false
      if (r['status'] === 'skipped' && ALREADY_RE.test(pyStrip(r['notes'] ?? ''))) return false
      return true
    }
    const n = normName(name), k = normaliseCompany(company)
    return !!n && !!k && nameCo.has(`${n}|${k}`)
  }
  const seen = new Set<string>()
  const ordered: Pick[] = []
  const add = (x: Pick): void => {
    if (isBlockedCompany(x.company)) return   // search.blocked_companies, in every group. `stated` 2026-12-28
    if (!x.vanity || seen.has(x.vanity) || blocked(x.vanity, x.name, x.company)) return
    seen.add(x.vanity); ordered.push(x)
  }

  // Group 1: accepted people not yet messaged by this lane, then queue entries.
  for (const r of contacted) {
    if (r['status'] !== 'accepted' || laneOf(r) === 'connections') continue
    const x: Pick = { group: 'accepted', vanity: vanityOf(r['vanity']), name: r['name'] ?? '', company: r['company'] ?? '', position: '', connected: r['last_date'] ?? '' }
    x.headline = byConn.get(x.vanity)?.headline ?? ''
    x.found_by = foundBy(r)
    if (r['role_id']) x.about_role = r['role_id']
    if (r['post_url']) x.about_post = r['post_url']
    add(x)
  }
  for (const q of queue) {
    const c = byConn.get(q.vanity)   // the date tells the drafter whether this is an old connection, who is not thanked for connecting
    add({ ...q, group: 'accepted', position: c?.position ?? '', connected: c?.connected ?? '', headline: c?.headline ?? '' })
  }

  // With prospect.contact_peers false the lane writes only to people who can hire, never to a peer, and applied roles play no part.
  // `stated` 2027-01-02 Accepted people stay in, because the other lanes already chose them as a hiring contact.
  const isRecruiter = termTest(p.recruiter_terms)
  const byNewest = (a: Conn, b: Conn): number => dateKey(b.connected) - dateKey(a.connected)
  const addConn = (group: 'senior' | 'recruiter', c: Conn): void =>
    add({ group, vanity: c.vanity, name: nameOf(c), company: c.company, position: c.position, connected: c.connected, headline: c.headline })

  if (!p.contact_peers) {
    // "CTO | hiring engineers" is a senior person. On its own, "hiring" still marks a recruiter.
    const inHr = termTest(p.recruiter_terms.filter((t) => t.toLowerCase() !== 'hiring'))
    const isSenior = termTest(p.senior_terms), inField = termTest(p.field_terms)
    const now = conns.map((c) => ({ c, t: nowText(c) })).sort((a, b) => byNewest(a.c, b.c))
    for (const { c, t } of now) if (isSenior(t) && !inHr(t) && (!p.field_terms.length || inField(t))) addConn('senior', c)
    for (const { c, t } of now) if (isRecruiter(t)) addConn('recruiter', c)
    return capped()
  }

  // Group 2: people at a company with an applied or held role at or above the bar.
  const best = new Map<string, { row: CsvRow; match: number; rank: number }>()
  for (const row of prospects) {
    const status = row['status'] ?? ''
    const m = row['match'] ?? ''
    if (!(C.SPENT.has(status) || C.HELD_STATUSES.has(status)) || m === '' || !(Number(m) >= li.roles_match_min)) continue
    const key = normaliseCompany(row['company'] ?? '')
    if (!key) continue
    const cur = { row, match: Number(m), rank: rank(row['location'] ?? '', row['work_mode'] ?? '') }
    const old = best.get(key)
    if (!old || cur.match > old.match || (cur.match === old.match && cur.rank < old.rank)) best.set(key, cur)
  }
  // A company comes from the Company column, or, when that is empty, from a whole company name found in the headline.
  const keys = [...best.keys()].sort((a, b) => b.length - a.length)
  const companyOf = (c: Conn): { key: string; name: string } => {
    const k = normaliseCompany(c.company)
    if (k) return { key: k, name: c.company }
    const h = ` ${normaliseCompany(c.headline)} `
    const hit = c.headline ? keys.find((key) => h.includes(` ${key} `)) : undefined
    return hit ? { key: hit, name: pyStrip(best.get(hit)!.row['company'] ?? '') } : { key: '', name: '' }
  }
  const referrals = conns
    .map((c) => { const co = companyOf(c); return { c, co, b: co.key ? best.get(co.key) : undefined } })
    .filter((x): x is { c: Conn; co: { key: string; name: string }; b: { row: CsvRow; match: number; rank: number } } => !!x.b)
    .sort((a, b) => b.b.match - a.b.match || a.b.rank - b.b.rank || dateKey(b.c.connected) - dateKey(a.c.connected))
  for (const { c, co, b } of referrals) {
    add({ group: 'referral', vanity: c.vanity, name: nameOf(c), company: co.name, position: c.position, connected: c.connected,
          about_role: b.row['id'], role_title: b.row['role'], match: b.match, location: b.row['location'] })
  }

  // Group 3: recruiters, newest connection first.
  for (const c of conns.filter(isRecruiter).sort(byNewest)) addConn('recruiter', c)
  return capped()

  // The caps, over `ordered` as it stands.
  function capped(): { picks: Pick[]; reason: string } {
    const remaining = p.connections_per_week - weekUsedN
    const cap = Math.min(p.connections_per_run, remaining)
    if (cap <= 0) return { picks: [], reason: `week cap reached: prospect.connections_per_week ${p.connections_per_week}, ${weekUsedN} used` }
    const drafted = new Map<string, number>()
    for (const r of contacted) {
      if (laneOf(r) === 'connections' && (r['status'] === 'drafted' || r['pending'] === 'drafted')) {
        const k = normaliseCompany(r['company'] ?? '')
        if (k) drafted.set(k, (drafted.get(k) ?? 0) + 1)
      }
    }
    const picks: Pick[] = []
    const companies = new Set<string>()
    for (const x of ordered) {
      if (picks.length >= cap) break
      const k = normaliseCompany(x.company)
      if (k) {
        if (companies.has(k) || (drafted.get(k) ?? 0) >= 2) continue
        companies.add(k)
      }
      picks.push(x)
    }
    return { picks, reason: '' }
  }
}
