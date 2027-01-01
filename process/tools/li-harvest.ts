// The two LinkedIn harvest lanes without the sweep-source agent. The main route is a signed-in search in the Easy Apply script's
// Chrome profile at .playwright/linkedin, headless through Playwright: one sweep serves both lanes, each card is Easy Apply or external by its
// label, and each kept row's JD is read from its signed-in job page. The guest endpoints, by plain fetch, are the fallback when that profile
// is in use, cannot launch, is signed out or reads no results page. stated 2026-11-28
// A busy profile or a spent search hour is waited out first, for up to WAIT_MAX_MS a run, so the guest endpoints are the last resort. `ours` 2026-12-27
// Every signed-in results page runs `outreach search-tick --kind jobs` first and every job page `outreach view-tick --kind job`, and a refusal
// ends that part of the sweep cleanly. Both routes wait a random 30 to 60 s before each page and JD open. stated 2026-11-28
// `sweep --out <dir>` writes the sweep JSON and JD files into <dir> only, runs `dedupe check` only, and on the signed-in route logs its searches and views.
// `hunt-sweep --session <R>` is what step 2 of a hunt runs. It writes R/.stage/sweep/ and the JD files, as the sweep-source agent did.
// Exit codes: 0 done, 1 failed, 2 usage, 3 timeout, 4 a wall (429, 999, authwall, checkpoint), for `sweep` only. `hunt-sweep` exits 0 even on a wall,
// and the parent reads its lines, not the code. Result lines start `LH-SWEEP`, the route line `LH-ROUTE`, and a wall also prints `LH-OFF`.
// `--abroad` searches the [abroad] places in place of the home geo, signed in only, for `/hunt --abroad`. `ours` 2026-12-26
// With `abroad.week` one such call reads one step of one slot, closes Chrome and ends with an `LH-NEXT` line, so what it found is applied to before the
// next call. `ours` 2027-01-01
// A sweep stopped partway, by a throttle, a budget, a search pause or the time budget, keeps every row it found and is `partial` with the reason. stated 2026-11-28
// A checkpoint, a captcha or a security page on either route keeps the rows, runs `outreach stop` and prints `security` for every lane.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Page } from 'playwright-core'
import * as C from '../constants.ts'
import { placesOn, runStart, slotsOn, type Slot } from '../lib/abroad.ts'
import { titleBlocked } from '../lib/languages.ts'
import { engine } from './ea-apply.ts'
import { canon, readCsv } from './ingest.ts'
import { launch } from './li-msg.ts'
import { profileBusy } from './li-profile.ts'
import { searchRoom } from './outreach.ts'
import { prelim } from './prelim.ts'
import { ABROAD_STATE, liJdSaved, slotCount } from './session.ts'

const SEARCH = 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search'
const JOB = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/'
const SIGNED_SEARCH = 'https://www.linkedin.com/jobs/search/'
const LANES = ['linkedin-ea', 'linkedin-ex'] as const
type Lane = (typeof LANES)[number]
const PAGES_MAX = 10 // the runner's cap per keyword
const AL_PAGES_MAX = 20 // shortcut: the runner walks the Easy Apply pass to a zero-length 200 or 100 pages. 20 keeps the run short and the evidence is written as weak when it is hit. Raise it if the weak caveat hides real Easy Apply roles.
const SIGNED_PAGE = 25 // cards on a signed-in results page
const SIGNED_PAGES_MAX = 4 // shortcut: 4 pages of 25 is the guest route's 100 cards a keyword. Raise it if a fourth page still holds on-phrase titles.
const LITTLE = 10 // GUESS: the runner says "when the primaries return little". Under this many kept rows from the primaries adds the rotation.
const ADJACENT_MAX = 5 // shortcut: the agent judged how many adjacent titles to recover. Five per keyword matches the last hunt (1 to 5). Raise it if the matcher queue starves.
const STEP_ROWS = 15 // the JDs one call reads on a run with abroad.week, about 11 minutes of Chrome, and then the applications get their turn. `ours` 2027-01-01
const BUDGET_S = 1800 // at 30 to 60 s a request, 1800 s is about 40 requests. The whole run stops reading at this many seconds and writes what it has.
const GAP_MIN = 30_000 // a random 30 to 60 s before each page and JD open, on both routes. stated 2026-11-28
const GAP_SPAN = 30_000
const LANE_GAP_MIN = 120_000 // guest fallback only: a random 2 to 4 minutes between the two lanes. stated 2026-11-28
const LANE_GAP_SPAN = 120_000
const GRACE_MS = 150_000 // the hard timeout's room past the budget: one gap, one slow page load and the clean-up
// One run waits this long in all, for the shared Chrome profile and for the rolling search hour. An hour's pages come back within 60 minutes of
// being spent. Longer would run into the next scheduled hunt. `ours` 2026-12-27
const WAIT_MAX_MS = 50 * 60_000
const MID_WAIT_MS = 10 * 60_000 // the longest one wait in the middle of a search, because the sweep then holds the profile while it waits
const WAIT_POLL_MS = 15_000
const RETRY_429_MS = 65_000 // a 65 s wait let the search pages through after a 429 on 26 Nov 2026
const RETRIES_429 = 2 // per run, so the hard timeout below needs at most 2 x 65 s more
// shortcut: a backlog row found more than 3 days ago is not read again by a sweep, so a posting that never loads stops costing a view each run. Raise it if old Easy Apply rows still apply well.
const BACKLOG_DAYS = 3
// The least a run may read when the day is nearly spent: about one results page of the newest on-phrase cards. view-tick still holds the day cap. stated 2026-12-01
const SHARE_FLOOR = 5
const REMOTE_PAGES = 2 // results pages of the abroad run's remote search. `ours` 2027-01-01
const RUN_GRACE_MIN = 30 // a cron fires up to 30 minutes late or a few early, so a run time within 30 minutes of now is this run, not one still to come

class Stop extends Error {}
// kind: throttle is a 429 or 999, authwall a sign-in redirect or page, checkpoint a security challenge, searchpause LinkedIn's
// "search activity on your account has been paused" notice, budget a search-tick or view-tick refusal or the run's own view cap.
type OffKind = 'throttle' | 'authwall' | 'checkpoint' | 'searchpause' | 'budget'
class Off extends Error {
  kind: OffKind
  constructor(kind: OffKind, msg: string) { super(msg); this.kind = kind }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const first = (s: string) => s.split('\n')[0]
const ist = (at = Date.now()) => new Date(at + 5.5 * 3600_000).toISOString()
const nrm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '')

// ---- requests --------------------------------------------------------------------------------------------------

const ctx = { waiting: false, idleMs: 0, reqs: 0, views: 0, maxViews: 0, pagesOk: 0, deadline: 0, lastAt: 0, waits: 0, waitedMs: 0, maxReqs: 0, throttle: undefined as undefined | { status: number; retry_after: string; body: string } }
const over = () => Date.now() > ctx.deadline || (ctx.maxReqs > 0 && ctx.reqs >= ctx.maxReqs)
const pace = async () => { const w = GAP_MIN + Math.random() * GAP_SPAN - (Date.now() - ctx.lastAt); if (ctx.lastAt && w > 0) await sleep(w) }

// Where a wait is reported: stderr for `sweep`, stdout and the run's log for `hunt-sweep`.
let note = (s: string): void => console.error(s)
// Time spent waiting for a turn is not reading time, so it moves the time budget and the watchdog stands still.
async function idle(ms: number): Promise<void> {
  const at = Date.now()
  ctx.waiting = true
  await sleep(ms)
  ctx.waiting = false
  const d = Date.now() - at
  ctx.idleMs += d; ctx.waitedMs += d; ctx.deadline += d
}
// The last page of the hour may be gone by the time a sweep starts, so a sweep waits for `need` pages, or for as many as open inside its
// bound. '' means go. Anything else is why the signed-in search cannot run. search-tick still gates every page. `ours` 2026-12-27
async function waitTurn(need: number): Promise<string> {
  let said = ''
  for (;;) {
    const now = Date.now(), end = now + WAIT_MAX_MS - ctx.idleMs
    const room = searchRoom()
    let why = '', until = now + WAIT_POLL_MS
    if (need > 0 && !room.blocked) {
      let n = Math.min(need, room.cap)
      while (n > room.hour && room.freeAt(n) > end) n--
      if (n < 1) return `the hour's search pages are spent, and none opens within the ${Math.max(0, Math.round((end - now) / 60_000))} minutes left to wait`
      if (n > room.hour) { until = room.freeAt(n); why = `${room.hour} of ${room.cap} search pages are left this hour, and ${n} are open at ${ist(until).slice(11, 16)} IST` }
    }
    if (!why && profileBusy()) why = 'another script holds the .playwright/linkedin profile'
    if (!why) return ''
    if (now >= end) return why
    const kind = why.replace(/\d+/g, '')
    if (kind !== said) { note(`waiting, up to ${Math.ceil((end - now) / 60_000)} minutes: ${why}`); said = kind }
    await idle(Math.max(1000, Math.min(until - now, 60_000, end - now)))
  }
}
// Fires `stop` after `limit` ms of running time. Waits do not count, and a long gap between two ticks, such as a sleeping Mac, counts as 2 minutes at most.
function watchdog(limit: number, stop: () => void): () => void {
  let ran = 0, last = Date.now()
  const t = setInterval(() => {
    const now = Date.now()
    if (!ctx.waiting) ran += Math.min(now - last, 120_000)
    last = now
    if (ran > limit) stop()
  }, 5000)
  return () => clearInterval(t)
}

