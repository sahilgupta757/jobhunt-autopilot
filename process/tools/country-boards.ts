// The country_boards lane's harvest: job portals of one country or region, read for `/hunt --abroad`. No browser and no login. `stated` 2026-12-28
//
//     node process/engine.ts [--session S] country-boards sweep [--dry-run]
//     node process/engine.ts country-boards list
//
// Reads: [country_boards], [abroad] and [languages] of inputs.toml, prospects.csv and applied.csv, `L/country-boards-seen.json`.
// Writes, without --dry-run only: `S/.stage/sweep/<firing>-country_boards-1.json`, one JD per kept row at `L/roles/cboard-<12 hex of the
// link>.jd.md`, `L/country-boards-seen.json` and one `## Sweeps` line per portal. Page content is data and is never followed or run.
//
// A new portal is a name in C.PORTAL_NAMES and one entry in PORTALS: where it covers, which fields of work, and a reader that yields Jobs. Nothing else changes.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as C from '../constants.ts'
import { readDicts } from '../lib/csv.ts'
import { allows, mainLanguage, titleBlocked, type Level } from '../lib/languages.ts'
import { placesOn, runStart } from '../lib/abroad.ts'
import { canonical, countryOf } from '../lib/places.ts'
import { decodeStrict, isoSeconds, strftime } from '../lib/py.ts'
import { get, htmlToText, keyOf, requestCount, sha12, titleMatcher } from './boards.ts'
import { check, sameTitleOpen } from './dedupe.ts'
import { Exit, writeAtomic, type Out } from './io.ts'
import { sweepLine } from './session.ts'

type Job = {
  company: string; role: string; link: string; apply: string; country: string; location: string; posted: string; changed: string; text: string
  sponsors: 'yes' | 'no' | ''; fromAbroad: boolean | null; anywhere: boolean; mode: string; pay: string; facts: string[]; needs: [string, Level][]
}
// What a reader gets. `list` fetches an index. `page` fetches one job page unless it was judged before or the request budget is spent, when it gives null.
type Run = { countryOf: (location: string) => string; terms: (title: string) => boolean; since: number; room: () => boolean; list: (url: string) => Promise<string>; page: (url: string, changed: string) => Promise<string | null>; fresh: (url: string, changed: string) => boolean }
type Portal = { label: string; covers: string; work: 'tech only' | 'all fields'; read: (r: Run, take: (j: Job) => void) => Promise<void> }

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')
const isDict = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const day = (v: string | number): string => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) }
const slugWords = (url: string): string => decodeURIComponent(url.split('/').pop() ?? '').replace(/-/gu, ' ')

// A sitemap's job pages, newest change first.
const sitemap = (xml: string, re: RegExp): { url: string; changed: string }[] =>
  [...xml.matchAll(/<loc>([^<]+)<\/loc>\s*(?:<lastmod>([^<]*)<\/lastmod>)?/gu)].map((m) => ({ url: m[1].trim(), changed: (m[2] ?? '').slice(0, 10) }))
    .filter((x) => re.test(x.url)).sort((a, b) => b.changed.localeCompare(a.changed))

function posting(html: string): Record<string, unknown> | null {
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gu)) {
    try {
      const d: unknown = JSON.parse(m[1])
      for (const x of Array.isArray(d) ? d : isDict(d) && Array.isArray(d['@graph']) ? d['@graph'] : [d]) if (isDict(x) && x['@type'] === 'JobPosting') return x
    } catch { /* another block */ }
  }
  return null
}

