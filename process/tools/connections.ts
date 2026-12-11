// Selection over the LinkedIn Connections.csv export, for the connections lane of /outreach.
// It imports nothing from outreach.ts at run time: the caller passes the inputs and a rank callback.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as C from '../constants.ts'
import { readDicts, type CsvRow } from '../lib/csv.ts'
import { laneOf } from '../lib/lane.ts'
import { decodeStrict, pyStrip } from '../lib/py.ts'
import { sessionStamp } from '../lib/sessionName.ts'
import { normaliseCompany } from './dedupe.ts'
import type { LaneInputs, ProspectInputs } from './outreach.ts'

export type Conn = { first: string; last: string; vanity: string; company: string; position: string; connected: string }
export type Pick = {
  group: 'accepted' | 'referral' | 'recruiter'; vanity: string; name: string; company: string; position: string; connected: string
  about_role?: string; about_post?: string; role_title?: string; match?: number; location?: string
}

const WEEK_MS = 7 * 24 * 3600 * 1000

// LinkedIn's export lives at my-profile/linkedin/Connections.csv. JOBHUNT_CONNECTIONS_EXPORT overrides the path.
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
    const f = join(run, C.STAGE_DIR, 'connections-queue.json')
    if (!existsSync(f)) continue
    let data: unknown
    try { data = JSON.parse(readFileSync(f, 'utf8')) } catch { continue }
    if (!Array.isArray(data)) continue
    for (const x of data as Record<string, unknown>[]) {
      if (typeof x !== 'object' || x === null || typeof x['vanity'] !== 'string' || !x['vanity']) continue
      out.push({ ...(x as unknown as Pick), group: 'accepted' })
    }
  }
  return out
}

const dateKey = (s: string): number => { const t = Date.parse(s); return Number.isNaN(t) ? -Infinity : t }
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
const nameOf = (c: Conn): string => `${c.first} ${c.last}`.trim()

export function selectConnections(
  conns: Conn[], contacted: CsvRow[], prospects: CsvRow[], queue: Pick[],
  p: ProspectInputs, li: LaneInputs, weekUsedN: number,
  rank: (location: string, mode: string) => number = () => 0,
): { picks: Pick[]; reason: string } {
  const byVanity = new Map<string, CsvRow>()
  for (const r of contacted) { const v = vanityOf(r['vanity']); if (v) byVanity.set(v, r) }
  const blocked = (v: string): boolean => {
    const r = byVanity.get(v)
    return !!r && !(r['status'] === 'accepted' && laneOf(r) !== 'connections')
  }
  const seen = new Set<string>()
  const ordered: Pick[] = []
  const add = (x: Pick): void => {
    if (!x.vanity || seen.has(x.vanity) || blocked(x.vanity)) return
    seen.add(x.vanity); ordered.push(x)
  }

  // Group 1: accepted people not yet messaged by this lane, then queue entries.
  for (const r of contacted) {
    if (r['status'] !== 'accepted' || laneOf(r) === 'connections') continue
    const x: Pick = { group: 'accepted', vanity: vanityOf(r['vanity']), name: r['name'] ?? '', company: r['company'] ?? '', position: '', connected: r['last_date'] ?? '' }
    if (r['role_id']) x.about_role = r['role_id']
    if (r['post_url']) x.about_post = r['post_url']
    add(x)
  }
  for (const q of queue) add({ ...q, group: 'accepted' })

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
  const referrals = conns
    .map((c) => ({ c, b: best.get(normaliseCompany(c.company)) }))
    .filter((x): x is { c: Conn; b: { row: CsvRow; match: number; rank: number } } => !!x.b && !!normaliseCompany(x.c.company))
    .sort((a, b) => b.b.match - a.b.match || a.b.rank - b.b.rank || dateKey(b.c.connected) - dateKey(a.c.connected))
  for (const { c, b } of referrals) {
    add({ group: 'referral', vanity: c.vanity, name: nameOf(c), company: c.company, position: c.position, connected: c.connected,
          about_role: b.row['id'], role_title: b.row['role'], match: b.match, location: b.row['location'] })
  }

  // Group 3: recruiters, newest connection first.
  const terms = p.recruiter_terms.map((t) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(t)}(?![\\p{L}\\p{N}])`, 'iu'))
  const recruiters = conns.filter((c) => terms.some((re) => re.test(c.position))).sort((a, b) => dateKey(b.connected) - dateKey(a.connected))
  for (const c of recruiters) add({ group: 'recruiter', vanity: c.vanity, name: nameOf(c), company: c.company, position: c.position, connected: c.connected })

  // Caps.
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