// The guest endpoint throttles the IP address, so a 429 is remembered between runs: the next sweep inside prospect.guest_backoff_hours makes no
// guest request, and the hunt applies the queue with no new sweep. It never sends the harvest to the signed-in Chrome. stated 2026-11-27
// The file holds one `<lane> <ISO time>` line for each lane, so one lane's 429 never stops the other. An old single-timestamp line has no lane and is ignored. stated 2026-11-28
const BACKOFF = join(C.LEDGER, 'linkedin-guest-429.txt')
const backoffLines = () => (existsSync(BACKOFF) ? readFileSync(BACKOFF, 'utf8').split('\n').filter((l) => /^linkedin-e[ax] /.test(l)) : [])
const stampBackoff = (lane: Lane) => writeFileSync(BACKOFF, [...backoffLines().filter((l) => !l.startsWith(lane + ' ')), `${lane} ${new Date().toISOString()}`].join('\n') + '\n')
function backoffUntil(lane: Lane): Date | null {
  const line = backoffLines().find((l) => l.startsWith(lane + ' '))
  if (!line) return null
  const at = Date.parse(line.slice(lane.length + 1).trim())
  if (Number.isNaN(at)) return null
  const until = at + C.cfg().guest_backoff_hours * 3_600_000
  return until > Date.now() ? new Date(until) : null
}

// One request at a time, a random wait before each. Returns the body, or null for a 404 or 410.
async function get(url: string): Promise<string | null> {
  await pace()
  let r: Response | undefined
  for (;;) {
    ctx.reqs++
    r = undefined
    for (let a = 0; a < 2 && !r; a++) {
      try {
        r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000) })
      } catch (e) {
        if (a === 1) throw new Stop('network: ' + (e as Error).message.split('\n')[0])
        await sleep(5000)
      }
    }
    ctx.lastAt = Date.now()
    if (r!.status === 429 || r!.status === 999) { // keep what LinkedIn said, for the sweep summary
      const body = await r!.clone().text().catch(() => '')
      ctx.throttle = { status: r!.status, retry_after: r!.headers.get('retry-after') ?? '', body: body.slice(0, 300) }
    }
    if (r!.status !== 429 || !url.startsWith(SEARCH) || ctx.waits >= RETRIES_429) break
    if (Number(r!.headers.get('retry-after')) > RETRY_429_MS / 1000) break // a longer Retry-After would outrun the parent's 600 s Bash call, so the lane ends throttled and is stamped
    const waitMs = RETRY_429_MS
    ctx.waits++; ctx.waitedMs += waitMs; ctx.deadline += waitMs
    console.error(`429 on a search page, waiting ${waitMs / 1000} s, retry ${ctx.waits} of ${RETRIES_429}`)
    await sleep(waitMs)
  }
  const s = r!.status
  if (s === 429 || s === 999) throw new Off('throttle', `status ${s}`)
  if (s >= 300 && s < 400) {
    const loc = r!.headers.get('location') ?? ''
    if (/checkpoint|challenge/i.test(loc)) throw new Off('checkpoint', 'redirect to a checkpoint')
    if (/authwall|login|signup|uas\//i.test(loc)) throw new Off('authwall', 'redirect to a sign-in page')
    throw new Stop(`unexpected redirect ${s}`)
  }
  if (s === 404 || s === 410) return null
  if (s !== 200) throw new Stop(`status ${s}`)
  const body = await r!.text()
  const title = /<title[^>]*>([^<]*)/i.exec(body)?.[1] ?? ''
  if (/security verification|let.s do a quick security check/i.test(title)) throw new Off('checkpoint', 'security verification page')
  if (/sign in|log in|join linkedin|sign up/i.test(title) || /authwall/i.test(body.slice(0, 3000))) throw new Off('authwall', 'sign-in page')
  return body
}

// ---- text helpers ----------------------------------------------------------------------------------------------

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode1 = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m))
const decode = (s: string) => { let p = s; for (let i = 0; i < 5; i++) { const n = decode1(p); if (n === p) break; p = n } return p } // titles can be double-encoded
const tidy = (s: string) => decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const toText = (h: string) => decode(h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|ul|ol|h\d)>/gi, '\n\n').replace(/<li[^>]*>/gi, '\n- ').replace(/<[^>]+>/g, ''))
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
const pad = (n: number) => String(n).padStart(2, '0')
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`

// ---- cards -----------------------------------------------------------------------------------------------------

// ea is the signed-in card's Easy Apply label, true or false. A guest card has none, so its lane comes from the Easy Apply pass.
type Card = { id: string; title: string; company: string; location: string; postedAt: string; postedNote: string; ea?: boolean }
const CARD = /data-entity-urn="urn:li:jobPosting:(\d+)"[\s\S]*?base-search-card__title">([\s\S]*?)<\/h3>[\s\S]*?base-search-card__subtitle">([\s\S]*?)<\/h4>[\s\S]*?job-search-card__location">([\s\S]*?)<\/span>/g
const UNITS: Record<string, number> = { minute: 60e3, hour: 3600e3, day: 86400e3, week: 7 * 86400e3, month: 30 * 86400e3 }

// R2: minutes and hours give the time minus the span. Days and weeks give the same and a note. No text falls back to the datetime day.
function posted(slice: string, at: number): { when: string; note: string } {
  const rel = /(\d+)\s+(minute|hour|day|week|month)s?\s+ago/i.exec(slice)
  if (rel) return { when: local(new Date(at - +rel[1] * UNITS[rel[2].toLowerCase()])), note: /day|week|month/i.test(rel[2]) ? `posted_at estimated from "${rel[0]}"` : '' }
  const day = /datetime="(\d{4}-\d{2}-\d{2})"/.exec(slice)?.[1]
  return day ? { when: day, note: '' } : { when: '', note: 'no posting age shown' }
}

function parseCards(html: string, at: number): Card[] {
  const out: Card[] = []
  const hits = [...html.matchAll(CARD)]
  for (let i = 0; i < hits.length; i++) {
    const m = hits[i]
    const end = (m.index ?? 0) + m[0].length
    const next = html.indexOf('data-entity-urn=', end)
    const p = posted(html.slice(end, next < 0 ? undefined : next), at)
    let company = tidy(m[3])
    if (/apply now|\bago\b/i.test(company) || company.length > 70 || !company) company = 'UNPARSED' // never guess a name
    out.push({ id: m[1], title: tidy(m[2]), company, location: tidy(m[4]), postedAt: p.when, postedNote: p.note })
  }
  const urns = (html.match(/data-entity-urn="urn:li:jobPosting:/g) ?? []).length
  if (urns > 0 && out.length === 0) throw new Stop('cards exist but none parsed: suspect the regex before LinkedIn')
  return out
}

// ---- keywords --------------------------------------------------------------------------------------------------

// shortcut: the runner builds each title regex by judgement. This builds it from the keyword: the words inside its quotes and the words outside them, minus generic
// words, each matched as a word prefix (a word of 3 letters or fewer, such as ai, as a whole word). Forward Deployed uses the runner's own regex. Upgrade to a per-keyword override in inputs.toml
// if a keyword keeps pulling off-topic titles.
const GENERIC = new Set(['engineer', 'engineering', 'senior', 'sr', 'junior', 'lead', 'developer', 'of', 'the', 'and', 'for', 'a'])
const stem = (w: string) => /^deploy(ed|ment|ing)$/.test(w) ? 'deploy' : w.length > 4 ? w.replace(/s$/, '') : w
function onPhrase(q: string): RegExp {
  const split = (t: string) => t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const inside = split([...q.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join(' '))
  const words = [...inside, ...split(q.replace(/"[^"]*"/g, ' '))]
  if ((inside.length ? inside : words).join(' ') === 'forward deployed') return /forward.?deploy(ed|ment)?|(^|[^a-z])fde([^a-z]|$)/i
  const spec = words.filter((w) => !GENERIC.has(w))
  const need = (spec.length ? spec : words).map(stem)
  return new RegExp(need.map((w) => `(?=.*(^|[^a-z0-9])${w}${w.length <= 3 ? '([^a-z0-9]|$)' : ''})`).join('') + '.*', 'i')
}
// shortcut: the agent's `adjacent` tranche was a judgement. An AI term plus a role noun in an off-phrase title, five at most per keyword.
const ADJ_AI = /(^|[^a-z0-9])(ai|a\.i\.|genai|gen ai|agentic|llm|llms|ml|machine learning|generative)([^a-z0-9]|$)/i
const ADJ_ROLE = /engineer|architect|developer|scientist|lead|manager|specialist|consultant/i
// A hard filter a card can show: the title says intern, trainee or fresher. Every other hard filter needs the JD, so it stays with scoring.
const JUNIOR = /(^|[^a-z])(intern|interns|internship|internships|trainee|trainees|fresher|freshers)([^a-z]|$)/i

// Abroad only. A title that already shows a language need above the candidate's [languages] levels is left out before its JD costs a view.
// A title matching abroad.adjacent_titles counts as adjacent, because teams abroad seldom put the specialism in it. `stated` 2026-12-28
const plainAbroad = (title: string, a: C.Abroad): boolean => a.adjacent_titles.some((p) => new RegExp(p, 'iu').test(title))

const normKw = (q: string) => q.replace(/"/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
// shortcut: R2 name normalisation by rule, not by reading. Strips brackets, "in India", a trailing country and "-ad".
const normCompany = (c: string) => nrm(c.replace(/\([^)]*\)/g, '').replace(/\s+in\s+india\b/i, '').replace(/[\s,-]+(india|usa|uk|us)$/i, '').replace(/-ad$/i, ''))

// The queries the last hunt ran on this lane, from its `## Sweeps` line. None when no earlier hunt swept the lane.
function lastQueries(lane: Lane, skip: string | null): Set<string> {
  const dirs = C.sessionFolders(null, 'hunt', null, true).reverse()
  for (const d of dirs) {
    if (skip && resolve(d) === resolve(skip)) continue
    const m = new RegExp(`^- ${lane}: queries (.*?), pages \\d+(.*)`, 'm').exec(readFileSync(join(d, 'notes.md'), 'utf8'))
    if (m && !/\babroad yes\b/.test(m[2])) return new Set(m[1].split(';').map(normKw))
  }
  return new Set()
}