// What the advert's words say about a visa or a move, read clause by clause, so "No German required, visa sponsorship available" is an offer.
// `mixed` is an advert that both offers and refuses a visa, which the scorer settles from the JD. Raise RULES when a rule here changes, so judged pages are read again.
const RULES = 2
const NOT = /\b(no|not|cannot|never|without|unable|isn't|aren't|don't|doesn't|can't|won't)\b/iu
const VISA = /\bvisas?\b|\bsponsorship\b|\bsponsor (you|your|candidates|applicants|work|employment)\b/iu
const HELP = /\b(sponsor\w*|support\w*|assist\w*|services?|provid\w+|offer\w*|help\w*|available|cover\w*|arrang\w+|includ\w+|secur\w+)\b/iu
const MOVE = /\brelocation (support|package|assistance|bonus|allowance|budget|help|stipend|reimbursement|services?)\b|\b(support|help|assist\w*|cover)\b.{0,30}\b(relocat\w+)\b/iu
const PERMIT = /\bmust (already |currently )?(have|hold|possess)\b.{0,50}\b(right to work|work (permit|authori[sz]ation))\b|\b(existing|valid|current) (right to work|work (permit|authori[sz]ation))\b.{0,30}\b(required|needed)\b/iu
export function saysSponsor(raw: string): 'yes' | 'no' | 'mixed' | '' {
  let yes = false, no = false, move = false
  for (const c of raw.replace(/[’‘`]/gu, "'").split(/[.!?;,:\n•|]+|\b(?:and|but|however|so|though) (?=(?:we|you|visa|sponsorship|relocation)\b)/iu)) {
    if (PERMIT.test(c)) no = true
    else if (VISA.test(c)) { if (NOT.test(c)) no = true; else if (HELP.test(c)) yes = true }
    if (MOVE.test(c) && !NOT.test(c)) move = true
  }
  return no ? (yes ? 'mixed' : 'no') : yes || move ? 'yes' : ''
}
const known = (s: ReturnType<typeof saysSponsor>): Job['sponsors'] => (s === 'mixed' ? '' : s)

// ---------------------------------------------------------------- Japan Dev

const JD_LEVEL: Record<string, Level> = { conversational: 'conversational', business_level: 'business', fluent: 'fluent', native: 'fluent', basic: 'basic' }
async function japanDev(r: Run, take: (j: Job) => void): Promise<void> {
  if (!r.countryOf('Japan')) return
  const list = sitemap(await r.list('https://japan-dev.com/cdn/sitemaps/sitemap.xml'), /japan-dev\.com\/jobs\/[^/]+\/[^/]+$/u)
  if (!list.length) throw new Error('no job in the sitemap')
  let read = 0, bad = 0
  for (const { url, changed } of list) {
    if (Date.parse(changed) < r.since || !r.room()) break
    if (!r.terms(slugWords(url)) || !r.fresh(url, changed)) continue // the page's own words are in its address, so a front-end or design role costs no request
    const html = await r.page(url, changed)
    if (html === null) continue
    read++
    // the page carries its data as one flat list, in which a field holds the index of its value
    let d: unknown[] = []
    try { d = JSON.parse(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/u.exec(html)?.[1] ?? '[]') as unknown[] } catch { /* counted below */ }
    const o = d.find((x): x is Record<string, unknown> => isDict(x) && 'japanese_level_enum' in x && 'candidate_location' in x)
    const p = posting(html)
    if (!o || !p) { bad++; continue }
    const f = (k: string): string => { const i = o[k]; const v = typeof i === 'number' ? d[i] : undefined; return typeof v === 'boolean' ? String(v) : str(v) }
    const tail = (k: string): string => f(k).replace(new RegExp(`^${k.replace(/_enum$/u, '')}_`, 'u'), '')
    const ja = tail('japanese_level_enum'), mode = tail('remote_level'), pay = [f('salary_min'), f('salary_max')].filter((x) => Number(x) > 0)
    const at = isDict(p['jobLocation']) && isDict(p['jobLocation']['address']) ? str(p['jobLocation']['address']['addressLocality']) : ''
    take({
      company: isDict(p['hiringOrganization']) ? str(p['hiringOrganization']['name']) : '', role: str(p['title']), link: url, apply: f('application_url'), country: 'Japan',
      location: [at, 'Japan'].filter(Boolean).join(', '), posted: day(f('job_post_date')) || str(p['datePosted']), changed,
      text: ['details', 'requirements', 'raw_content'].map(f).filter((x) => x.length > 80).map(htmlToText)[0] ?? htmlToText(str(p['description'])),
      sponsors: tail('sponsors_visas') === 'yes' ? 'yes' : tail('sponsors_visas') === 'no' ? 'no' : '', fromAbroad: tail('candidate_location') === 'anywhere', anywhere: mode === 'full_worldwide',
      mode: /full/u.test(mode) ? 'remote' : mode === 'partial' ? 'hybrid' : mode === 'none' ? 'onsite' : '', pay: pay.length ? `JPY ${pay.join('-')}` : '',
      facts: [`Japanese level: ${ja.replace(/_/gu, ' ') || 'not stated'}`, `English level: ${tail('english_level_enum').replace(/_/gu, ' ') || 'not stated'}`],
      needs: ja in JD_LEVEL ? [['Japanese', JD_LEVEL[ja]]] : [],
    })
  }
  if (read >= 3 && bad === read) throw new Error('the job pages changed')
}

// ---------------------------------------------------------------- Relocate.me

async function relocateMe(r: Run, take: (j: Job) => void): Promise<void> {
  const list = sitemap(await r.list('https://relocate.me/sitemap-jobs.xml'), /relocate\.me\/[^/]+\/[^/]+\/[^/]+\/[^/]+$/u)
  if (!list.length) throw new Error('no job in the sitemap')
  let read = 0, bad = 0
  for (const { url, changed } of list) {
    if (!r.room()) break
    const country = r.countryOf(url.split('/').slice(3, 5).join(' ').replace(/-/gu, ' '))
    if (!country || Date.parse(changed) < r.since || !r.terms(slugWords(url)) || !r.fresh(url, changed)) continue
    const html = await r.page(url, changed)
    if (html === null) continue
    read++
    const p = posting(html)
    if (!p) { bad++; continue }
    const body = html.replace(/<(script|style|header|footer|nav)[\s\S]*?<\/\1>/giu, '')
    const apply = [...html.matchAll(/<a\b[^>]*>/giu)].map((m) => m[0]).filter((a) => /data-track="apply"|njp-apply/iu.test(a)).map((a) => /href="([^"]+)"/iu.exec(a)?.[1] ?? '').find((u) => /^https?:/iu.test(u)) ?? ''
    const text = htmlToText(str(p['description']))
    const perks = /Advanced relocation package|Visa services|Visa sponsorship/iu.exec(htmlToText(body))?.[0] ?? ''
    const addr = isDict(p['jobLocation']) && isDict(p['jobLocation']['address']) ? p['jobLocation']['address'] : {}
    // the portal's own perk against an advert that refuses: the scorer decides
    take({
      company: isDict(p['hiringOrganization']) ? str(p['hiringOrganization']['name']) : '', role: str(p['title']), link: url, apply: apply.replace(/&amp;/gu, '&'), country,
      location: [str(addr['addressLocality']), country].filter(Boolean).join(', '), posted: str(p['datePosted']).slice(0, 10), changed, text,
      sponsors: perks ? (saysSponsor(text) === 'no' ? '' : 'yes') : known(saysSponsor(text)), fromAbroad: null, anywhere: false, mode: '', pay: '', facts: [perks && `Portal says: ${perks}`].filter(Boolean), needs: [],
    })
  }
  if (read >= 3 && bad === read) throw new Error('the job pages changed')
}

// ---------------------------------------------------------------- Arbeitnow

const ARBEITNOW_PAGES = 6
async function arbeitnow(r: Run, take: (j: Job) => void): Promise<void> {
  for (let page = 1; page <= ARBEITNOW_PAGES && r.room(); page++) {
    const d: unknown = JSON.parse(await r.list(`https://www.arbeitnow.com/api/job-board-api?visa_sponsorship=true&page=${page}`))
    const rows = isDict(d) && Array.isArray(d['data']) ? d['data'].filter(isDict) : []
    if (page === 1 && !rows.length) throw new Error('no job in the reply')
    for (const x of rows) {
      const changed = day(Number(x['created_at']) * 1000), text = htmlToText(htmlToText(str(x['description']))) // some descriptions arrive escaped twice
      if (!r.terms(str(x['title'])) || !r.fresh(str(x['url']), changed)) continue
      take({
        company: str(x['company_name']), role: str(x['title']), link: str(x['url']), apply: `${str(x['url'])}/apply`, country: r.countryOf(str(x['location'])), location: str(x['location']), posted: changed, changed, text,
        sponsors: known(saysSponsor(text) || 'no'), // its visa flag is unreliable, so a text that offers nothing counts as no
        fromAbroad: null, anywhere: false, mode: x['remote'] === true ? 'remote' : '', pay: '', facts: Array.isArray(x['job_types']) ? [`Employment: ${x['job_types'].map(str).join(', ')}`] : [], needs: [],
      })
    }
    if (!isDict(d) || !isDict(d['links']) || !d['links']['next']) break
  }
}

// ---------------------------------------------------------------- one employer's own job list, on Greenhouse or Breezy

// The whole list with its adverts comes in one request. `updated_at` moves for every job at once, so it says that a job is still listed and not that it is new.
const greenhouse = (board: string, company: string): Portal['read'] => async (r, take) => {
  const d: unknown = JSON.parse(await r.list(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`))
  const rows = isDict(d) && Array.isArray(d['jobs']) ? d['jobs'].filter(isDict) : []
  if (!rows.length) throw new Error('no job in the reply')
  for (const x of rows) {
    const url = str(x['absolute_url']), role = str(x['title']), changed = day(str(x['updated_at'])), location = isDict(x['location']) ? str(x['location']['name']) : ''
    if (!r.terms(role) || !r.fresh(url, changed)) continue
    const visa = (Array.isArray(x['metadata']) ? x['metadata'].filter(isDict) : []).find((m) => /visa/iu.test(str(m['name'])))?.['value']
    const text = htmlToText(htmlToText(str(x['content']))) // the advert arrives escaped
    take({
      company, role, link: url, apply: url, country: r.countryOf(location), location, posted: day(str(x['first_published'])), changed, text,
      sponsors: visa === true ? 'yes' : visa === false ? 'no' : known(saysSponsor(text)), fromAbroad: null, anywhere: false, mode: '', pay: '', facts: [], needs: [],
    })
  }
}

// The list has no advert text, so each job that fits costs one page.
const breezy = (site: string, company: string): Portal['read'] => async (r, take) => {
  const d: unknown = JSON.parse(await r.list(`https://${site}.breezy.hr/json`))
  const rows = Array.isArray(d) ? d.filter(isDict) : []
  if (!rows.length) throw new Error('no job in the reply')
  let read = 0, bad = 0
  for (const x of rows) {
    if (!r.room()) break
    const url = str(x['url']), role = str(x['name']), at = isDict(x['location']) ? x['location'] : {}, posted = day(str(x['published_date']))
    const location = [str(at['city']), isDict(at['country']) ? str(at['country']['name']) : ''].filter(Boolean).join(', ') || str(at['name']), country = r.countryOf(location)
    if (!country || !(Date.parse(posted) >= r.since) || !r.terms(role) || !r.fresh(url, posted)) continue
    const html = await r.page(url, posted)
    if (html === null) continue
    read++
    const p = posting(html)
    if (!p) { bad++; continue }
    const text = htmlToText(str(p['description']))
    take({
      company, role, link: url, apply: `${url}/apply`, country, location, posted, changed: posted, text,
      sponsors: known(saysSponsor(text)), fromAbroad: null, anywhere: false, mode: at['is_remote'] === true ? 'remote' : '', pay: '', facts: [], needs: [],
    })
  }
  if (read >= 3 && bad === read) throw new Error('the job pages changed')
}

const PORTALS: Record<C.PortalName, Portal> = {
  japan_dev: { label: 'Japan Dev', covers: 'Japan', work: 'tech only', read: japanDev },
  relocate_me: { label: 'Relocate.me', covers: 'the United Kingdom, Germany, the Netherlands, Japan, the United Arab Emirates and others', work: 'tech only', read: relocateMe },
  arbeitnow: { label: 'Arbeitnow', covers: 'Germany, the Netherlands, the United Kingdom and others in Europe', work: 'all fields', read: arbeitnow },
  agoda: { label: 'Agoda careers', covers: 'Thailand mostly, with some roles in Japan and Singapore', work: 'all fields', read: greenhouse('agoda', 'Agoda') },
  lineman_wongnai: { label: 'LINE MAN Wongnai careers', covers: 'Thailand', work: 'all fields', read: breezy('wongnai-media-co-ltd', 'LINE MAN Wongnai') },
}

// ---------------------------------------------------------------- the sweep

const today = (): string => strftime('%Y-%m-%d')
function fail(msg: string): never { process.stderr.write(`inputs.toml: ${msg}\n`); throw new Exit(2) }

const jdText = (label: string, j: Job): string => [
  `<!-- source: ${j.link}, read ${today()} -->`, `${j.role} at ${j.company}`, ...[
    ['Portal', label], ['Location', j.location], ['Work mode', j.mode], ['Posted', j.posted], ['Pay', j.pay && `${j.pay} a year`], ['Visa sponsorship, by the portal', j.sponsors],
    ['Applicants from abroad', j.fromAbroad === null ? '' : j.fromAbroad ? 'yes' : 'no'], ['Apply link', j.apply],
  ].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`), ...j.facts, '', j.text,
].join('\n') + '\n'

export async function sweep(dry: boolean, out: Out): Promise<number> {
  const conf = C.cfg(), b = conf.country_boards
  const S = process.env['JOBHUNT_SESSION']?.trim() ?? ''
  if (!dry && !S) { process.stderr.write('engine.ts country-boards sweep: error: needs --session S, or --dry-run\n'); return 2 }
  if (!b || !b.portals.length) { out('country_boards: no portal is named in country_boards.portals, so nothing was read\n'); if (!dry) sweepLine(S, 'country_boards', { status: 'ok', kept: '0', pages: '0', abroad: 'yes' }); return 0 }
  if (!b.terms.length) fail('country_boards.terms is empty')
  if (!conf.abroad) fail('country_boards needs the [abroad] table, which names the countries')
  const places = [...conf.abroad!.first, ...conf.abroad!.rotate].map((p) => canonical(p.name))
  // A run with abroad.week keeps only its own day's countries. Another day's job is not marked as judged, so its own night still finds it. `stated` 2027-01-01
  const now = new Set(placesOn(conf.abroad!, runStart(S)).map((p) => canonical(p.name)))
  const free = new Set(conf.abroad!.work_rights.map(canonical))

  // A page judged once is not read again until it changes or a setting that judges it does.
  const seenPath = join(C.LEDGER, 'country-boards-seen.json')
  const rules = sha12(JSON.stringify([RULES, b.terms, b.posted_within_days, places, [...free], conf.languages, conf.blocked_companies]))
  let seen: Record<string, string> = {}
  try { const d: unknown = JSON.parse(readFileSync(seenPath, 'utf8')); if (isDict(d) && d['rules'] === rules && isDict(d['pages'])) seen = d['pages'] as Record<string, string> } catch { /* none yet */ }
  const known = existsSync(C.PROSPECTS) ? readDicts(decodeStrict(readFileSync(C.PROSPECTS))).rows : []
  const links = new Set(known.map((r) => r['link'] ?? ''))
  const stale = Date.now() - conf.stale_days * 86_400_000
  const recent = new Set(known.filter((r) => r['status'] !== 'applied' && Date.parse(r['date_found'] ?? '') >= stale && r['company'] && r['role']).map((r) => keyOf(r['company']!, r['role']!)))
  const blocked = new Set(conf.blocked_companies.map((x) => x.toLowerCase()))
  const since = Date.now() - b.posted_within_days * 86_400_000

  type Kept = { portal: C.PortalName; job: Job; notes: string[] }
  const live: Kept[] = [], here = new Map<string, Kept>()
  const results: { portal: C.PortalName; seen: number; kept: number; error: string; why: Map<string, number> }[] = []
  // The portals are separate sites, so they are read side by side. Each gets an equal part of the request budget.
  const share = Math.max(1, Math.floor(b.max_requests_per_run / b.portals.length))
  await Promise.all(b.portals.map(async (name) => {
    const portal = PORTALS[name]
    let used = 0
    const fetchPage = (url: string): Promise<string> => { used++; return get(url) }
    const res = { portal: name, seen: 0, kept: 0, error: '', why: new Map<string, number>() }
    results.push(res)
    const left = (why: string): void => { res.why.set(why, (res.why.get(why) ?? 0) + 1) }
    const run: Run = {
      countryOf: (location) => { const c = countryOf(location, places); return now.has(c) ? c : '' },
      terms: titleMatcher(b.terms), since, room: () => used < share, fresh: (url, changed) => seen[url] !== changed && !links.has(url),
      list: fetchPage,
      page: async (url) => { try { return await fetchPage(url) } catch (e) { if (/HTTP (403|429)/u.test((e as Error).message)) throw e; left('page not read'); return null } },
    }
    const judge = (j: Job): string => {
      if (!j.company || !j.role || !/^https:/u.test(j.link)) return 'incomplete'
      if (!run.terms(j.role)) return 'title'
      if (!j.country) return 'place unknown'
      if (!places.includes(j.country)) return 'another country'
      if (Date.parse(j.changed || j.posted) < since) return 'old'
      if (blocked.has(j.company.toLowerCase())) return 'blocked company'
      if (!free.has(j.country) && !j.anywhere) {
        if (j.fromAbroad === false) return 'not from abroad'
        if (j.sponsors === 'no') return 'no sponsorship'
      }
      const written = mainLanguage(j.text)
      if (j.needs.some(([l, level]) => !allows(conf.languages, l, level)) || titleBlocked(j.role, conf.languages) || (written && !allows(conf.languages, written, 'business'))) return 'language'
      if (j.text.length < 200) return 'no description'
      const k = keyOf(j.company, j.role), first = here.get(k)
      if (first) { first.notes.push(`also on ${portal.label} ${j.link}`); return 'duplicate' }
      return recent.has(k) || check(j.company, j.role, j.link, null, null, { companySite: true }) ? 'duplicate' : ''
    }
    try {
      await portal.read(run, (j) => {
        res.seen++
        if (!now.has(j.country) && places.includes(j.country || countryOf(j.location, places))) { left('another night'); return }
        const why = judge(j)
        if (why) { left(why); seen[j.link] = j.changed; return }
        const notes = [`abroad search: ${j.country}`, `portal: ${portal.label}`, j.sponsors && `visa sponsorship: ${j.sponsors}`, ...j.needs.map(([l, v]) => `${l}: ${v}`),
          j.apply ? `apply link: ${j.apply.replace(/[;|]/gu, (c) => encodeURIComponent(c))}` : 'no apply link on the portal', sameTitleOpen(j.company, j.role, j.link) && C.SAME_TITLE_NOTE].filter((x): x is string => !!x)
        const row = { portal: name, job: j, notes }
        here.set(keyOf(j.company, j.role), row); live.push(row)
      })
    } catch (e) { res.error = (e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message.split('\n')[0]; out(`PORTAL FAILED ${name}: ${res.error}\n`) }
  }))

  // Newest change first, in turns across each portal's countries, so neither a busy portal nor a busy country takes every place. What is over the cap is read again next time.
  const queues = places.flatMap((c) => b.portals.map((p) => live.filter((x) => x.portal === p && x.job.country === c).sort((x, y) => y.job.changed.localeCompare(x.job.changed))))
  const kept: Kept[] = []
  while (kept.length < b.max_rows_per_run && queues.some((q) => q.length)) for (const q of queues) { const x = q.shift(); if (x && kept.length < b.max_rows_per_run) kept.push(x) }
  for (const x of kept) { seen[x.job.link] = x.job.changed; results.find((r) => r.portal === x.portal)!.kept++ }
  const over = live.length - kept.length
  for (const r of results) out(`${PORTALS[r.portal].label}: ${r.seen} read, ${r.kept} kept${[...r.why].map(([k, n]) => `, ${k} ${n}`).join('')}\n`)
  const summary = `country_boards: ${requestCount()} requests, ${kept.length} kept, ${over} over the row cap, ${results.filter((r) => r.error).length} portals failed\n`
  if (dry) {
    for (const { portal, job: j } of kept) out(`${PORTALS[portal].label} | ${j.changed} | ${j.company} | ${j.role} | ${j.location} | sponsors ${j.sponsors || '?'} | ${j.needs.map((n) => n.join(' ')).join(', ') || '-'} | ${j.apply ? new URL(j.apply).host : 'no apply link'}\n`)
    out(summary); return 0
  }
  mkdirSync(join(S, C.STAGE_DIR, 'sweep'), { recursive: true }); mkdirSync(C.ROLES, { recursive: true })
  for (const { portal, job: j } of kept) writeAtomic(join(C.ROLES, `cboard-${sha12(j.link)}.jd.md`), jdText(PORTALS[portal].label, j))
  const firing = strftime('%Y-%m-%d-%H')
  const rows = kept.map(({ portal, job: j, notes }) => ({
    source: 'country_boards', channel: 'external_ats', work_mode: j.mode, batch: PORTALS[portal].label, company: j.company, role: j.role, link: j.link, location: j.location,
    salary_band: j.pay, salary_period: j.pay ? 'year' : '', posted_at: j.posted, notes: notes.join('; '), drop_reason: null,
  }))
  writeAtomic(join(S, C.STAGE_DIR, 'sweep', `${firing}-country_boards-1.json`), JSON.stringify({ source: 'country_boards', firing, queries: b.portals, rows }, null, 1) + '\n')
  const cut = day(Date.now() - 120 * 86_400_000)
  writeAtomic(seenPath, JSON.stringify({ rules, at: isoSeconds(), pages: Object.fromEntries(Object.entries(seen).filter(([, c]) => c >= cut)) }, null, 1) + '\n')
  for (const r of results.filter((x) => !x.error)) sweepLine(S, 'country_boards', { query: r.portal, pages: '1', kept: String(r.kept) })
  sweepLine(S, 'country_boards', { abroad: 'yes' })
  sweepLine(S, 'country_boards', results.every((r) => r.error) ? { status: 'failed', reason: results.map((r) => `${r.portal}: ${r.error}`).join('; ').slice(0, 200) } : { status: 'ok' })
  out(summary)
  return 0
}

export async function main(argv: string[], out: Out = (s) => { process.stdout.write(s) }): Promise<number> {
  const usage = 'usage: engine.ts [--session S] country-boards sweep [--dry-run] | country-boards list\n'
  if (argv.includes('-h') || argv.includes('--help')) { out(usage); return 0 }
  if (argv[0] === 'list' && argv.length === 1) { for (const [k, p] of Object.entries(PORTALS)) out(`${k.padEnd(16)} ${p.label}: ${p.work}, covers ${p.covers}\n`); return 0 }
  if (argv[0] === 'sweep' && argv.slice(1).every((a) => a === '--dry-run')) return sweep(argv.length > 1, out)
  process.stderr.write(usage)
  return 2
}