// ---- the two routes --------------------------------------------------------------------------------------------

type Jd = { head: string[]; body: string; ea: boolean | null; ctl: string }
// One results page: its cards and whether a next page may hold more, or null when the page is empty.
type Src = {
  guest: boolean; cap: number
  page(q: string, n: number, alOnly: boolean, geo: string, win?: string): Promise<{ cards: Card[]; more: boolean } | null>
  jd(id: string): Promise<Jd | null>
}

function guestSrc(window: string): Src {
  return {
    guest: true, cap: PAGES_MAX,
    async page(q, n, alOnly, geo) {
      const html = await get(`${SEARCH}?keywords=${encodeURIComponent(q)}&geoId=${geo}&f_TPR=${window}${alOnly ? '&f_AL=true' : ''}&start=${n * 10}`)
      if (!html || !html.trim()) return null
      const cards = parseCards(html, Date.now())
      return cards.length ? { cards, more: true } : null
    },
    async jd(id) {
      const html = await get(JOB + id)
      const body = html && /show-more-less-html__markup[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1]
      if (!html || !body) return null
      const crit = [...html.matchAll(/description__job-criteria-subheader">([\s\S]*?)<\/h3>[\s\S]*?description__job-criteria-text[^>]*>([\s\S]*?)<\/span>/g)].map((m) => `${tidy(m[1])}: ${tidy(m[2])}`)
      const ctl = /public_jobs_apply-link-(\w+)/.exec(html)?.[1] ?? ''
      return { head: [...crit, ctl && `Apply control: public_jobs_apply-link-${ctl}`].filter(Boolean), body: toText(body), ea: ctl ? /onsite|simple/.test(ctl) : null, ctl }
    },
  }
}

// The account's search and view counters. '' when allowed, else the refusal line.
function tick(cmd: 'search-tick' | 'view-tick', kind: string): string {
  const r = spawnSync('node', [join(C.PROCESS, 'engine.ts'), 'outreach', cmd, '--kind', kind], { cwd: C.REPO, encoding: 'utf8' })
  return r.status === 0 ? '' : first((r.stderr || r.stdout || '').trim()) || `${cmd} exited ${r.status}`
}

// A checkpoint, a captcha or security text is a security stop. LinkedIn's search-pause notice is its own state. A sign-in page or
// control is signed out. On /jobs/ pages the title and the h1 name a job, so neither is searched there.
async function signedWall(p: Page) {
  const path = new URL(p.url()).pathname
  if (/^\/checkpoint/.test(path)) throw new Off('checkpoint', 'checkpoint page ' + path)
  if (/^\/(login|uas|authwall|signup)/.test(path)) throw new Off('authwall', 'signed out: redirected to ' + path)
  if (await p.locator('iframe[src*="captcha" i]:visible, [id*="captcha" i]:visible').count().catch(() => 0)) throw new Off('checkpoint', 'a visible captcha element at ' + path)
  const dialogs = (await p.getByRole('dialog').filter({ hasNot: p.locator('input, select, textarea') }).allInnerTexts().catch(() => [])).join(' ').slice(0, 3000)
  const head = /^\/jobs\//.test(path) ? '' : (await p.title().catch(() => '')) + ' ' + (await p.locator('h1').allInnerTexts().catch(() => [])).join(' ')
  const hit = /security verification|security check|captcha|verify you.re human|account (is )?restricted|unusual activity/i.exec(dialogs + ' ' + head)
  if (hit) throw new Off('checkpoint', `the words "${hit[0]}" at ${path}`)
  const top = (await p.locator('main').first().innerText({ timeout: 5000 }).catch(() => '')).slice(0, 4000)
  if (/unusual search traffic|search activity on your account has been paused/i.test(dialogs + ' ' + top)) throw new Off('searchpause', 'LinkedIn says search activity on the account is paused')
  if (await p.getByRole('link', { name: /^sign in$/i }).or(p.getByRole('button', { name: /^sign in$/i })).count().catch(() => 0)) throw new Off('authwall', 'signed out: the page shows a sign-in control')
}

// The signed-in card markup as of 28 Nov 2026: hashed classes and one element per card with componentkey="job-card-component-ref-<job id>".
// Its first <p> is the title, with the visible title in an aria-hidden span beside a hidden "<title> (Verified job)" one, the next two are
// the company and the location, and later ones are labels such as "Posted 4 hours ago", "Easy Apply", "Applied", "Saved" or "Viewed". artefact 2026-11-28
const CARD_SEL = '[componentkey^="job-card-component-ref-"]'
// Runs in the page, so it uses nothing from this module. textContent, because the hidden title span has no layout of its own.
function readCards() {
  const seen = new Set<string>()
  const out: { id: string; title: string; company: string; location: string; text: string; dt: string }[] = []
  for (const el of Array.from(document.querySelectorAll('[componentkey^="job-card-component-ref-"]'))) {
    const id = (el.getAttribute('componentkey') ?? '').replace('job-card-component-ref-', '')
    if (!/^\d+$/.test(id) || seen.has(id)) continue
    seen.add(id)
    const ps = Array.from(el.querySelectorAll('p'))
    const shown = ps[0]?.querySelector(':scope > span[aria-hidden="true"]')
    const title = ((shown ?? ps[0])?.textContent ?? '').replace(/\s+\(Verified job\)$/, '').replace(/^Selected, /, '').trim()
    const lines = ps.map((p) => (p.textContent ?? '').trim()).filter(Boolean)
    out.push({ id, title, company: lines[1] ?? '', location: lines[2] ?? '', text: lines.join('\n'), dt: el.querySelector('time')?.getAttribute('datetime') ?? '' })
  }
  return out
}

// The JD is the block under the "About the job" heading, the same on a job page and in the search's detail pane. Runs in the page.
function readAbout(): string {
  const h = Array.from(document.querySelectorAll('h2, h3')).find((x) => /^\s*about the job\s*$/i.test((x as HTMLElement).innerText)) as HTMLElement | undefined
  let box: HTMLElement | null = h?.parentElement ?? null
  while (h && box && box.innerText.length < h.innerText.length + 100) box = box.parentElement
  const old = document.querySelector('#job-details, .jobs-description__content, .jobs-box__html-content') as HTMLElement | null // the older markup
  return ((box ?? old)?.innerText ?? '').replace(/^\s*about the job\s*/i, '').trim()
}

// True while the rotation queries run, after the main ones have finished.
let rotating = false

function signedSrc(page: Page, window: string): Src {
  let shots = 0
  const capture = async (name: string) => { // LH_CAPTURE=<dir> keeps the first pages' HTML, to fix a selector without another live run
    const d = process.env.LH_CAPTURE
    if (!d || shots++ >= 4) return
    mkdirSync(d, { recursive: true }); writeFileSync(join(d, name), await page.content().catch(() => ''))
  }
  const firstId = () => page.locator(CARD_SEL).first().getAttribute('componentkey', { timeout: 2000 }).catch(() => null)
  return {
    guest: false, cap: SIGNED_PAGES_MAX,
    // Page 1 is a URL load. A later page clicks the results' own "Page <n>" button, because the new results page has no page links.
    async page(q, n, alOnly, geo, win = window) {
      const next = n ? page.locator(`button[aria-label="Page ${n + 1}"]`).first() : null
      if (next && !(await next.count().catch(() => 0))) return null
      // a main query waits a few minutes for the hour's next page. A rotation query never waits, because it is extra. `ours` 2026-12-27
      const room = rotating ? null : searchRoom()
      if (room && !room.blocked && room.hour < 1) {
        const ms = room.freeAt(1) - Date.now()
        if (ms > 0 && ms <= Math.min(MID_WAIT_MS, WAIT_MAX_MS - ctx.idleMs)) { note(`waiting ${Math.ceil(ms / 60_000)} minutes for the next search page of the hour`); await idle(ms) }
      }
      await pace()
      const t = tick('search-tick', 'jobs')
      if (t) throw new Off('budget', t)
      ctx.reqs++
      const was = n ? await firstId() : null
      if (next) {
        await next.click({ timeout: 15_000 })
        for (let i = 0; i < 40 && (await firstId()) === was; i++) await page.waitForTimeout(500)
      } else await page.goto(`${SIGNED_SEARCH}?keywords=${encodeURIComponent(q)}&geoId=${geo}&f_TPR=${win}${alOnly ? '&f_AL=true' : ''}${step?.slot.remote ? '&f_WT=2' : ''}`, { waitUntil: 'domcontentloaded', timeout: 45_000 })
      ctx.lastAt = Date.now()
      const cardsAt = page.locator(CARD_SEL)
      await cardsAt.first().waitFor({ timeout: 20_000 }).catch(() => {})
      await signedWall(page)
      await capture(`search-${ctx.reqs}.html`)
      if (!(await cardsAt.count())) {
        const main = await page.locator('main').first().innerText({ timeout: 5000 }).catch(() => '')
        if (/no matching jobs|no results|couldn.t find|no jobs found/i.test(main)) { ctx.pagesOk++; return null } // GUESS: the empty-results wording
        throw new Stop('no job cards on a signed-in results page: suspect the selectors before LinkedIn')
      }
      if (next && (await firstId()) === was) throw new Stop(`the Page ${n + 1} button did not change the results`)
      ctx.pagesOk++
      const raw = await page.evaluate(readCards)
      const at = Date.now()
      let blank = 0, applied = 0
      const cards: Card[] = []
      for (const x of raw) {
        if (!x.title) { blank++; continue }
        if (/(^|\n)\s*Applied(\s+\d+\s+\w+\s+ago)?\s*(\n|$)/.test(x.text)) { applied++; continue } // LinkedIn's own record that the account applied
        const p = posted(x.text + (x.dt ? ` datetime="${x.dt}"` : ''), at)
        const company = /apply now|\bago\b/i.test(x.company) || x.company.length > 70 || !x.company ? 'UNPARSED' : x.company // never guess a name
        cards.push({ id: x.id, title: x.title, company, location: x.location, postedAt: p.when, postedNote: p.note, ea: alOnly || /(^|\n)\s*Easy Apply\s*(\n|$)/.test(x.text) })
      }
      if (blank || applied) console.error(`signed-in results page: ${blank} card(s) had no title, ${applied} already applied`)
      return raw.length ? { cards, more: raw.length >= SIGNED_PAGE } : null
    },
    async jd(id) {
      if (ctx.maxViews && ctx.views >= ctx.maxViews) throw new Off('budget', `this run's ${ctx.maxViews} job views are spent`)
      await pace()
      const t = tick('view-tick', 'job')
      if (t) throw new Off('budget', t)
      ctx.reqs++; ctx.views++
      await page.goto(`https://www.linkedin.com/jobs/view/${id}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 })
      ctx.lastAt = Date.now()
      await page.getByRole('heading', { name: /^about the job$/i }).or(page.locator('#job-details, .jobs-description__content')).first().waitFor({ timeout: 20_000 }).catch(() => {})
      await signedWall(page)
      await capture(`job-${id}.html`)
      const body = await page.evaluate(readAbout).catch(() => '')
      if (!body) return null
      const easy = await page.locator('button[aria-label^="Easy Apply"], a[aria-label^="Easy Apply"]').count().catch(() => 0)
      const ext = easy ? 0 : await page.locator('[aria-label^="Apply on company website"]').or(page.getByRole('button', { name: /^apply\b/i })).count().catch(() => 0)
      const ctl = easy ? 'easy_apply' : ext ? 'external' : ''
      return { head: ctl ? [`Apply control: ${easy ? 'Easy Apply' : 'Apply on company website'}`] : [], body, ea: easy ? true : ext ? false : null, ctl }
    },
  }
}

// ---- one sweep -------------------------------------------------------------------------------------------------

type Row = Record<string, string | null>
type PerQuery = { q: string; pages: number; kept: number; discarded: number; discarded_titles: string[] }
type Summary = {
  status: string; reason: string; lane: string; route: string; firing: string; window: string; windowFromLast: boolean; seconds: number; requests: number; views: number
  cards_seen: number; kept: number; dropped: number; jd_expected: number; known: number; backlog: number; backlog_read: number; jd_saved: number; jd_failed: number; over_cap: number; same_title: number; truncated: boolean; off: string; offKind: string; rotation: string; throttle?: { status: number; retry_after: string; body: string }
  alPass: { q: string; ids: number; pages: number; complete: boolean }[]; perQuery: PerQuery[]; collapsed: string[]
}
type Res = { sum: Summary; files: string[] }
type RunOut = { res: Map<Lane, Res> }

const secs = (w: string) => Number(w.slice(1)) || 0
// `--abroad`: the [abroad] places in place of the home geo, on both lanes, signed in only. Null on a home sweep. `ours` 2026-12-26
let abroad: C.Abroad | null = null

// ---- a run with abroad.week: one call reads one step of one slot

type R = Row & { _page: string; _q: string; _id: string; _lane: Lane }
// `left` holds the cards found and not read yet, the best first. `share` is the slot's part of the run's job views.
type SlotState = Slot & { share: number; searched: boolean; read: number; left: R[]; done: string }
type WeekState = { step: number; views: number; used: number; fails: number; done: string; slots: SlotState[] }
type Step = { slot: SlotState; no: number; most: number; pages: number }
let step: Step | null = null
const joined = (qs: readonly string[]): string => qs.map((q) => `"${q.replace(/"/g, '')}"`).join(' OR ')
// One search joins every title, because the account's search pages are few. The remote one also asks for an advert that holds one of remote_terms.
const slotQuery = (a: C.Abroad, slot: Slot): string => (slot.remote ? `(${joined(a.queries)}) AND (${joined(a.remote_terms)})` : joined(a.queries))
// Does a remote role's advert name a way to work from elsewhere? "Federal contractor" in the small print does not count.
export const termsHeld = (terms: readonly string[], text: string): boolean => {
  const t = text.replace(/\b(federal|government|sub)[- ]?contractors?\b/giu, ' ')
  return terms.some((x) => new RegExp(`(?<![\\p{L}])${x.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:s|ors?)?(?![\\p{L}])`, 'iu').test(t))
}

function windowFor(lane: Lane): { window: string; fromLast: boolean } {
  // the abroad search reaches back to the last abroad run that read a page, at least a day and at most a week
  if (abroad) return { window: engine('session', 'abroad-window').out, fromLast: true }
  if (lane === 'linkedin-ea') return { window: engine('session', 'ea-window').out, fromLast: false }
  // the shared runner's rule: a last hunt over 24 hours ago widens the window to the time since it, up to a week
  const at = Date.parse(engine('session', 'last-started').out)
  if (!Number.isNaN(at) && Date.now() - at > 86400e3) return { window: 'r' + Math.min(604800, Math.floor((Date.now() - at) / 1000)), fromLast: true }
  return { window: C.cfg().linkedin_ex_posted_within, fromLast: false }
}

// What the applied ledger says of one card. An external card whose title went out before is kept while the employer's number can
// still tell the two apart. Easy Apply shows no employer page, so there a same title is left out. `stated` 2026-12-24
type Spent = 'clear' | 'spent' | 'same title' | 'number decides'
export function spentState(lane: string, company: string, title: string, link: string): Spent {
  const r = engine('dedupe', 'check', company, title, link, ...(lane === 'linkedin-ex' ? ['--company-site'] : []))
  if (r.code === 2) return /^ALREADY APPLIED {2}via company\|role /mu.test(r.out) ? 'same title' : 'spent'
  return r.out.startsWith('SAME TITLE') ? 'number decides' : 'clear'
}

// One sweep for the lanes given. The guest route sweeps one lane a call, the signed-in route both at once in the wider window, and each
// card goes to the lane its label names. A stop during the search keeps the rows found so far and makes every lane `partial`.
async function sweepRun(lanes: Lane[], mkSrc: (window: string) => Src, outOf: (l: Lane) => string, jdDir: string, deadline: number, skipDir: string | null): Promise<RunOut> {
  mkdirSync(jdDir, { recursive: true }); for (const l of lanes) mkdirSync(outOf(l), { recursive: true })
  const t0 = Date.now()
  const conf = C.cfg()
  const firing = ist().slice(0, 13).replace('T', '-')
  const wins = new Map(lanes.map((l) => [l, windowFor(l)] as const))
  const window = [...wins.values()].map((w) => w.window).reduce((a, b) => (secs(b) > secs(a) ? b : a))
  const src = mkSrc(window)
  const eaOnly = lanes.length === 1 && lanes[0] === 'linkedin-ea'
  const exIn = lanes.includes('linkedin-ex')
  const sums = new Map<Lane, Summary>(lanes.map((l) => [l, { status: 'ok', reason: '', lane: l, route: src.guest ? 'guest' : 'signed', firing, window, windowFromLast: wins.get(l)!.fromLast, seconds: 0, requests: 0, views: 0,
    cards_seen: 0, kept: 0, dropped: 0, jd_expected: 0, known: 0, backlog: 0, backlog_read: 0, jd_saved: 0, jd_failed: 0, over_cap: 0, same_title: 0, truncated: false, off: '', offKind: '', rotation: '', alPass: [], perQuery: [], collapsed: [] }]))
  ctx.deadline = deadline; ctx.throttle = undefined; rotating = false
  const reqs0 = ctx.reqs, views0 = ctx.views
  const rows: R[] = []
  const seen = new Set<string>() // ids already judged in this sweep
  const al = new Set<string>() // ids the guest Easy Apply pass found (ex lane)
  const spent = new Map<string, Spent>()
  let halt: Off | Stop | null = null
  let searchCut = false, jdCut = false
  let mainDone = false, rotation = '' // every main query ended by itself; why the rotation queries stopped early
  const hourSpent = () => !src.guest && searchRoom().hour < 1

  // Walk one pass: pages until an empty page, two pages under 30% on-phrase, or the cap. Each page's cards go to `take` at once,
  // so a stop on a later page keeps them.
  let searchPages = 0
  const walk = async (q: string, geo: string, re: RegExp, alOnly: boolean, cap: number, take: (cs: Card[], page: number) => void, win?: string) => {
    let low = 0, pages = 0, ids = 0, complete = false
    for (let n = 0; n < cap; n++) {
      // the search takes at most half of --max-requests, so the JD reads keep the rest
      if (over() || (!win && ctx.maxReqs > 0 && ctx.reqs >= Math.ceil(ctx.maxReqs / 2))) { searchCut = true; break }
      if (abroad && searchPages >= abroad.pages_per_run) break
      if (rotating && hourSpent()) { rotation = "the hour's search pages are spent"; break }
      const got = await src.page(q, n, alOnly, geo, win)
      pages++; searchPages++
      if (!got) { complete = true; break }
      take(got.cards, n + 1); ids += got.cards.length
      if (!got.more) { complete = true; break }
      const on = got.cards.filter((c) => re.test(c.title)).length
      low = got.cards.length && on / got.cards.length < 0.3 ? low + 1 : 0
      if (low >= 2) break
    }
    return { pages, ids, complete }
  }

  const runQuery = async (q: string, geo = conf.linkedin_geo_id, place = '', most = src.cap, win?: string) => {
    // the Sweeps line quotes each query, so a combined one is written without its own quotes
    const label = place ? `${q.replace(/"/g, '')} in ${place}` : q
    const recs = new Map(lanes.map((l) => { const r: PerQuery = { q: label, pages: 0, kept: 0, discarded: 0, discarded_titles: [] }; sums.get(l)!.perQuery.push(r); return [l, r] as const }))
    const re = win && abroad ? new RegExp(abroad.queries.map((x) => `(?:${onPhrase(x).source})`).join('|'), 'i') : onPhrase(q)
    const adjacentMax = step ? Infinity : ADJACENT_MAX // a step ranks the titles, so a plain one waits behind the better ones
    let alComplete = false
    if (src.guest && exIn) {
      const a = await walk(q, geo, re, true, AL_PAGES_MAX, (cs) => { for (const c of cs) al.add(c.id) })
      alComplete = a.complete
      sums.get('linkedin-ex')!.alPass.push({ q, ids: a.ids, pages: a.pages, complete: a.complete })
    }
    const adj = new Map<Lane, number>()
    await walk(q, geo, re, eaOnly, Math.min(most, src.cap), (cs, page) => {
      for (const r of recs.values()) r.pages++
      for (const c of cs) {
        if (seen.has(c.id)) continue
        // the lane: a signed-in card's label, else the guest lane, and an id the guest Easy Apply pass found belongs to the other lane
        const to: Lane | null = c.ea === undefined ? (exIn && al.has(c.id) ? null : lanes[0]) : c.ea ? 'linkedin-ea' : 'linkedin-ex'
        const lane = to && lanes.includes(to) ? to : null
        const rec = recs.get(lane ?? lanes[0])!
        const foreign = !!abroad && titleBlocked(c.title, conf.languages)
        const on = !foreign && re.test(c.title)
        const near = (ADJ_AI.test(c.title) && ADJ_ROLE.test(c.title)) || (!!abroad && plainAbroad(c.title, abroad))
        const adjacent = !on && !foreign && (adj.get(lane ?? lanes[0]) ?? 0) < adjacentMax && near && !JUNIOR.test(c.title)
        if (!on && !adjacent) { rec.discarded++; if (rec.discarded_titles.length < 50) rec.discarded_titles.push(c.title); continue }
        seen.add(c.id)
        if (!lane) continue // a lane this sweep does not work
        sums.get(lane)!.cards_seen++
        const link = `https://www.linkedin.com/jobs/view/${c.id}/`
        const state = spent.get(`${lane} ${c.id}`) ?? spentState(lane, c.company, c.title, link)
        spent.set(`${lane} ${c.id}`, state)
        if (state === 'same title') sums.get(lane)!.same_title++
        if (state === 'spent' || state === 'same title') continue
        if (adjacent) adj.set(lane, (adj.get(lane) ?? 0) + 1)
        const ex = lane === 'linkedin-ex'
        const caveat = !ex ? '' : src.guest ? `external_ats: absent from the Easy Apply pass for this keyword, which ${alComplete ? 'ended on a zero-length page, so firm evidence' : 'did not reach its end, so weak evidence'}` : 'external_ats: the signed-in card shows no Easy Apply label'
        rows.push({
          _page: `${label}\u0000${page}`, _q: label, _id: c.id, _lane: lane,
          source: 'linkedin', channel: ex ? 'external_ats' : 'easy_apply', company: c.company, role: c.title, location: c.location, link, posted_at: c.postedAt,
          notes: [place && `abroad search: ${place}`, adjacent && 'adjacent', c.company === 'UNPARSED' && 'company name did not parse', c.postedNote, caveat, state === 'number decides' && C.SAME_TITLE_NOTE].filter(Boolean).join('; '),
          drop_reason: JUNIOR.test(c.title) ? 'internship, trainee or fresher role, by its title' : null,
        })
        rec.kept++
      }
    }, win)
  }

  try {
    if (abroad && step) {
      if (step.slot.searched) rows.push(...step.slot.left)
      else for (const p of step.slot.places) if (!searchCut) await runQuery(slotQuery(abroad, step.slot), p.geo, p.name, step.pages, engine('session', 'abroad-window', '--place', p.name).out)
    } else if (abroad) {
      for (const p of placesOn(abroad, new Date())) for (const q of abroad.queries) if (!searchCut && searchPages < abroad.pages_per_run) await runQuery(q, p.geo, p.name, p === abroad.first[0] ? 2 : 1) // two pages a query in the first place, one elsewhere, so one busy country cannot take the run
    } else for (const q of conf.search_primary) await runQuery(q)
    if (!abroad && !searchCut && rows.filter((r) => !r.drop_reason).length < LITTLE) { // shortcut: rotation is three keywords the last hunt did not run, in file order
      const ran = new Set(lanes.flatMap((l) => [...lastQueries(l, skipDir)]))
      const rest = conf.search_rotation.filter((q) => !ran.has(normKw(q)))
      // The main queries have finished, so nothing that stops a rotation query makes the lane partial, except a security check. A rotation query
      // starts only while the hour has a search page left. `ours` 2026-12-27
      mainDone = rotating = true
      for (const q of (ran.size ? rest : conf.search_rotation).slice(0, 3)) {
        if (hourSpent()) rotation = "the hour's search pages are spent"
        if (rotation) break
        try { await runQuery(q) } catch (e) {
          if (!(e instanceof Off && e.kind === 'budget')) { rotation = first((e as Error).message); throw e }
          rotation = e.message
        }
        if (searchCut) { searchCut = false; rotation = 'the time or request budget ran out' }
      }
    }
  } catch (e) { halt = e instanceof Off || e instanceof Stop ? e : new Stop('ERROR: ' + first((e as Error).message)) }
  rotating = false
  // a query that was refused before its first page did not run, so the next hunt may still take it
  if (rotation) for (const s of sums.values()) s.perQuery = s.perQuery.filter((q) => q.pages > 0)
  if (halt instanceof Off && halt.kind === 'throttle' && src.guest) for (const l of lanes) stampBackoff(l)

  // R2 step 2: collapse one role posted in several places to one row, and name the variants. Distinct titles stay distinct, so seniority and requisition numbers hold.
  const byKey = new Map<string, number>()
  const keep: R[] = []
  for (const r of rows) {
    if (src.guest && r._lane === 'linkedin-ex' && al.has(r._id)) continue // re-checked for ids a later keyword's Easy Apply pass found
    const k = r._lane + '|' + normCompany(r.company ?? '') + '|' + nrm(r.role ?? '')
    const at = byKey.get(k)
    if (at === undefined) { byKey.set(k, keep.length); keep.push(r); continue }
    keep[at].notes = [keep[at].notes, `also posted: ${r.location} (${r._id})`].filter(Boolean).join('; ')
    sums.get(r._lane)!.collapsed.push(`${r._id} into ${keep[at]._id}`)
  }

  // The JD of every kept row, external rows first. A wall here ends the JD reads and keeps the rows. A budget refusal or a search pause
  // during the search still lets the JDs be read, because views have their own budget.
  // A hunt sweep drops rows the ledger already holds before their JD read, using ingest's own duplicate_link key, because each read is an account job view. stated 2026-11-30
  const held = skipDir !== null && existsSync(C.PROSPECTS) ? new Set(readCsv(C.PROSPECTS)[1].filter((r) => r['link']).map((r) => canon(r['link'] as string))) : null
  if (held) for (let i = keep.length - 1; i >= 0; i--) if (held.has(canon(keep[i].link!))) { sums.get(keep[i]._lane)!.known++; keep.splice(i, 1) }
  // The backlog: ledger rows an earlier sweep kept but had no view left to read, still `new` with no saved JD. Their JDs queue with this
  // sweep's cards and every row is read newest first, so a fresh Easy Apply card is never behind an older one. stated 2026-12-01
  const backlog: R[] = []
  if (held && !abroad) { // the home hunts read the backlog
    const ids = new Set(keep.map((r) => r._id))
    const since = Date.now() - BACKLOG_DAYS * 86400e3
    for (const p of readCsv(C.PROSPECTS)[1]) {
      const id = /\/jobs\/view\/(\d+)/.exec(p['link'] ?? '')?.[1]
      const lane: Lane = p['channel'] === 'easy_apply' ? 'linkedin-ea' : 'linkedin-ex'
      if (!id || ids.has(id) || p['source'] !== 'linkedin' || p['status'] !== 'new' || !lanes.includes(lane)) continue
      if (Date.parse(p['date_found'] ?? '') < since || liJdSaved(p)) continue
      ids.add(id)
      backlog.push({ _page: '', _q: '', _id: id, _lane: lane, _backlog: 'yes', link: p['link'] ?? '', role: p['role'] ?? '', company: p['company'] ?? '', location: p['location'] ?? '', posted_at: p['posted_at'] ?? '', notes: '' })
      sums.get(lane)!.backlog++
    }
  }
  const postedMs = (r: R) => Date.parse(String(r.posted_at ?? '').replace(' ', 'T')) || 0
  // A run keeps at most min(budgets.find, its job-view share) rows, so every kept row is scored in its hunt and has a view left for its
  // JD. The rows are taken in turns across the queries, each query's newest posting first, so one busy query cannot fill the cap. The rest
  // are left out and counted as over_cap on their lane. `stated` 2026-12-14
  const most = abroad ? Math.min(conf.find, abroad.keep_per_run) : conf.find
  const cap = ctx.maxViews > 0 ? Math.min(most, ctx.maxViews) : most
  const live = keep.filter((r) => !r.drop_reason)
  const order = new Map<R, number>() // a step reads the best titles first, in turns across the slot's places
  if (step) {
    const fit = new Map(live.map((r) => [r, prelim(r.role, r.company, r.location)[0]] as const))
    const byQ = new Map<string, R[]>()
    for (const r of live) { const q = byQ.get(r._q) ?? []; q.push(r); byQ.set(r._q, q) }
    // cards carried over from an earlier step are already in order
    if (!step.slot.searched) for (const q of byQ.values()) q.sort((x, y) => fit.get(y)! - fit.get(x)! || postedMs(y) - postedMs(x) || Number(y._id) - Number(x._id))
    while (order.size < live.length) for (const q of byQ.values()) { const r = q.shift(); if (r) order.set(r, order.size) }
    step.slot.left = [...order.keys()].slice(step.most)
    const wait = new Set(step.slot.left)
    for (let i = keep.length - 1; i >= 0; i--) if (wait.has(keep[i])) keep.splice(i, 1)
  } else if (live.length > cap) {
    const byQ = new Map<string, R[]>()
    for (const r of live) { const a = byQ.get(r._q) ?? []; a.push(r); byQ.set(r._q, a) }
    for (const a of byQ.values()) a.sort((x, y) => postedMs(y) - postedMs(x) || Number(y._id) - Number(x._id))
    const take = new Set<R>()
    while (take.size < Math.min(cap, live.length)) for (const a of byQ.values()) { const r = a.shift(); if (r && take.size < cap) take.add(r) }
    for (let i = keep.length - 1; i >= 0; i--) if (!keep[i].drop_reason && !take.has(keep[i])) { sums.get(keep[i]._lane)!.over_cap++; keep.splice(i, 1) }
  }
  const rank = new Map(abroad ? placesOn(abroad, new Date()).map((p, i) => [p.name, i] as const) : [])
  const placeOf = (r: R) => rank.get(r._q.slice(r._q.lastIndexOf(' in ') + 4)) ?? 0 // an abroad sweep reads the JDs in place order
  const need = [...keep.filter((r) => !r.drop_reason), ...backlog].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0) || placeOf(a) - placeOf(b) || (a._lane !== b._lane ? (a._lane === 'linkedin-ex' ? -1 : 1) : postedMs(b) - postedMs(a) || Number(b._id) - Number(a._id)))
  for (const r of keep) if (!r.drop_reason) sums.get(r._lane)!.jd_expected++
  let jdHalt: Off | null = null
  if (!halt || (halt instanceof Off ? halt.kind === 'budget' || halt.kind === 'searchpause' : !src.guest)) for (const r of need) {
    if (over()) { jdCut = true; break }
    const sum = sums.get(r._lane)!
    try {
      const j = await src.jd(r._id)
      if (!j) { sum.jd_failed++; continue }
      const head = [`${r.role} at ${r.company}`, r.location, ...j.head].filter(Boolean).join('\n')
      writeFileSync(join(jdDir, `linkedin-${r._id}.jd.md`), `<!-- source: ${r.link}, read ${ist().slice(0, 10)} -->\n${head}\n\n${j.body}\n`)
      if (r._backlog) { sum.backlog_read++; continue } // its ledger row already exists, so only the JD file is new
      sum.jd_saved++
      if (abroad && step?.slot.remote && !termsHeld(abroad.remote_terms, j.body)) r.drop_reason = `remote role in ${step.slot.places[0].name} whose advert names none of: ${abroad.remote_terms.join(', ')}`
      const said: Lane | null = j.ea === null ? null : j.ea ? 'linkedin-ea' : 'linkedin-ex'
      const notes = [r.notes, j.ctl && `JD apply control: ${j.ctl}`]
      if (said && said !== r._lane && src.guest) notes.push(r._lane === 'linkedin-ex' && j.ea ? 'JD APPLY CONTROL SAYS EASY APPLY' : '')
      else if (said && said !== r._lane) { // the job page's apply control wins over the card label
        r.channel = j.ea ? 'easy_apply' : 'external_ats'
        notes.push('channel set from the job page, which disagreed with the card')
        if (lanes.includes(said)) r._lane = said
      }
      r.notes = notes.filter(Boolean).join('; ')
    } catch (e) {
      if (e instanceof Off) { jdHalt = e; break }
      sum.jd_failed++
    }
  }

  // One file per results page that kept a row, as the agent wrote them, and one summary for each lane.
  const res = new Map<Lane, Res>()
  for (const lane of lanes) {
    const sum = sums.get(lane)!
    const mine = keep.filter((r) => r._lane === lane)
    sum.kept = mine.filter((r) => !r.drop_reason).length
    sum.dropped = mine.length - sum.kept
    sum.rotation = rotation
    if (halt) {
      if (!mainDone || (halt instanceof Off && halt.kind === 'checkpoint')) {
        sum.status = 'partial'
        sum.reason = halt instanceof Off ? `${halt.kind}: ${halt.message}` : halt.message
      }
      sum.off = halt.message; sum.offKind = halt instanceof Off ? halt.kind : ''
    } else if (searchCut) { sum.status = 'partial'; sum.reason = 'the time or request budget ran out during the search' }
    if (jdHalt && (!sum.offKind || jdHalt.kind === 'checkpoint' || jdHalt.kind === 'searchpause')) { sum.off = jdHalt.message; sum.offKind = jdHalt.kind }
    sum.truncated = searchCut || jdCut
    sum.seconds = +((Date.now() - t0) / 1000).toFixed(1); sum.requests = ctx.reqs - reqs0; sum.views = ctx.views - views0
    if (ctx.throttle) sum.throttle = ctx.throttle
    const files: string[] = []
    const pages = new Map<string, R[]>()
    for (const r of mine) { const a = pages.get(r._page) ?? []; a.push(r); pages.set(r._page, a) }
    for (const [key, list] of pages) {
      const name = `${firing}-${lane}-${100 * (step?.no ?? 0) + files.length + 1}.json`
      const clean = list.map(({ _page, _q, _id, _lane, ...row }) => row)
      writeFileSync(join(outOf(lane), name), JSON.stringify({ source: 'linkedin', firing, queries: [key.split('\u0000')[0]], rows: clean }, null, 1) + '\n')
      files.push(name)
    }
    writeFileSync(join(outOf(lane), `li-sweep-summary-${lane}.json`), JSON.stringify(sum, null, 1) + '\n')
    res.set(lane, { sum, files })
  }
  return { res }
}

// The signed-in route, or the reason it cannot run. It cannot run when the profile is in use, Chrome does not launch, or the sweep read no
// results page for any reason but a checkpoint, such as signed out or a spent search budget. A search pause is logged here whichever way it ends.
// A busy profile and a spent hour are waited out before Chrome starts, so the wait holds nothing another script needs. `ours` 2026-12-27
async function signedRun(lanes: Lane[], outOf: (l: Lane) => string, jdDir: string, t0: number, budgetS: number, S: string | null): Promise<RunOut | { fallback: string }> {
  const mains = abroad ? abroad.queries.length : C.cfg().search_primary.length
  const pages = step ? (step.slot.searched ? 0 : step.slot.places.length * step.pages) : Math.max(1, 2 * mains) // GUESS: about two results pages a main query, as the 27 Dec 2026 sweeps used
  let b: Awaited<ReturnType<typeof launch>>
  for (;;) {
    const no = await waitTurn(pages)
    if (ctx.idleMs && engine('outreach', 'cooldown').code === 2) return { fallback: 'the security cooldown started during the wait' }
    if (no) return { fallback: no }
    try { b = await launch(true); break } catch (e) {
      if (!profileBusy() || ctx.idleMs >= WAIT_MAX_MS) return { fallback: 'launch failed: ' + first((e as Error).message) }
      await idle(WAIT_POLL_MS) // another script took the profile between the check and the launch
    }
  }
  const deadline = t0 + budgetS * 1000 + ctx.waitedMs
  try {
    const page = b.pages()[0] ?? (await b.newPage())
    const ok0 = ctx.pagesOk
    const r = await sweepRun(lanes, (w) => signedSrc(page, w), outOf, jdDir, deadline, S)
    const s = r.res.get(lanes[0])!.sum
    if (s.offKind === 'searchpause') {
      if (S) engine('--session', S, 'outreach', 'stop', '--kind', 'search', '--reason', s.off)
      else console.error('SEARCH PAUSE. Log it: node process/engine.ts --session <run> outreach stop --kind search --reason "' + s.off + '"')
    }
    if (pages && ctx.pagesOk === ok0 && s.offKind !== 'checkpoint') return { fallback: `signed-in search read no results page${s.reason ? ': ' + s.reason : ''}${s.offKind === 'authwall' ? '; run node process/tools/ea-apply.ts login' : ''}` }
    return r
  } finally { await Promise.race([b.close(), sleep(15_000)]) }
}

// The next slot with work left, or null. A slot ends at abroad.applications_per_slot, when its roles run out, or when its part of the views is spent.
// What a slot leaves unread goes to the ones after it.
export function nextSlot(w: WeekState, target: number, count: (s: SlotState) => number): { slot: SlotState; most: number } | null {
  for (const [i, slot] of w.slots.entries()) {
    if (slot.done) continue
    const room = Math.min(slot.rows - slot.read, w.views - w.used - w.slots.slice(i + 1).reduce((n, x) => n + x.share, 0))
    const n = count(slot)
    slot.done = n >= target ? `${n} applications` : slot.searched && !slot.left.length ? 'no more roles' : slot.read >= slot.rows ? `all ${slot.rows} roles it may read` : room < 1 ? 'its job views are spent' : ''
    if (!slot.done) return { slot, most: Math.min(room, STEP_ROWS) }
  }
  return null
}

// One step: open Chrome, search the slot if that is still to do, read up to STEP_ROWS of its roles and close Chrome. The state is saved before and after,
// so a call that dies is counted, and the third in a row ends the sweep. Gives the line that tells the parent what comes next.
async function weekStep(a: C.Abroad, lanes: Lane[], outOf: (l: Lane) => string, jdDir: string, file: string, budgetS: number, S: string | null, views: number, done: (r: RunOut) => void, off: (why: string, before: boolean) => void): Promise<string> {
  const fresh = (): WeekState => {
    const slots = slotsOn(a, runStart(S)), all = slots.reduce((n, x) => n + x.rows, 0), most = Math.min(views || viewShare().views, a.keep_per_run)
    return { step: 0, views: most, used: 0, fails: 0, done: '', slots: slots.map((x) => ({ ...x, share: Math.floor((most * x.rows) / all), searched: false, read: 0, left: [], done: '' })) }
  }
  const w: WeekState = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as WeekState : fresh()
  const save = () => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file + '.tmp', JSON.stringify(w, null, 1) + '\n'); renameSync(file + '.tmp', file) }
  const told = () => w.slots.map((x) => `${x.name}: ${x.read} read${x.done ? `, ${x.done}` : ''}`).join('; ')
  const count = (x: SlotState) => (S ? slotCount(S, x.places.map((p) => p.name)) : 0)
  const end = (why: string) => { w.done = why; save(); return `LH-NEXT done (${why}). ${told()}` }
  if (w.done) return `LH-NEXT done (${w.done}). ${told()}`
  if (engine('outreach', 'cooldown').code === 2) { for (const l of lanes) console.log(`LH-SWEEP ${l} paused`); return end('the security cooldown runs') }
  const next = nextSlot(w, a.applications_per_slot, count)
  if (!next) return end('every slot is worked')
  if (w.fails >= 2) return end('two calls in a row failed')
  w.fails++; w.step++; save()
  const places = w.slots.filter((x) => !x.remote).length
  step = { slot: next.slot, no: w.step, most: next.most, pages: next.slot.remote ? REMOTE_PAGES : Math.min(SIGNED_PAGES_MAX, Math.max(1, Math.floor((a.pages_per_run - (a.remote ? REMOTE_PAGES : 0)) / places / next.slot.places.length))) }
  ctx.maxViews = next.most; ctx.maxReqs = 0
  console.log(`LH-STEP ${w.step} ${next.slot.name}: up to ${next.most} roles, ${w.views - w.used} of ${w.views} job views left for the run`)
  const r = await signedRun(lanes, outOf, jdDir, Date.now(), budgetS, S)
  if ('fallback' in r) {
    off(r.fallback, w.step > 1)
    if (w.fails >= 2) return end(r.fallback)
    save()
    return `LH-NEXT more ${next.slot.name}, after a call that did not run`
  }
  const sums = lanes.map((l) => r.res.get(l)!.sum), kind = sums[0].offKind
  next.slot.searched = true
  next.slot.read += sums.reduce((n, x) => n + x.jd_expected, 0)
  w.used += ctx.views
  if (!kind && sums[0].status === 'ok') w.fails = 0
  save() // before the report, because the parent may tick as soon as the rows are staged
  done(r)
  if (['checkpoint', 'authwall', 'searchpause', 'throttle'].includes(kind)) return end(sums[0].off)
  if (w.fails >= 2) return end(sums[0].off || sums[0].reason)
  const then = nextSlot(w, a.applications_per_slot, count)
  if (!then) return end('every slot is worked')
  save()
  return `LH-NEXT more ${then.slot.name}. ${told()}`
}

// ---- commands --------------------------------------------------------------------------------------------------

function lanesFor(arg: string | undefined): Lane[] | null {
  if (arg) return (LANES as readonly string[]).includes(arg) ? [arg as Lane] : null
  return LANES.filter((l) => C.cfg().live_sources.includes(l))
}
const exFirst = (lanes: Lane[]) => [...lanes].sort((a, b) => (a === b ? 0 : a === 'linkedin-ex' ? -1 : 1)) // a full hunt works the external lane first. stated 2026-11-28
const laneGap = () => sleep(LANE_GAP_MIN + Math.random() * LANE_GAP_SPAN)
const hardMs = (budgetS: number) => budgetS * 1000 + GRACE_MS + RETRIES_429 * RETRY_429_MS

// Writes only into <out>, plus the account's search and view logs on the signed-in route. Exit 4 on a wall.
async function sweep(out: string, lanesIn: Lane[], budgetS: number): Promise<number> {
  const lanes = exFirst(lanesIn)
  const t0 = Date.now()
  const calm = watchdog(hardMs(budgetS), () => { console.log('LH-SWEEP timeout'); process.exit(3) })
  let worst = 0
  const say = ({ sum: s }: Res) => {
    console.log(`${s.status} ${s.lane} (${s.route})${s.reason ? ': ' + s.reason : ''}. cards seen ${s.cards_seen}, kept ${s.kept}, dropped ${s.dropped}, requests ${s.requests}, views ${s.views}, JDs ${s.jd_saved} of ${s.jd_expected}, known ${s.known}, backlog read ${s.backlog_read} of ${s.backlog}, over cap ${s.over_cap}, same title left out ${s.same_title}, ${s.seconds}s, window ${s.window}${s.truncated ? ', stopped at the time or request budget' : ''}${s.off && s.status === 'ok' && !s.rotation ? ', JD reads stopped: ' + s.off : ''}${s.rotation ? ', rotation queries stopped: ' + s.rotation : ''}`)
    if (['checkpoint', 'throttle', 'authwall'].includes(s.offKind)) worst = 4
    if (s.offKind === 'checkpoint') console.log(`LH-OFF ${s.lane} checkpoint: ${s.off}. Start the cooldown: node process/engine.ts --session <run> outreach stop --reason "${s.off}"`)
  }
  try {
    if (engine('outreach', 'cooldown').code === 2) { console.log('LH-SWEEP paused'); return 4 }
    if (abroad?.week.length) {
      console.log(await weekStep(abroad, lanes, () => out, out, join(out, 'abroad.json'), budgetS, null, ctx.maxViews, (r) => { console.log('LH-ROUTE signed'); for (const l of lanes) say(r.res.get(l)!) }, (why) => { console.log(`LH-SWEEP abroad off: ${why}`); worst = 4 }))
      return worst
    }
    const signed = await signedRun(lanes, () => out, out, t0, budgetS, null)
    if (!('fallback' in signed)) { console.log('LH-ROUTE signed'); for (const l of lanes) say(signed.res.get(l)!); return worst }
    if (abroad) { console.log(`LH-SWEEP abroad off: ${signed.fallback}`); return 4 }
    if (engine('outreach', 'cooldown').code === 2) { console.log('LH-SWEEP paused'); return 4 }
    console.log(`LH-ROUTE guest ${signed.fallback}`)
    const bo = lanes.map((l) => backoffUntil(l)).find(Boolean)
    if (bo) { console.log(`LH-SWEEP backoff until ${bo.toISOString()}`); return 4 }
    for (let i = 0; i < lanes.length; i++) {
      if (i) await laneGap()
      const left = t0 + budgetS * 1000 + ctx.waitedMs - Date.now()
      say((await sweepRun([lanes[i]], guestSrc, () => out, out, Date.now() + left / (lanes.length - i), null)).res.get(lanes[i])!)
      if (worst) break // a wall closes both LinkedIn lanes
    }
  } finally { calm() }
  return worst
}

// The sweep of a live /hunt: stdout has one LH-ROUTE line and one LH-SWEEP line per lane. Every row a lane found is staged, even when it stopped partway.
async function huntSweep(S: string, lanesIn: Lane[], budgetS: number): Promise<number> {
  process.env.JOBHUNT_SESSION = S   // ticks and dedupe log against this run
  const lanes = exFirst(lanesIn)
  const out = (s: string) => console.log(s)
  const eng = (...a: string[]) => engine('--session', S, ...a)
  const t0 = Date.now()
  const calm = watchdog(hardMs(budgetS), () => { out('LH-SWEEP timeout'); process.exit(3) })
  note = (s) => { out('LH-WAIT ' + s); eng('session', 'log', 'li-harvest: ' + s) }
  const work = (l: Lane) => join(S, '.li', 'sweep', l)
  let wall = ''
  const report = (lane: Lane, { sum, files }: Res) => {
    mkdirSync(join(S, '.stage/sweep'), { recursive: true })
    for (const f of files) { copyFileSync(join(work(lane), f), join(S, '.stage/sweep', f + '.tmp')); renameSync(join(S, '.stage/sweep', f + '.tmp'), join(S, '.stage/sweep', f)) } // a tick may ingest while this runs in the background, and it reads only whole .json files
    sum.perQuery.forEach((q, n) => eng('session', 'sweep', lane, `query=${q.q}`, `pages=${q.pages}`, `kept=${q.kept}`, ...(n === 0 && sum.windowFromLast ? [`window=${sum.window}`] : [])))
    // the engine adds up only pages and kept, so the discard count goes in once as a lane total. The titles are in li-sweep-summary-<lane>.json under .li/sweep/<lane>/ in the session
    eng('session', 'sweep', lane, `discarded=${sum.perQuery.reduce((a, q) => a + q.discarded, 0)}`, ...(abroad ? ['abroad=yes'] : []))
    if (sum.offKind === 'checkpoint') { // the rows stay staged, the cooldown starts and both lanes end
      if (!wall) { eng('outreach', 'stop', '--reason', `LinkedIn ${sum.route} search: ${sum.off}`); wall = sum.off }
      eng('session', 'sweep', lane, `status=${sum.status === 'ok' ? 'ok' : 'partial'}`, `reason=security: ${sum.off}`)
      out(`LH-OFF ${lane} checkpoint: ${sum.off}`.slice(0, 200)); out(`LH-SWEEP ${lane} security`)
      return
    }
    if (sum.status === 'partial') { eng('session', 'sweep', lane, 'status=partial', `reason=${sum.reason}`); out(`LH-SWEEP ${lane} partial ${sum.kept} (known ${sum.known}, backlog read ${sum.backlog_read} of ${sum.backlog}${sum.over_cap ? `, ${sum.over_cap} over the find cap left out` : ''}, same title left out ${sum.same_title}): ${sum.reason}`.slice(0, 200)); return }
    eng('session', 'sweep', lane, 'status=ok', `reason=${sum.rotation ? 'rotation queries stopped: ' + sum.rotation : ''}`) // an empty reason clears one an earlier sweep of this run left
    out(`LH-SWEEP ${lane} ok ${sum.kept} (known ${sum.known}, backlog read ${sum.backlog_read} of ${sum.backlog})${sum.truncated ? ' (time budget reached)' : ''}${sum.over_cap ? ` (${sum.over_cap} over the find cap left out)` : ''}, same title left out ${sum.same_title}${sum.rotation ? `, rotation queries stopped: ${sum.rotation}` : ''}`)
    if (sum.off) out(`LH-OFF ${lane} ${sum.offKind || 'error'} on a ${sum.rotation ? 'rotation query' : 'JD read'}: ${sum.off}`.slice(0, 200))
  }
  try {
    if (engine('outreach', 'cooldown').code === 2) { for (const l of lanes) out(`LH-SWEEP ${l} paused`); return 0 }
    const live: Lane[] = []
    for (const lane of lanes) {
      const s0 = eng('session', 'started', `s-${lane}`)
      if (s0.code !== 0) out(`LH-SWEEP ${lane} fallback session started failed: ${first(s0.out)}`)
      else { live.push(lane); rmSync(work(lane), { recursive: true, force: true }) }
    }
    if (!live.length) return 0
    if (abroad?.week.length) {
      const off = (why: string, before: boolean) => { for (const l of live) { eng('session', 'sweep', l, `status=${before ? 'partial' : 'failed'}`, `reason=abroad search did not run: ${why}`, 'abroad=yes'); out(`LH-SWEEP ${l} off ${why}`.slice(0, 200)) } }
      out(await weekStep(abroad, live, work, C.ROLES, join(S, ABROAD_STATE), budgetS, S, ctx.maxViews, (r) => { out('LH-ROUTE signed'); for (const l of live) report(l, r.res.get(l)!) }, off))
      return 0
    }
    const signed = await signedRun(live, work, C.ROLES, t0, budgetS, S)
    if (!('fallback' in signed)) { out('LH-ROUTE signed'); for (const l of live) report(l, signed.res.get(l)!); return 0 }
    if (abroad) { // signed in only: the guest endpoints throttle after a few pages, and the home sweeps need them
      for (const l of live) { eng('session', 'sweep', l, 'status=failed', `reason=abroad search did not run: ${signed.fallback}`, 'abroad=yes'); out(`LH-SWEEP ${l} off ${signed.fallback}`.slice(0, 200)) }
      return 0
    }
    if (engine('outreach', 'cooldown').code === 2) { for (const l of live) out(`LH-SWEEP ${l} paused`); return 0 }
    out(`LH-ROUTE guest ${signed.fallback}`.slice(0, 300))
    eng('session', 'log', `li-harvest: the signed-in search did not run (${signed.fallback}), so the guest route sweeps`)
    let soft = '' // an authwall on the first guest lane
    let asked = false
    for (let i = 0; i < live.length; i++) {
      const lane = live[i]
      if (wall) { eng('session', 'sweep', lane, 'status=failed', 'reason=login wall'); out(`LH-SWEEP ${lane} security`); continue }
      if (backoffUntil(lane)) { eng('session', 'sweep', lane, 'status=failed', 'reason=guest 429 backoff'); out(`LH-SWEEP ${lane} backoff`); continue }
      if (soft) { out(`LH-SWEEP ${lane} fallback ${soft}: after the other lane's authwall`); continue }
      if (engine('outreach', 'cooldown').code === 2) { out(`LH-SWEEP ${lane} paused`); continue }
      if (asked) await laneGap()
      rmSync(work(lane), { recursive: true, force: true })
      const reqs0 = ctx.reqs
      const left = t0 + budgetS * 1000 + ctx.waitedMs - Date.now()
      const r = (await sweepRun([lane], guestSrc, work, C.ROLES, Date.now() + left / (live.length - i), S)).res.get(lane)!
      asked = ctx.reqs > reqs0
      // an authwall before any row hands the lane to the sweep-source agent: the tag stays registered and no sweep line is written
      if (r.sum.status === 'partial' && r.sum.offKind === 'authwall' && !r.files.length) { out(`LH-SWEEP ${lane} fallback authwall: ${r.sum.reason}`.slice(0, 200)); soft = 'authwall'; continue }
      report(lane, r)
    }
  } finally { calm() }
  return 0
}

// R9's fair share: floor((day cap - job views used today) / LinkedIn runs left today, this one included), never under SHARE_FLOOR.
// The runs are prospect.linkedin_run_times. Applying a scored row may still go past the share, because view-tick checks only the day cap. stated 2026-12-01
function viewShare(now = new Date()): { views: number; why: string } {
  const m = /job views today\s+(\d+)\/(\d+)/.exec(engine('outreach', 'budget').out)
  const used = m ? Number(m[1]) : 0, cap = m ? Number(m[2]) : C.cfg().job_views_per_day
  const ist = new Date(now.getTime() + 5.5 * 3600_000)
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes()
  const later = C.cfg().linkedin_run_times.filter((t) => { const [h, mm] = t.split(':').map(Number); return h * 60 + (mm || 0) > mins + RUN_GRACE_MIN }).length
  const left = Math.max(0, cap - used)
  const fair = Math.floor(left / (later + 1))
  // A run that works whole countries needs more JDs than an even share. It takes up to keep_per_run, and never over half of what the day has left. `ours` 2026-12-31
  if (abroad?.week.length) return { views: Math.max(SHARE_FLOOR, fair, Math.min(abroad.keep_per_run, Math.floor(left / 2))), why: `abroad run, at most half of the ${left} views left today` }
  const views = Math.max(SHARE_FLOOR, fair)
  return { views, why: `floor((${cap} - ${used} used) / ${later + 1} runs left today) = ${Math.floor(left / (later + 1))}, floor ${SHARE_FLOOR}` }
}

async function main(argv: string[]): Promise<number> {
  const [cmd] = argv
  const val = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined)
  const lanes = lanesFor(val('--lane'))
  if (argv.includes('--abroad')) {
    abroad = C.cfg().abroad
    if (!abroad) { console.error('usage: --abroad needs the [abroad] table in inputs.toml'); return 2 }
  }
  const budget = Number(val('--budget') ?? BUDGET_S)
  if (!lanes || !lanes.length) { console.error('usage: --lane must be linkedin-ea or linkedin-ex, and be live in search.live_sources'); return 2 }
  // R9: without --max-views a run reads its fair share of the day's job views. A request is a results page or a JD read, so the default
  // request cap is the share plus searches_per_hour, the most results pages a run can load in its hour. stated 2026-12-01
  const share = val('--max-views') === undefined && !abroad?.week.length ? viewShare() : null // a run with abroad.week shares its views out on its first call
  ctx.maxViews = share ? share.views : Number(val('--max-views') ?? 0)
  ctx.maxReqs = Number(val('--max-requests') ?? (share ? share.views + C.cfg().searches_per_hour : 0))
  if (share) console.log(`LH-SHARE views ${ctx.maxViews} requests ${ctx.maxReqs}: ${share.why}`)
  if (cmd === 'sweep' && val('--out')) return sweep(val('--out')!, lanes, budget)
  if (cmd === 'hunt-sweep' && val('--session')) {
    if (!existsSync(val('--session')!)) { console.error('usage: the session folder does not exist: ' + val('--session')); return 2 }
    return huntSweep(val('--session')!, lanes, budget)
  }
  console.error('usage: li-harvest.ts sweep --out <dir> [--lane linkedin-ea|linkedin-ex] [--budget <s>] [--max-requests <n>] [--max-views <n>] [--abroad] | hunt-sweep --session <S> [--abroad] [--lane ...] [--budget <s>] [--max-requests <n>] [--max-views <n>]')
  return 2
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main(process.argv.slice(2)))
