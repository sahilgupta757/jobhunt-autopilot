// The naukri and naukri_search lanes without the sweep-source and applier agents. For `naukri`, code reads the inbox and presses
// Apply or Not interested. For `naukri_search`, code searches Naukri's listings with the [search] terms and presses the job page's Apply.
// `sweep` and `search-sweep` are read-only. `apply` presses only with --press. `refresh` and `headline --set` write the profile's resume headline. One text `claude -p` call (answerQuestions) fills a questions panel.
// Selectors the runner does not name are guesses. Each is marked GUESS, so a first run that fails points at it.
import { cpus, tmpdir } from 'node:os'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright-core'
import * as C from '../constants.ts'
import { readDicts } from '../lib/csv.ts'
import { answerQuestions, bankNotice, ceilingAnswer, engine, PAY_LABEL, payValue, yesNoOnly, type Answer, type Field } from './ea-apply.ts'

const PROFILE = join(C.REPO, '.playwright/naukri')
const INBOX = 'https://www.naukri.com/mnjuser/inbox'
const CHIPS = ['Most relevant', 'Others']
const CARD = '[data-uniqueid]'

// shortcut: copied from ea-apply.ts, move to a shared module when a third script needs it
function launch(headless: boolean) {
  let executablePath: string | undefined
  if (process.platform === 'darwin' && process.arch === 'x64' && cpus()[0]?.model.startsWith('Apple')) {
    executablePath = join(tmpdir(), 'naukri-chrome-arm64.sh')
    writeFileSync(executablePath, '#!/bin/sh\nexec /usr/bin/arch -arm64 "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "$@"\n', { mode: 0o755 })
  }
  return chromium.launchPersistentContext(PROFILE, {
    ...(executablePath ? { executablePath } : { channel: 'chrome' }),
    headless,
    viewport: headless ? { width: 1400, height: 1000 } : null,
    // shortcut: pins Chrome 158's string to hide "HeadlessChrome", update it when Chrome updates.
    userAgent: headless ? `Mozilla/5.0 (${process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'Macintosh; Intel Mac OS X 10_15_7'}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36` : undefined,
    args: ['--disable-blink-features=AutomationControlled'],
  })
}

// shortcut: copied from ea-apply.ts, move to a shared module when a third script needs it
class Stop extends Error {
  outcome: string; extra: Partial<Res>
  constructor(msg: string, outcome = 'failed', extra: Partial<Res> = {}) { super(msg); this.outcome = outcome; this.extra = extra }
}
const settle = <T>(p: Promise<T>, ms: number): Promise<T | 'PENDING'> => Promise.race([p, new Promise<'PENDING'>((r) => setTimeout(() => r('PENDING'), ms))])
const ist = (offsetMs = 0) => new Date(Date.now() + 5.5 * 3600_000 + offsetMs).toISOString()
// the JD and card samples never keep an email address or a phone number
const scrub = (s: string) => s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email removed]').replace(/\+?\d[\d\s().-]{8,}\d/g, '[number removed]')

// ---- email asks ------------------------------------------------------------------------------------------------
// An invite or JD that asks for a resume or details by email. Always read from the raw text, before scrub removes the address.
const ADDR = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const okAddr = (a: string) => !/naukri\.com|naukimg|no-?reply/i.test(a)
const ASK_VERB = /\b(e-?mail|mail|send|share|forward|revert|reply)\b/i
const ASK_ITEM = /\b(resume|cv|profile|details|ctc|notice|experience)\b/i
// shortcut: a text with no usable address is never an ask, because nothing can be sent. Sentence split is by . ! ? and line breaks.
function mailAsk(text: string): { to: string; quotes: string[] } | null {
  const all = (text.match(ADDR) ?? []).filter(okAddr)
  if (!all.length) return null
  const lines = text.split('\n').map((l) => l.trim())
  const quotes: string[] = []
  let to = ''
  for (let i = 0; i < lines.length; i++) {
    for (const s of lines[i].split(/(?<=[.!?])\s+/)) {
      const adr = (s.match(ADDR) ?? []).filter(okAddr)
      if (!ASK_VERB.test(s) || !(ASK_ITEM.test(s) || adr.length)) continue
      quotes.push(s); to ||= adr[0] ?? ''
      if (/:$/.test(s)) for (let j = i + 1; j < lines.length && j <= i + 12 && lines[j] && lines[j].length < 120; j++) quotes.push(lines[j])
    }
  }
  return quotes.length ? { to: to || all[0], quotes: [...new Set(quotes)] } : null
}
let lastAsk: { to: string; quotes: string[] } | null = null

// Files one `email` finding for /retro unless the row id or link already has one in any session, or the outreach ledger holds the thread for this role.
// The ledger row id of an inbox link: the prospects row, else the applied row's role file. '' when there is none.
function ledgerId(link: string): string {
  try {
    const p = readDicts(readFileSync(C.PROSPECTS, 'utf8')).rows.find((x) => x['link'] === link)?.['id']
    if (p) return p
    const f = readDicts(readFileSync(C.APPLIED, 'utf8')).rows.find((x) => x['link'] === link)?.['role_file'] ?? ''
    return /(\d{4}-\d\d-\d\d-NK-\d+)/.exec(f)?.[1] ?? ''
  } catch { return '' }
}
// The date a ledger row was found, when the card shows none. '' when unknown.
function ledgerDate(link: string): string {
  try { return readDicts(readFileSync(C.PROSPECTS, 'utf8')).rows.find((x) => x['link'] === link)?.['date_found'] ?? '' } catch { return '' }
}
const tidy = (x: string) => x.replace(/\s+/g, ' ').trim()
// A Naukri company name arrives with its rating glued on, such as "Acme Systems3.7".
const unrate = (x: string) => tidy(x).replace(/(?<=[A-Za-z)])\d(?:\.\d)?$/, '')

function fileMailAsk(S: string, m0: { id: string; company: string; role: string; link: string; date: string }, ask: { to: string; quotes: string[] }, dry = false): string {
  const lid = /#[0-9a-f]{12}$/.test(m0.link) ? ledgerId(m0.link) : ''
  const m = { ...m0, id: lid || m0.id, company: unrate(m0.company), role: tidy(m0.role) }
  const noRow = !lid && /^NK-[0-9a-f]{12}$/.test(m.id) ? ' (no ledger row)' : ''
  for (const d of readdirSync(C.SESSIONS)) {
    let t = ''
    try { t = readFileSync(join(C.SESSIONS, d, 'notes.md'), 'utf8') } catch { continue }
    for (const x of t.matchAll(/<!-- finding (\{.*\}) -->/g)) {
      try { const j = JSON.parse(x[1]); if (j.kind === 'email' && (j.id === m.id || j.id === m0.id || j.proposed?.link === m.link)) return 'skipped: already filed in ' + d } catch { /* next */ }
    }
  }
  const oc = engine('outreach', 'check', '--thread', `email:${ask.to}`)
  if (oc.code === 2 && nrm(m.role) && nrm(oc.out).includes(nrm(m.role))) return 'skipped: already emailed for this role'
  const pay = ask.quotes.some((q) => /\b(ctc|salary|pay|notice|expected|current)\b/i.test(q))
  const proposed = {
    link: m.link,
    reason: `Naukri ${m.date || 'date unknown'}${noRow}, ${m.company}, ${m.role}: ${ask.quotes.map((q) => `"${q}"`).join(' ').slice(0, 600)}${pay ? ' /retro must fill the pay and notice details, which go only through the pay rule.' : ''}`,
    to: ask.to, subject: `${m.role} - application`,
    body: `Hello,\n\nThank you for your note about the ${m.role} role${m.company && !/^client not named/i.test(m.company) ? ' with ' + m.company : ''}. I have applied on Naukri and attach my resume.\n\nPlease tell me what else you need.\n\nBest regards`,
    attach_resume: true,
  }
  const f = { kind: 'email', stage: 'apply', id: m.id, summary: tidy(`${m.company} ${m.role} asks for a resume or details by email`).slice(0, 160), proposed }
  if (dry) { console.log('DRY-RUN would file: ' + JSON.stringify(f)); return 'dry' }
  const r = engine('--session', S, 'finding', 'add', '--json', JSON.stringify(f))
  return r.code === 0 ? 'filed' : 'error: finding add exited ' + r.code
}

// ---- walls -----------------------------------------------------------------------------------------------------

type Wall = 'security' | 'signedout'
let wallSeen: Wall | null = null
// GUESS: login host/path names, the captcha and OTP selectors and the block-page titles.
async function wall(p: Page): Promise<Wall | null> {
  const u = new URL(p.url())
  if (/login|register/i.test(u.hostname + u.pathname)) return 'signedout'
  const vis = async (sel: string) => { const l = p.locator(sel).first(); return (await l.count().catch(() => 0)) > 0 && (await l.isVisible().catch(() => false)) }
  if (await vis('iframe[src*="bframe"], iframe[src*="hcaptcha" i], iframe[title*="challenge" i]')) return 'security'
  if (await vis('input[autocomplete="one-time-code"], input[placeholder*="OTP" i]')) return 'security'
  const head = (await p.title().catch(() => '')) + ' ' + (await p.locator('h1, h2').allInnerTexts().catch(() => [])).join(' ').slice(0, 500)
  return /captcha|verify you.re human|security check|unusual activity|access denied|verification code/i.test(head) ? 'security' : null
}
async function checkWall(p: Page) {
  const w = await wall(p)
  if (!w) return
  wallSeen = w
  const path = new URL(p.url()).pathname
  throw new Stop(w === 'signedout' ? 'SIGNED OUT at ' + path : 'SECURITY STOP at ' + path, w === 'signedout' ? 'failed' : 'held')
}

// A backdrop, overlay or modal layer that sits over the inbox. It is closed, never answered.
const OVERLAY = /backdrop|overlay|modal/i

// Close whatever layer covers the page: Escape first, then a close control inside a dialog or an mc__ popup. It presses nothing else.
async function dismissOverlay(p: Page) {
  await p.keyboard.press('Escape').catch(() => {})
  await p.waitForTimeout(600)
  const x = p.locator('[role=dialog] [aria-label*="close" i], [role=dialog] [class*="close" i], [class*="mc__"] [aria-label*="close" i], [class*="mc__"] [class*="close" i], [class*="mc__"] [class*="cross" i]').locator('visible=true').first()
  if (await x.count().catch(() => 0)) await x.click({ timeout: 3000 }).catch(() => {})
  await p.waitForTimeout(600)
}

// A real mouse click at the control's centre, as ea-apply does. Returns after the click is sent or 10 s pass.
let clicks = 0
async function press(page: Page, el: Locator) {
  // Centre it: scrolled only into view, a control sits under the sticky site header and the click lands on the header (seen 5 Dec).
  let x = 0, y = 0
  for (let attempt = 0; ; attempt++) {
    await el.evaluate((e) => e.scrollIntoView({ block: 'center' }), undefined, { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(300)
    const b = await el.boundingBox({ timeout: 10_000 })
    if (!b) throw new Stop('control not visible')
    x = b.x + b.width / 2; y = b.y + b.height / 2
    const covered = await el.evaluate((e, [px, py]) => { const h = document.elementFromPoint(px, py); return h && (h === e || e.contains(h)) ? '' : (h ? h.tagName + '.' + String(h.className).slice(0, 40) : 'nothing') }, [x, y])
    if (!covered) break
    // Seen 7 Dec: an open menu or site popup (DIV.mc__backdrop--show) covered every card, and each drawer click failed.
    if (attempt === 0 && OVERLAY.test(covered)) { await dismissOverlay(page); continue }
    throw new Stop(`control covered by ${covered}`)
  }
  const sent = page.mouse.click(x, y)
  clicks++
  await settle(sent, 10_000)
  await checkWall(page)
}

// ---- inbox -----------------------------------------------------------------------------------------------------

// The runner's key snippet, as it stands. A card is answered when it holds an Applied tag (seen 5 Dec), a Not interested tag (GUESS) or the older You shared interest text. The key is the first 12 hex characters of SHA-256 of the invite id, computed in the page.
async function keysOf(p: Page): Promise<{ key: string; answered: boolean }[]> {
  const raw = await p.evaluate(async () => {
    const out: string[] = []
    for (const c of Array.from(document.querySelectorAll('[data-uniqueid]')) as HTMLElement[]) {
      const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(c.dataset['uniqueid']))
      out.push([...new Uint8Array(h)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('') + (c.innerText.includes('You shared interest') || Array.from(c.querySelectorAll('.tag')).some((t) => /^(Applied|Not interested)$/i.test((t as HTMLElement).innerText.trim())) ? ' answered' : ''))
    }
    return JSON.stringify(out)
  })
  return (JSON.parse(raw) as string[]).map((s) => ({ key: s.slice(0, 12), answered: s.endsWith(' answered') }))
}

// Switching chips resets the list to 20, so each chip is scrolled again. GUESS: the chip is plain text, and an inner scroller is reached by scrolling the last card into view.
async function openChip(p: Page, chip: string): Promise<boolean> {
  const el = p.getByText(chip, { exact: true }).first()
  const found = (await el.count()) > 0
  if (found) { await press(p, el); await p.waitForTimeout(2000) }
  // Seen 5 Dec: the page shows its total as "All (27)". Scroll until the list reaches it, and stop early only after 9 quiet seconds.
  const total = Number(/\bAll\s*\((\d+)\)/.exec(await p.locator('body').innerText().catch(() => ''))?.[1] ?? 0)
  let last = -1, same = 0
  for (let i = 0; i < 80 && same < (total ? 6 : 3); i++) {
    const n = await p.locator(CARD).count()
    if (total && n >= total) break
    same = n === last ? same + 1 : 0
    last = n
    await p.evaluate(() => { const c = document.querySelectorAll('[data-uniqueid]'); c[c.length - 1]?.scrollIntoView({ block: 'end' }); window.scrollTo(0, document.body.scrollHeight) })
    await p.waitForTimeout(1500)
  }
  return found
}

async function gotoInbox(p: Page) {
  await p.goto(INBOX, { waitUntil: 'domcontentloaded' })
  await checkWall(p)
  if (!/^\/mnjuser\/inbox/.test(new URL(p.url()).pathname)) { wallSeen = 'signedout'; throw new Stop('SIGNED OUT: the inbox redirected to ' + new URL(p.url()).pathname) }
  await p.locator(CARD).first().waitFor({ timeout: 30_000 }).catch(async () => { await checkWall(p); throw new Stop(`no card matched ${CARD} (empty inbox or a changed page)`) })
}

type Card = { title: string; company: string; location: string; pay: string; exp: string; age: string; agency: string; hiringFor: string; lines: string[] }
// GUESS: the class fragments title, comp and loc. Everything else is read from the card's text lines.
async function readCard(p: Page, n: number): Promise<Card> {
  const r = await p.evaluate((i) => {
    const c = document.querySelectorAll('[data-uniqueid]')[i] as HTMLElement
    const q = (s: string) => (c.querySelector(s) as HTMLElement | null)?.innerText.trim() ?? ''
    return { lines: c.innerText.split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean), title: q('[class*="title" i]'), company: q('.comp-name') || q('[class*="comp" i]'), location: q('[class*="loc" i]'), date: q('.date-time-wrap'), salary: q('.salary') }
  }, n)
  const text = r.lines.join('\n')
  const m = (re: RegExp) => re.exec(text)?.[1]?.trim() ?? ''
  const ageRe = /(\d+\+?\s*(?:min\w*|h\w*|d\w*|w\w*|mo\w*)\s*ago|today|yesterday|just now|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b)/i
  // Seen 25 Nov: [Hiring for, <client>, Posted by <agency>, <age>, <title>, <location>, <pay>, <skills>, <years>].
  // 2 Dec: the card holds no date. [company, recruiter initials, name, message, You shared interest, title, location, pay, skills, years].
  const a = r.lines.findIndex((x) => ageRe.test(x) || /^you shared interest$/i.test(x))
  const hf = r.lines.findIndex((x) => /^hiring for$/i.test(x))
  return {
    title: tidy((a >= 0 ? r.lines[a + 1] : '') || r.title || r.lines[0] || ''), company: unrate(r.lines[0] || r.company),
    location: (a >= 0 ? r.lines[a + 2] : '') || r.location,
    // Seen 5 Dec: pay sits in its own .salary span on the same line as the years, so the line pattern misses it.
    pay: r.salary || m(/^(not disclosed|[\d.]+\s*[kl]?\s*-\s*[\d.]+\s*(?:lacs?|lpa|cr|[kl])\b.*)$/im), exp: m(/(\d+\s*-\s*\d+\s*(?:yrs?|years?))/i),
    age: r.lines.filter((x) => x.length < 40).map((x) => ageRe.exec(x)?.[1]).find(Boolean) || r.date || '', agency: unrate(m(/posted by\s+(.+)/i)), hiringFor: unrate(hf >= 0 ? r.lines[hf + 1] ?? '' : m(/hiring for\s+(.+)/i)), lines: r.lines,
  }
}

function postedAt(age: string): string {
  // Seen 5 Dec: the card shows a plain date such as "3 Dec". It is this year's unless that is still ahead.
  const dm = /^(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*$/i.exec(age.trim())
  if (dm) {
    const today = ist().slice(0, 10), mon = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(dm[2].toLowerCase()) / 3 + 1
    let y = Number(today.slice(0, 4))
    const d = (yy: number) => `${yy}-${String(mon).padStart(2, '0')}-${dm[1].padStart(2, '0')}`
    if (d(y) > today) y--
    return d(y)
  }
  const m = /(\d+)\+?\s*(min|h|d|w|mo)/i.exec(age)
  if (!m) return /today|just now/i.test(age) ? ist().slice(0, 10) : /yesterday/i.test(age) ? ist(-86_400_000).slice(0, 10) : ''
  const n = Number(m[1]), u = m[2].toLowerCase()
  if (u === 'min' || u === 'h') return ist(-n * (u === 'h' ? 3_600_000 : 60_000)).slice(0, 16)
  return ist(-n * 86_400_000 * (u === 'w' ? 7 : u === 'mo' ? 30 : 1)).slice(0, 10)
}

// Bring card n into view and click its title. The drawer is the nearest ancestor of its Not interested (or Apply) control that holds
// no card, which is tagged data-nk-drawer. GUESS: that shape, and the title selector. Returns the drawer text.
async function openDrawer(p: Page, n: number, o: { applied?: boolean } = {}): Promise<{ drawer: Locator; text: string }> {
  const card = p.locator(CARD).nth(n)
  await card.scrollIntoViewIfNeeded({ timeout: 10_000 })
  const title = card.locator('[class*="title" i]').first()
  const want = (await title.count()) ? (await title.innerText()).replace(/\s+/g, ' ').trim() : ''
  await press(p, (await title.count()) ? title : card)
  // the backfill also opens answered cards, whose drawer shows Applied
  const re = o.applied ? /^(not interested|apply|applied)$/i : /^(not interested|apply)$/i
  const ctl = o.applied ? p.getByRole('button', { name: re }).or(p.getByText(re)).filter({ visible: true }).first()
    : p.getByRole('button', { name: /^(not interested|apply)$/i }).or(p.getByText(/^(Not interested|Apply)$/)).first()
  await ctl.waitFor({ timeout: 10_000 }).catch(() => { throw new Stop('the drawer did not open') })
  await ctl.evaluate((el) => {
    document.querySelectorAll('[data-nk-drawer]').forEach((x) => x.removeAttribute('data-nk-drawer'))
    let a = el as HTMLElement
    while (a.parentElement && a.parentElement !== document.body && !a.parentElement.querySelector('[data-uniqueid]')) a = a.parentElement
    a.setAttribute('data-nk-drawer', '1')
  })
  const drawer = p.locator('[data-nk-drawer]').first()
  // The pane sits beside the list and updates in place, so it can still hold the previous card. Read it once it names this card.
  let text = ''
  for (let w = 0; w < 20; w++) {
    text = await drawer.innerText().catch(() => '')
    if (!want || text.replace(/\s+/g, ' ').includes(want)) return { drawer, text }
    await p.waitForTimeout(500)
  }
  throw new Stop('the drawer did not show the clicked card')
}

// GUESS: a close control labelled close, else Escape.
async function closeDrawer(p: Page, drawer: Locator) {
  const x = drawer.locator('[aria-label*="close" i], [class*="close" i]').first()
  if (await x.count().catch(() => 0)) await press(p, x).catch(() => {})
  else await p.keyboard.press('Escape')
  await p.waitForTimeout(500)
}

const answeredNow = async (p: Page, key: string) => (await keysOf(p)).find((k) => k.key === key)?.answered ?? false

// The inbox total from its "All (N)" chip, or 0 when the page does not show one.
const inboxTotal = async (p: Page) => Number(/\bAll\s*\((\d+)\)/.exec(await p.locator('body').innerText().catch(() => ''))?.[1] ?? 0)

// The Not interested reason chip that fits the triage reason. Seen 7 Dec: Job role, Salary, Location, Company, Key skills, Other.
function reasonChip(triage: string): string {
  const t = triage.toLowerCase()
  if (/\b(pay|salary|band|ctc|lpa|floor|compensation)\b/.test(t)) return 'Salary'
  if (/\b(location|relocat\w*|onsite|on-site|office|city|commute)\b/.test(t)) return 'Location'
  if (/\b(stack|skills?|language|java|\.net|php|sap|frontend|front-end|mobile)\b/.test(t)) return 'Key skills'
  if (/\b(company|employer|agency|consultancy|staffing)\b/.test(t)) return 'Company'
  return 'Job role'
}

// ---- login -----------------------------------------------------------------------------------------------------

// One window, headed. The candidate types their own credentials and closes the window when signed in. The script types nothing.
async function login(): Promise<number> {
  const ctx = await launch(false)
  const page = ctx.pages()[0] ?? (await ctx.newPage())
  await page.goto('https://www.naukri.com/nlogin/login')
  console.log('Sign in in the Chrome window, then close the window. Waiting up to 10 minutes.')
  // On macOS closing the last window leaves Chrome running, so the context never closes. Finish when every page is closed too.
  const allClosed = new Promise<void>((r) => {
    const watch = (pg: Page) => pg.on('close', () => { if (ctx.pages().length === 0) r() })
    ctx.pages().forEach(watch)
    ctx.on('page', watch)
    ctx.on('close', () => r())
  })
  const closed = await settle(allClosed, 600_000)
  if (closed !== 'PENDING') await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 15_000))]) // flush the saved session to disk
  if (closed === 'PENDING') await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 15_000))])
  console.log(closed === 'PENDING' ? 'Timed out. The window was closed.' : 'Window closed. Run sweep to check the session.')
  return closed === 'PENDING' ? 1 : 0
}

// ---- sweep -----------------------------------------------------------------------------------------------------

const sweepAsks: { company: string; role: string; link: string; date: string; ask: { to: string; quotes: string[] } }[] = []
// `out` holds the sweep JSON and the summary. The JD files go to `jdDir`, which the matcher reads. `hunt-sweep` passes the ledger's roles folder.
async function sweep(out: string, jdDir = out): Promise<number> {
  mkdirSync(out, { recursive: true }); mkdirSync(jdDir, { recursive: true })
  const t0 = Date.now()
  const stats = { cards_seen: 0, answered: 0, unanswered: 0, kept: 0, spent: 0, no_jd: 0 }
  const diag: { chips_found: string[]; card_sample: string[][]; drawer_chars: number[]; drawer_errors: string[] } = { chips_found: [], card_sample: [], drawer_chars: [], drawer_errors: [] }
  const rows: Record<string, unknown>[] = []
  const seen = new Set<string>()
  const firing = ist().slice(0, 13).replace('T', '-')
  const ctx = await launch(true)
  let closing = false
  const close = async () => { if (closing) return; closing = true; await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 15_000))]) }
  const done = (status: string, reason: string) => {
    writeFileSync(join(out, 'naukri-sweep-summary.json'), JSON.stringify({ status, reason, firing, seconds: +((Date.now() - t0) / 1000).toFixed(1), ...stats, diag }, null, 1) + '\n')
    console.log(`${status}${reason ? ': ' + reason : ''}. cards seen ${stats.cards_seen}, answered ${stats.answered}, unanswered ${stats.unanswered}, kept ${stats.kept}, spent ${stats.spent}, without JD ${stats.no_jd}`)
  }
  const overall = setTimeout(async () => { done('failed', 'overall timeout'); await close(); process.exit(3) }, 1_500_000)
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage())
    await gotoInbox(page)
    for (const [ci, chip] of CHIPS.entries()) {
      // the first chip is the page's default list, so it is read even when its label is not found
      if (!(await openChip(page, chip)) && ci > 0) continue
      diag.chips_found.push(chip)
      const keys = await keysOf(page)
      for (const [n, k] of keys.entries()) {
        if (seen.has(k.key)) continue
        seen.add(k.key); stats.cards_seen++
        // answered and spent invites are still opened, because their JD may ask for an email that nobody has sent
        const askOf = async (c: Card, company: string, link: string) => {
          try { const d = await openDrawer(page, n, { applied: true }); const ask = mailAsk(d.text); await closeDrawer(page, d.drawer); if (ask) sweepAsks.push({ company, role: c.title, link, date: postedAt(c.age).slice(0, 10), ask }) } catch (e) { if (e instanceof Stop && /SECURITY|SIGNED/.test(e.message)) throw e }
        }
        const c = await readCard(page, n)
        const hidden = !c.company || /^hiring for/i.test(c.company) || !!c.hiringFor
        const company = hidden ? `Client not named (${c.agency || 'agency'})` : c.company
        const link = `${INBOX}#${k.key}`
        if (k.answered) { stats.answered++; await askOf(c, company, link); continue }
        stats.unanswered++
        if (diag.card_sample.length < 2) diag.card_sample.push(c.lines.map(scrub))
        if (engine('dedupe', 'check', company, c.title, link).code === 2) { stats.spent++; await askOf(c, company, link); continue }
        let jd = ''
        try {
          const d = await openDrawer(page, n)
          jd = d.text; diag.drawer_chars.push(jd.length)
          await closeDrawer(page, d.drawer)
        } catch (e) { if (e instanceof Stop && /SECURITY|SIGNED/.test(e.message)) throw e; diag.drawer_errors.push(`card ${n}: ${(e as Error).message.split('\n')[0].slice(0, 160)}`) }
        const jask = mailAsk(jd) // read from the raw text, before scrub removes the address
        if (jd) writeFileSync(join(jdDir, `naukri-${k.key}.jd.md`), `<!-- source: ${link}, read ${ist().slice(0, 10)}${jask ? `, email ask to ${jask.to}` : ''} -->\n${scrub(jd)}\n`)
        else stats.no_jd++
        const notes = [c.exp && `experience ${c.exp}`, c.agency && 'posted by an agency', !jd && 'JD not read'].filter(Boolean).join('; ')
        rows.push({
          source: 'naukri', channel: 'direct', company, role: c.title, location: c.location, link, drop_reason: null,
          salary_band: /not disclosed/i.test(c.pay) ? '' : c.pay, salary_period: c.pay && !/not disclosed/i.test(c.pay) ? 'year' : '',
          posted_at: postedAt(c.age), notes,
        })
        stats.kept++
      }
    }
    if (!stats.cards_seen) throw new Stop('no cards read from either chip')
    writeFileSync(join(out, `${firing}-naukri-1.json`), JSON.stringify({ source: 'naukri', firing, queries: CHIPS, rows }, null, 1) + '\n')
    done('ok', '')
    return 0
  } catch (e) {
    const reason = e instanceof Stop ? e.message : 'ERROR: ' + (e as Error).message.split('\n')[0]
    done('failed', reason)
    if (wallSeen && jdDir === out) console.log(`Record it: node process/engine.ts --session <S> session sweep naukri status=failed reason="login wall"`)
    return wallSeen === 'security' ? 4 : wallSeen === 'signedout' ? 5 : 1
  } finally { clearTimeout(overall); await close() }
}

// ---- search sweep ----------------------------------------------------------------------------------------------

// The naukri_search lane: roles found by Naukri's own search, not invites. Its rows carry source naukri_search and id prefix NS,
// and they meet the decision table like any role. The design follows master's naukri-search runner. `ours` 2026-12-13
export const SEARCH = 'naukri_search'
const SEARCH_BUDGET_MS = 350_000 // the parent's Bash call has 480 s, so the sweep stops reading new job pages at 350 s and writes what it has
const SEARCH_LITTLE = 10 // under this many new jobs from the primaries adds the rotation, as the hirist lane does
// About half the jobs a search returns survive the filters (13 Dec dry run: 59 seen, 30 kept), so the rotation also runs when the
// primaries return fewer than twice naukri_search.min_rows_per_run. `stated` 2026-12-13
const JOB_AGES = [1, 3, 7, 15, 30] // GUESS: the values Naukri's freshness filter offers. A posted_within_days value is rounded up to one of them.

// The [naukri_search] keys. The table is optional, so an older profile runs the lane on these defaults. Each value must be an integer of 1 or more.
export const SEARCH_DEFAULTS = { max_rows_per_run: 40, min_rows_per_run: 5, max_queries_per_run: 8, posted_within_days: 3 } as const
type SearchInputs = { max_rows_per_run: number; min_rows_per_run: number; max_queries_per_run: number; posted_within_days: number; locations: string[]; skip_title_words: string[]; skip_title_unless: string[] }
export function searchInputs(): SearchInputs {
  const t = C.load()['naukri_search'] as Record<string, unknown> | undefined
  const out: SearchInputs = { ...SEARCH_DEFAULTS, locations: [], skip_title_words: [], skip_title_unless: [] }
  if (!t || typeof t !== 'object' || Array.isArray(t)) return out
  for (const k of Object.keys(SEARCH_DEFAULTS) as (keyof typeof SEARCH_DEFAULTS)[]) {
    if (t[k] === undefined) continue
    const v = t[k]
    if (!(typeof v === 'number' && Number.isInteger(v) && v >= 1)) throw new Error(`inputs.toml: key naukri_search.${k} must be an integer of 1 or more`)
    out[k] = v
  }
  if (t['locations'] !== undefined) {
    if (!(Array.isArray(t['locations']) && t['locations'].every((x) => typeof x === 'string'))) throw new Error('inputs.toml: key naukri_search.locations must be a list of strings')
    out.locations = (t['locations'] as string[]).map((x) => x.trim()).filter(Boolean)
  }
  for (const k of ['skip_title_words', 'skip_title_unless'] as const) {
    const v = t[k]
    if (v === undefined) continue
    if (!(Array.isArray(v) && v.every((x) => typeof x === 'string'))) throw new Error(`inputs.toml: key naukri_search.${k} must be a list of strings`)
    out[k] = (v as string[]).map((x) => x.trim()).filter(Boolean)
  }
  return out
}

// A title is skipped when it holds a skip_title_words entry and no skip_title_unless entry. Each entry matches whole words in any
// case, so "java" does not match "JavaScript", and the space in an entry also matches a hyphen or nothing. `stated` 2026-12-28
function titleSkipped(title: string, si: SearchInputs): boolean {
  const has = (words: string[]) => words.some((w) => new RegExp(`(?<![a-z0-9])${w.split(/\s+/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]*')}(?![a-z0-9])`, 'i').test(title))
  return has(si.skip_title_words) && !has(si.skip_title_unless)
}

// GUESS for the location part: Naukri's own search writes `<words>-jobs-in-<city>` and `&l=<cities>`. Without locations the search is all of India.
// GUESS: page N of a search is `<words>-jobs-N`, as Naukri's own pager writes it. `ours` 2026-12-13
// `place` is one [abroad] place, and it takes the place of naukri_search.locations.
function searchUrl(term: string, si: SearchInputs, pg = 1, place = ''): string {
  const locs = place ? [place] : si.locations
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const age = JOB_AGES.find((a) => a >= si.posted_within_days) ?? JOB_AGES[JOB_AGES.length - 1]
  const loc = (locs.length ? `-in-${slug(locs[0])}` : '') + (pg > 1 ? `-${pg}` : '')
  return `https://www.naukri.com/${slug(term)}-jobs${loc}?k=${encodeURIComponent(term)}${locs.length ? `&l=${encodeURIComponent(locs.join(', '))}` : ''}&jobAge=${age}`
}

// The [abroad] places in this run's order: the first ones, then the rotating ones, which start one place later each day, as li-harvest.ts does.
function abroadPlaces(a: C.Abroad): C.AbroadPlace[] {
  const by = a.rotate.length ? Math.floor((Date.now() + 5.5 * 3600_000) / 86400e3) % a.rotate.length : 0
  return [...a.first, ...a.rotate.slice(by), ...a.rotate.slice(0, by)]
}
// Naukri may answer a place it does not know with jobs in India, so an abroad row must name the place or one of its cities.
const PLACE_WORDS: Record<string, RegExp> = {
  'Japan': /japan|tokyo|osaka|kyoto|yokohama|fukuoka|nagoya/i, 'United Arab Emirates': /emirates|\buae\b|dubai|abu dhabi|sharjah|ajman/i,
  'Germany': /german|berlin|munich|hamburg|frankfurt|cologne|stuttgart/i, 'Netherlands': /netherlands|holland|amsterdam|rotterdam|utrecht|eindhoven|the hague/i,
  'Ireland': /ireland|dublin|cork|galway/i, 'United Kingdom': /united kingdom|\buk\b|england|scotland|london|manchester|edinburgh|birmingham/i,
  'Australia': /australia|sydney|melbourne|brisbane|perth|canberra|adelaide/i, 'New Zealand': /new zealand|auckland|wellington|christchurch/i, 'Singapore': /singapore/i,
}
const inPlace = (location: string, place: string): boolean => (PLACE_WORDS[place] ?? new RegExp(place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')).test(location)

// A job link with no query string: www.naukri.com/job-listings-<slug>-<job id>.
const jobIdOf = (link: string) => /^https:\/\/www\.naukri\.com\/job-listings-[^?#]*?-(\d+)(?:[?#]|$)/.exec(link)?.[1] ?? ''
const jobLink = (jdURL: string) => (/^https?:/.test(jdURL) ? jdURL : `https://www.naukri.com${jdURL.startsWith('/') ? '' : '/'}${jdURL}`).replace(/[?#].*$/, '')

const htmlText = (h: string) => h.replace(/<\/(p|div|li|ul|ol|h\d|tr)>|<br\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '- ').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
  .split('\n').map((x) => x.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()

type JobPage = { jd: string; title: string; company: string; location: string; closed: boolean; offsite: boolean; miss: string }

// Opens one job page. The JD comes from the page's own /jobapi/v4/job/ reply when one is caught, else from the rendered JD block.
// GUESS: the reply's jobDetails shape and the JD block's class fragment, which master's runner names as `_jd__`. `artefact` 2026-12-02
async function readJobPage(p: Page, link: string): Promise<JobPage> {
  const j: JobPage = { jd: '', title: '', company: '', location: '', closed: false, offsite: false, miss: '' }
  const onResp = async (r: import('playwright-core').Response) => {
    if (!/\/jobapi\/v\d+\/job\//.test(r.url())) return
    try {
      const d = ((await r.json()) as { jobDetails?: Record<string, unknown> }).jobDetails
      if (!d) return
      if (typeof d['description'] === 'string' && d['description'].length > 80) j.jd ||= htmlText(d['description'])
      j.title ||= String(d['title'] ?? ''); j.company ||= String((d['companyDetail'] as Record<string, unknown> | undefined)?.['name'] ?? '')
      const locs = d['locations'] as { label?: string }[] | undefined
      if (Array.isArray(locs)) j.location ||= locs.map((x) => x?.label ?? '').filter(Boolean).join(', ')
      if (d['applyRedirectUrl'] || d['companyApplyUrl']) j.offsite = true
    } catch { /* not JSON */ }
  }
  p.on('response', onResp)
  try {
    await p.goto(link, { waitUntil: 'domcontentloaded' })
    await checkWall(p)
    await p.waitForFunction(() => document.body.innerText.length > 1500 || /job description|this job is no longer|expired/i.test(document.body.innerText), undefined, { timeout: 20_000 }).catch(() => {})
    await p.waitForTimeout(1200)
    const text = await p.locator('body').innerText().catch(() => '')
    j.closed = /this job is no longer available|job (has )?expired|no longer accepting applications/i.test(text)
    if (!j.jd) {
      for (const sel of ['[class*="_jd__"]', '[class*="job-desc"]', 'section[class*="JD"]', '.dang-inner-html']) {
        const t = await p.locator(sel).first().innerText({ timeout: 2000 }).catch(() => '')
        if (t.trim().length > 80) { j.jd = t.trim(); break }
      }
    }
    if (!j.title) j.title = (await p.locator('h1').first().innerText({ timeout: 2000 }).catch(() => '')).trim()
    j.offsite ||= await p.getByRole('button', { name: /apply on company site/i }).count().catch(() => 0) > 0
    if (!j.jd) j.miss = scrub(text.slice(0, 600))
  } finally { p.off('response', onResp) }
  return j
}

// The search lane's harvest. Reads Naukri's own /jobapi/v3/search replies, which the results page fetches, so no card markup is parsed.
// A job whose Apply goes to the company's site is left out: this lane applies through Naukri's own Apply only. `out` holds the sweep JSON
// and the summary, and the JD files go to `jdDir`, which the matcher reads. `hunt-sweep` passes the ledger's roles folder.
// `wide` widens one run and never the profile's keys: days replaces posted_within_days, held to budgets.apply_posted_within_days, and page
// reads that results page of every term. The scheduled runs pass neither. `ours` 2026-12-23
// `abroad` searches the [abroad] places with the [abroad] queries, for `/hunt --abroad`. `stated` 2026-12-28
type Wide = { days?: number; page?: number; abroad?: C.Abroad }
async function searchSweep(out: string, jdDir = out, wide: Wide = {}): Promise<number> {
  mkdirSync(out, { recursive: true }); mkdirSync(jdDir, { recursive: true })
  const t0 = Date.now()
  const over = () => Date.now() - t0 > SEARCH_BUDGET_MS
  const si = searchInputs()
  if (wide.days) si.posted_within_days = Math.min(wide.days, C.cfg().budgets['apply_posted_within_days'] || wide.days)
  if (wide.abroad) si.posted_within_days = C.cfg().budgets['apply_posted_within_days'] || 7 // few jobs abroad reach Naukri, and a known one is skipped before its page is read
  const cap = wide.abroad ? Math.min(si.max_rows_per_run, wide.abroad.keep_per_run) : si.max_rows_per_run
  const stats = { jobs_seen: 0, elsewhere: 0, stale: 0, offsite: 0, title_skipped: 0, in_ledger: 0, spent: 0, city_copies: 0, closed: 0, no_jd: 0, kept: 0, capped: 0, truncated: false }
  const perQuery: { q: string; pages: number; kept: number; found: number }[] = []
  const diag: { search_replies: number; jd_chars: number[]; miss_sample: string[]; urls: string[] } = { search_replies: 0, jd_chars: [], miss_sample: [], urls: [] }
  const rows: Record<string, unknown>[] = []
  const jobs = new Map<string, Record<string, any>>()
  const firing = ist().slice(0, 13).replace('T', '-')
  const conf = C.cfg()
  // A link already in the queue is skipped before its page is read: ingest would skip it anyway, and a JD read costs seconds.
  const known = new Set<string>(existsSync(C.PROSPECTS) ? readDicts(readFileSync(C.PROSPECTS, 'utf8')).rows.map((r) => jobIdOf(r['link'] ?? '')).filter(Boolean) : [])
  const ctx = await launch(true)
  let closing = false
  const close = async () => { if (closing) return; closing = true; await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 15_000))]) }
  const done = (status: string, reason: string) => {
    writeFileSync(join(out, 'naukri-search-sweep-summary.json'), JSON.stringify({ status, reason, firing, seconds: +((Date.now() - t0) / 1000).toFixed(1), ...stats, perQuery, diag }, null, 1) + '\n')
    console.log(`${status}${reason ? ': ' + reason : ''}. jobs seen ${stats.jobs_seen}, company-site apply ${stats.offsite}, skipped by title ${stats.title_skipped}, ${wide.abroad ? `outside the places searched ${stats.elsewhere}, ` : ''}already in the ledger ${stats.in_ledger}, spent ${stats.spent}, closed ${stats.closed}, without JD ${stats.no_jd}, city copies ${stats.city_copies}, kept ${stats.kept}${stats.capped ? `, ${stats.capped} left for the next sweep by the row cap` : ''}${stats.truncated ? ', stopped at the time budget' : ''}`)
  }
  const overall = setTimeout(async () => { done('failed', 'overall timeout'); await close(); process.exit(3) }, 460_000)
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage())
    let collecting = true, current = '', currentPlace = ''
    page.on('response', async (r) => {
      if (!collecting || !r.url().includes('/jobapi/v3/search')) return
      const q = current, at = currentPlace
      try { diag.search_replies++; for (const d of ((await r.json()) as { jobDetails?: Record<string, any>[] }).jobDetails ?? []) if (d?.jobId && !jobs.has(String(d.jobId))) jobs.set(String(d.jobId), { ...d, _query: q, _place: at }) } catch { /* not JSON */ }
    })
    let queries = 0
    const runQuery = async (q: string, pg = 1, place = '') => {
      if (queries >= si.max_queries_per_run || over()) return
      queries++
      const before = jobs.size
      current = place ? `${q} in ${place}` : q; currentPlace = place
      const url = searchUrl(q, si, pg, place)
      if (diag.urls.length < 3) diag.urls.push(url)
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      await checkWall(page)
      await page.waitForTimeout(4000)
      // the results page is one page of 20; scrolling to the foot lets it fetch no more, so one reply per query is expected
      await page.mouse.move(700, 500)
      for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 2500); await page.waitForTimeout(1200) }
      perQuery.push({ q: current, pages: pg, kept: 0, found: jobs.size - before })
    }
    const clean = (q: string) => q.replace(/"/g, '').trim()
    const all = [...conf.search_primary, ...conf.search_rotation].map(clean).filter(Boolean)
    if (wide.abroad) { for (const place of abroadPlaces(wide.abroad)) for (const q of wide.abroad.queries) await runQuery(clean(q), 1, place.name) }
    else if (wide.page) for (const q of all) await runQuery(q, wide.page)
    else for (const q of conf.search_primary.map(clean).filter(Boolean)) await runQuery(q)
    // Count only jobs inside the freshness window: on 13 Dec, 119 of 156 primary results were older than 2 days, which a raw
    // count hid. `ours` 2026-12-13
    const fresh = (): number => [...jobs.values()].filter((d) => { const c = Number(d.createdDate ?? 0); return !(c > 1e11 && Date.now() - c > si.posted_within_days * 86_400_000) }).length
    const home = !wide.page && !wide.abroad
    if (home && fresh() < Math.max(SEARCH_LITTLE, 2 * si.min_rows_per_run)) for (const q of conf.search_rotation.map(clean).filter(Boolean)) await runQuery(q)
    // Still short of fresh jobs after every term: read page 2 of each term, primaries first, within max_queries_per_run. `stated` 2026-12-13
    if (home && fresh() < 2 * si.min_rows_per_run) for (const q of [...conf.search_primary, ...conf.search_rotation].map(clean).filter(Boolean)) { if (fresh() >= 2 * si.min_rows_per_run) break; await runQuery(q, 2) }
    collecting = false
    if (!diag.search_replies) throw new Stop('no /jobapi/v3/search reply caught from any query (a changed page)')
    // newest first, so the row cap keeps the freshest roles, as the Easy Apply window's reason says
    const list = [...jobs.values()].sort((a, b) => Number(b.createdDate ?? 0) - Number(a.createdDate ?? 0))
    // An employer often posts one opening once per city, each with its own job id, the same title, the same experience band and
    // the same JD (seen 13 Dec: one firm's role posted for 15 cities). Such copies are one row: the newest is kept and the other
    // cities go into its notes, so the copies neither fill the row cap nor cost a JD read. A different band is a different opening.
    // `ours` 2026-12-13
    const copies = new Map<string, Record<string, unknown> | null>()
    for (const d of list) {
      stats.jobs_seen++
      // The staleness cut comes first, before any other check or page read. Naukri's jobAge filter is a guess and rounds up
      // (2 days asks for 3), so a job whose createdDate is older than posted_within_days is left out here. `stated` 2026-12-13
      const created = Number(d.createdDate ?? 0)
      if (created > 1e11 && Date.now() - created > si.posted_within_days * 86_400_000) { stats.stale++; continue }
      if (wide.abroad && !inPlace(String((d.placeholders ?? []).find((x: { type?: string }) => x?.type === 'location')?.label ?? ''), String(d._place))) { stats.elsewhere++; continue }
      if (d.companyApplyJob) { stats.offsite++; continue }
      if (titleSkipped(String(d.title ?? ''), si)) { stats.title_skipped++; continue }
      const link = jobLink(String(d.jdURL ?? ''))
      const id = jobIdOf(link) || String(d.jobId)
      if (!jobIdOf(link)) continue
      const company = String(d.companyName ?? '').trim() || 'Client not named (Naukri)'
      const role = String(d.title ?? '').trim()
      const ph = (t: string): string => String((d.placeholders ?? []).find((x: { type?: string }) => x?.type === t)?.label ?? '').trim()
      const copyKey = `${nrm(company)}|${nrm(role)}|${nrm(ph('experience'))}`
      if (copies.has(copyKey)) {
        stats.city_copies++
        const kept = copies.get(copyKey)
        if (kept && ph('location')) { const other = (kept['_cities'] as string[]); if (!other.includes(ph('location'))) other.push(ph('location')) }
        continue
      }
      if (known.has(id)) { stats.in_ledger++; copies.set(copyKey, null); continue }
      if (engine('dedupe', 'check', company, role, link).code === 2) { stats.spent++; copies.set(copyKey, null); continue }
      if (rows.length >= cap) { stats.capped++; continue }
      if (over()) { stats.truncated = true; stats.capped++; continue }
      const j = await readJobPage(page, link)
      if (j.closed) { stats.closed++; continue }
      if (j.offsite) { stats.offsite++; continue }
      // A row without its JD file would send the matcher to a browser, so it is left for the next sweep, which reads it again.
      if (!j.jd) { stats.no_jd++; if (diag.miss_sample.length < 2) diag.miss_sample.push(j.miss); continue }
      diag.jd_chars.push(j.jd.length)
      const jask = mailAsk(j.jd) // read from the raw text, before scrub removes the address
      writeFileSync(join(jdDir, `naukri-search-${id}.jd.md`), `<!-- source: ${link}, read ${ist().slice(0, 10)}${jask ? `, email ask to ${jask.to}` : ''} -->\n${scrub(j.jd)}\n`)
      const pay = ph('salary')
      const ts = Number(d.createdDate)
      rows.push({
        source: SEARCH, channel: 'direct', company, role: role || j.title, location: ph('location') || j.location, link, drop_reason: null,
        salary_band: !pay || /not disclosed/i.test(pay) ? '' : pay, salary_period: pay && !/not disclosed/i.test(pay) ? 'year' : '',
        posted_at: ts > 1e11 ? new Date(ts + 5.5 * 3600_000).toISOString().slice(0, 10) : postedAt(String(d.footerPlaceholderLabel ?? '')),
        notes: [d._place && `abroad search: ${d._place}`, ph('experience') && `experience ${ph('experience')}`, /consult|staffing|recruit|manpower|placement|hr solutions|talent/i.test(company) && 'company may be a staffing firm', jask && 'JD asks for an email'].filter(Boolean).join('; '),
        _cities: [] as string[],
      })
      copies.set(copyKey, rows[rows.length - 1])
      stats.kept++
      const pq = perQuery.find((x) => x.q === d._query)
      if (pq) pq.kept++
      await page.waitForTimeout(800)
    }
    for (const r of rows) {
      const other = r['_cities'] as string[]
      if (other.length) r['notes'] = [r['notes'], `also posted for ${other.slice(0, 12).join('; ')}${other.length > 12 ? ` and ${other.length - 12} more` : ''}`].filter(Boolean).join('; ')
      delete r['_cities']
    }
    writeFileSync(join(out, `${firing}${wide.page ? `-p${wide.page}` : ''}-${SEARCH}-1.json`), JSON.stringify({ source: SEARCH, firing, queries: perQuery.map((x) => x.q), rows }, null, 1) + '\n')
    done('ok', '')
    return 0
  } catch (e) {
    done('failed', e instanceof Stop ? e.message : 'ERROR: ' + (e as Error).message.split('\n')[0])
    return wallSeen === 'security' ? 4 : wallSeen === 'signedout' ? 5 : 1
  } finally { clearTimeout(overall); await close() }
}

// Opens every invite drawer, answered and applied cards included, presses nothing, and files the email asks the lane missed.
async function backfill(days: number, session: string | undefined, dry: boolean): Promise<number> {
  const hunts = readdirSync(C.SESSIONS).filter((d) => /-hunt$/.test(d) && existsSync(join(C.SESSIONS, d, 'notes.md')))
    .map((d) => ({ d, t: statSync(join(C.SESSIONS, d, 'notes.md')).mtimeMs })).sort((a, b) => b.t - a.t)
  const S = session ?? (hunts[0] ? join(C.SESSIONS, hunts[0].d) : '')
  if (!S || !existsSync(S)) { console.error('no session folder to file into: pass --session'); return 2 }
  const cutoff = ist(-days * 86_400_000).slice(0, 10)
  const st = { cards: 0, declined: 0, old: 0, undated: 0, asks: 0, filed: 0 }
  const ctx = await launch(true)
  let closing = false
  const close = async () => { if (closing) return; closing = true; await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 15_000))]) }
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage())
    await gotoInbox(page)
    const seen = new Set<string>()
    for (const [ci, chip] of CHIPS.entries()) {
      if (!(await openChip(page, chip)) && ci > 0) continue
      for (const [n, k] of (await keysOf(page)).entries()) {
        if (seen.has(k.key)) continue
        seen.add(k.key); st.cards++
        const c = await readCard(page, n)
        // GUESS: a declined card says so in its text
        if (c.lines.some((l) => /\b(declined|not interested)\b/i.test(l) && !/^not interested$/i.test(l))) { st.declined++; continue }
        const at = postedAt(c.age)
        if (at && at.slice(0, 10) < cutoff) { st.old++; continue }
        if (!at) st.undated++
        let text = ''
        try { const d = await openDrawer(page, n, { applied: true }); text = d.text; await closeDrawer(page, d.drawer) } catch (e) { if (e instanceof Stop && /SECURITY|SIGNED/.test(e.message)) throw e }
        const ask = mailAsk(text)
        if (!ask) continue
        st.asks++
        const company = !c.company || /^hiring for/i.test(c.company) || c.hiringFor ? `Client not named (${c.agency || 'agency'})` : c.company
        const r = fileMailAsk(S, { id: `NK-${k.key}`, company, role: c.title, link: `${INBOX}#${k.key}`, date: at ? at.slice(0, 10) : ledgerDate(`${INBOX}#${k.key}`) }, ask, dry)
        if (r === 'filed') st.filed++
        console.log(`${k.key} ${company} | ${c.title}: ${r}`)
      }
    }
    console.log(`backfill ${dry ? '(dry run) ' : ''}into ${S}: cards ${st.cards}, declined ${st.declined}, older than ${days} days ${st.old}, date unknown ${st.undated}, asks ${st.asks}, filed ${st.filed}`)
    return 0
  } catch (e) {
    console.log('backfill failed: ' + (e instanceof Stop ? e.message : (e as Error).message.split('\n')[0]))
    return wallSeen === 'security' ? 4 : wallSeen === 'signedout' ? 5 : 1
  } finally { await close() }
}

// ---- apply -----------------------------------------------------------------------------------------------------

type Res = {
  id: string; outcome: string; applied_date: string | null; ledger_key: string; reasons: string[]; question: string | null; closed: boolean; notes: string
  pay_below?: string // the band a form question stated, under the floor: nothing is sent and ingest skips the row
  route: 'script' | 'fallback'; dry_run: boolean; plan: string; drawer_buttons: string[]; questions: { label: string; kind: string }[]
  answers: { label: string; kind: string; action: string; value: string }[]; llm_calls: number; llm_tokens: number; seconds: number
}

type PF = Field & { idx: string }
// Reads the controls of the questions panel. GUESS: the label is the control's aria-label or placeholder, else the nearest text block above it.
// Seen 7 Dec: the panel is a chat. It asks one question at a time as a bot message, and the answer box is a contenteditable div with a
// placeholder, not an input. So a panel with a contenteditable box takes its label from the newest text block above the box.
const BOX = 'input, select, textarea, [contenteditable="true"], [contenteditable=""]'
async function readPanel(panel: Locator): Promise<PF[]> {
  const raw = await panel.evaluate((m, BOX) => {
    m.querySelectorAll('[data-nk]').forEach((x) => x.removeAttribute('data-nk'))
    const clean = (x: string | null | undefined) => (x ?? '').replace(/\s+/g, ' ').trim()
    const NOISE = /^(save|skip|send|submit|cancel|close|typing\.*|type (your )?(message|answer) here\.*)$/i
    // The newest text block before el in document order that holds no control: the bot's last message in a chat.
    const lastAbove = (el: HTMLElement) => {
      let best = ''
      const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT)
      for (let t = w.nextNode(); t; t = w.nextNode()) {
        const host = t.parentElement
        if (!host || host.closest(BOX) || host.closest('button, [role=button], label')) continue
        if (!(el.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_PRECEDING)) break
        if ((host as HTMLElement).offsetParent === null) continue
        const v = clean(t.textContent)
        if (v.length > 2 && !NOISE.test(v)) best = clean(host.innerText) || v
      }
      return best
    }
    const above = (e: HTMLElement) => {
      for (let a: HTMLElement | null = e, d = 0; a && a !== m && d < 5; a = a.parentElement, d++) {
        for (let s = a.previousElementSibling as HTMLElement | null; s; s = s.previousElementSibling as HTMLElement | null) {
          const t = clean(s.innerText); if (t.length > 3 && !s.querySelector('input, textarea, select')) return t
        }
      }
      return ''
    }
    const out: any[] = []; const groups = new Map<string, any>(); let n = 0
    const all = (Array.from(m.querySelectorAll(BOX)) as any[]).filter((e) => !(e.parentElement && e.parentElement.closest('[contenteditable="true"], [contenteditable=""]')))
    const chat = all.some((e) => e.isContentEditable)
    for (const e of all) {
      // A chat question with tick boxes hides the boxes and shows their labels. It is read as a pick-one question, so one true choice is
      // ticked. Seen 23 Dec 2026. `artefact` 2026-12-23
      if (e.classList.contains('mcc__checkbox')) {
        const lab = e.labels?.[0] as HTMLElement | undefined
        if (!lab || lab.offsetParent === null) continue
        const box = e.closest('.multicheckboxes-container') ?? e.parentElement, name = 'mcc:' + (box.id || '')
        const idx = String(n++); e.setAttribute('data-nk', idx)
        let g = groups.get(name)
        if (!g) { g = { key: '', label: lastAbove(box), kind: 'radio', required: true, value: '', options: [], idx, idxs: [] }; groups.set(name, g); out.push(g) }
        const opt = clean(lab.innerText)
        g.options.push(opt); g.idxs.push(idx); if (e.checked) g.value = opt
        continue
      }
      if (e.type === 'hidden' || e.type === 'file' || e.offsetParent === null) continue
      // the site header's job search boxes are not screening questions (seen 23 Dec on a job page)
      if ([e.placeholder, e.getAttribute('aria-label'), e.isContentEditable ? '' : above(e)].some((x) => /^(enter keyword\W+designation\W+(or )?compan(y|ies)|select experience|enter location)$/i.test(clean(x)))) continue
      // the drawer keeps an unused chat box in its footer while a question has choices
      if (e.isContentEditable && (getComputedStyle(e).visibility === 'hidden' || !e.getBoundingClientRect().height)) continue
      const idx = String(n++); e.setAttribute('data-nk', idx)
      if (e.isContentEditable) {
        out.push({ key: '', label: lastAbove(e), idx, required: true, kind: 'textarea', value: clean(e.innerText), options: undefined })
        continue
      }
      const ph = clean(e.placeholder)
      const label = clean(e.getAttribute('aria-label')) || (chat ? lastAbove(e) : above(e)) || (NOISE.test(ph) ? '' : ph)
      if (e.type === 'radio') {
        let g = groups.get(e.name)
        if (!g) { g = { key: '', label, kind: 'radio', required: true, value: '', options: [], idx: '', idxs: [] }; groups.set(e.name, g); out.push(g) }
        const opt = clean(e.labels?.[0]?.innerText) || clean(e.parentElement?.innerText)
        g.options.push(opt); g.idxs.push(idx); if (!g.idx) g.idx = idx; if (e.checked) g.value = opt
        continue
      }
      out.push({
        key: '', label, idx, required: !!e.required || e.getAttribute('aria-required') === 'true',
        kind: e.tagName === 'SELECT' ? 'select' : e.tagName === 'TEXTAREA' ? 'textarea' : e.type === 'checkbox' ? 'checkbox' : e.type === 'number' ? 'number' : 'text',
        value: e.type === 'checkbox' ? String(e.checked) : e.tagName === 'SELECT' ? (e.selectedOptions[0]?.text.trim() ?? '') : e.value,
        options: e.tagName === 'SELECT' ? Array.from(e.options as ArrayLike<HTMLOptionElement>).map((o) => o.text.trim()) : undefined,
      })
    }
    return out
  }, BOX) as (PF & { idxs?: string[] })[]
  const seen = new Map<string, number>()
  for (const f of raw) { const k = seen.get(f.label) ?? 0; seen.set(f.label, k + 1); f.key = k ? `${f.label}#${k + 1}` : f.label }
  return raw
}

async function fillField(panel: Locator, f: PF & { idxs?: string[] }, value: string, isPay: boolean) {
  const at = (i: string) => panel.locator(`[data-nk="${i}"]`)
  if (f.kind === 'select') await at(f.idx).selectOption({ label: value }, { timeout: 10_000 })
  else if (f.kind === 'radio') {
    const i = f.options?.indexOf(value) ?? -1
    if (i < 0 || !f.idxs) throw new Stop(`option not found for: ${f.label}`)
    const opt = at(f.idxs[i])
    // the chat drawer scrolls inside itself, so a later choice can sit outside the viewport; click its label in the page instead (seen 23 Dec)
    await opt.check({ force: true, timeout: 5000 }).catch(() => opt.evaluate((e: any) => (e.labels?.[0] ?? e).click()))
    if (!(await opt.isChecked().catch(() => false))) throw new Stop(`could not set: ${f.label}`)
  } else if (f.kind === 'checkbox') await at(f.idx).setChecked(value === 'true', { force: true, timeout: 5000 })
  else {
    await at(f.idx).fill(value, { timeout: 10_000 }).catch(() => { throw new Stop(`filling failed: ${f.label}`) }) // the error text of a failed fill holds the value
    const now = await at(f.idx).evaluate((e: any) => (e.isContentEditable ? e.innerText : e.value) as string).catch(() => '')
    if (!isPay && now.replace(/\s+/g, ' ').trim() !== value.replace(/\s+/g, ' ').trim()) throw new Stop(`could not set: ${f.label}`)
  }
}

// A how-many-years question in the chat takes a bare number. The chat accepts a sentence and moves on, then Naukri refuses the whole
// application at the end with code 406. Seen 14 Dec twice and 23 Dec; the same forms went through with "2" and "6". `artefact` 2026-12-23
// A question that starts as a Yes/No is not one, and neither is one that asks for total and relevant years together.
const YEARS_Q = /\bhow many (years|yrs)(of)?\b|\b(years|yrs)\b['’]?( of)?\b.*\bexperience\b|\bexperience\b.*\b(in|no\.? of|number of) (years|yrs)\b/i
// "Relevant experience in GenAI?" asks for a number too, though it names no years: a sentence there got a 406 on 23 Dec (Kornferry).
const EXPERIENCE_Q = /^\W*(your |total |relevant |overall )+(work |professional )?(experience|exp)\b[^.?]{0,60}\W*$/i
const yearsQuestion = (label: string) => (YEARS_Q.test(label) || EXPERIENCE_Q.test(label)) && !/^\W*(do|does|did|are|is|have|has|can|could|will|would)\b/i.test(label) && !(/\btotal\b/i.test(label) && /\brelevant\b/i.test(label))
const yearsOnly = (value: string) => { const n = /^\s*(\d+(?:\.\d+)?)\s*\+?\s*$/.exec(value)?.[1] ?? /(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\b/i.exec(value)?.[1]; return n === undefined ? '' : String(Math.round(Number(n))) }

// A pay or notice question can offer ranges in place of a number box. Returns the one option that holds the number, or '' when that is not
// clear. Money options are in lakh or in rupees. For notice, when every option is shorter than the figure, the longest is right, as faq.md says.
// Seen 23 Dec 2026 on a Current CTC and a notice period question. `artefact` 2026-12-23
function rangeOption(options: string[], n: number, notice: boolean): string {
  const spans = options.flatMap((o) => {
    const t = o.toLowerCase().replace(/(\d),(?=\d)/g, '$1')
    const unit = !notice ? 1 : /month/.test(t) ? 30 : /week/.test(t) ? 7 : 1
    const v = (t.match(/\d+(\.\d+)?/g) ?? []).map((x) => Number(x) * unit).map((x) => (!notice && x >= 1000 ? x / 100_000 : x))
    if (!v.length) return notice && /immediate/.test(t) ? [{ o, lo: 0, hi: 0 }] : []
    if (v.length > 2) return []
    if (v.length === 2) return [{ o, lo: Math.min(...v), hi: Math.max(...v) }]
    if (/less|under|below|within|up ?to|<|\bmax/.test(t)) return [{ o, lo: 0, hi: v[0] }]
    if (/more|above|over|>|\+|greater/.test(t)) return [{ o, lo: v[0] + (/\+/.test(t) ? 0 : 0.001), hi: Infinity }]
    return [{ o, lo: v[0], hi: v[0] }]
  })
  const hit = spans.filter((x) => x.lo <= n && n <= x.hi).sort((a, b) => a.hi - b.hi)
  if (hit.length === 1 || (notice && hit.length)) return hit[0].o
  // a pay figure on the shared border of two ranges takes the higher one. `stated` 2026-12-24
  if (hit.length === 2 && hit[0].lo < n && hit[0].hi === n && hit[1].lo === n && hit[1].hi > n) return hit[1].o
  if (notice && spans.length && spans.every((x) => x.hi < n)) return [...spans].sort((a, b) => b.hi - a.hi)[0].o
  return ''
}

// Naukri's own result for one job, from the /myapply/saveApply address: 200 is applied, 406 is refused. 0 means the address holds none.
// An invite row knows no job id, so it reads the code only when the address holds one job. `artefact` 2026-12-23
function applyCode(url: string, job: string): number {
  try {
    const u = new URL(url)
    if (u.pathname !== '/myapply/saveApply') return 0
    const codes = JSON.parse(u.searchParams.get('multiApplyResp') ?? '{}') as Record<string, number>
    const all = Object.values(codes)
    return Number(job ? codes[job] : all.length === 1 ? all[0] : 0) || 0
  } catch { return 0 }
}

// The chat asks a start or joining date as three number boxes, DD, MM and YYYY, under one label. The bank's answer is the day of filling plus
// notice_days_max days. Returns nothing unless the boxes say which part each one takes. Seen 23 Dec 2026. `artefact` 2026-12-23
async function startDate(panel: Locator, fields: (PF & { idxs?: string[] })[]): Promise<Record<string, Answer> | null> {
  if (fields.length !== 3 || fields.some((f) => f.label !== fields[0].label || !['number', 'text'].includes(f.kind))) return null
  if (!/\b(join|joining|start|available)\b/i.test(fields[0].label) || !/\b(date|when)\b/i.test(fields[0].label) || /\b(birth|last|end|previous)\b/i.test(fields[0].label)) return null
  const day = new Date(Date.now() + Number(payValue('notice_days_max')) * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).split('-')
  const out: Record<string, Answer> = {}
  for (const f of fields) {
    const hint = (await panel.locator(`[data-nk="${f.idx}"]`).evaluate((e: any) => `${e.placeholder || ''} ${e.name || ''} ${e.id || ''}`.trim())).toLowerCase()
    const part = /^(dd?|day)\b/.test(hint) ? 2 : /^(mm?|month)\b/.test(hint) ? 1 : /^(yy(yy)?|year)\b/.test(hint) ? 0 : -1
    if (part < 0) throw new Stop(`a date in three boxes with no DD, MM, YYYY hint (${hint.slice(0, 40)}): ${f.label}`)
    out[f.key] = { action: 'answer', value: day[part] }
  }
  return new Set(Object.values(out).map((x) => JSON.stringify(x))).size === 3 ? out : null
}

// key is the invite key of an inbox row. job is the Naukri job id of a search row, whose link is the job page. Exactly one is set.
type Plan = { id: string; company: string; role: string; link: string; key: string; job: string; source: string; location?: string; abroad?: string }
function loadPlan(id: string): Plan {
  const r = readDicts(readFileSync(C.PROSPECTS, 'utf8')).rows.find((x) => x['id'] === id)
  if (!r) throw new Error(`no prospects row ${id}`)
  const link = r['link'] ?? ''
  const key = /^https:\/\/www\.naukri\.com\/mnjuser\/inbox#([0-9a-f]{12})$/.exec(link)?.[1] ?? ''
  const job = r['source'] === SEARCH ? jobIdOf(link) : ''
  if (!key && !job) throw new Error(`row ${id} has no Naukri invite key or job id in its link`)
  return { id, company: r['company'] ?? '', role: r['role'] ?? '', link, key, job, source: job ? SEARCH : 'naukri',
    location: r['location'] ?? '', abroad: /abroad search: ([^;|]+)/u.exec(r['notes'] ?? '')?.[1].trim() ?? '' }
}

const nrm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '')
const either = (x: string, y: string) => !!nrm(x) && !!nrm(y) && (nrm(x).includes(nrm(y)) || nrm(y).includes(nrm(x)))

// A job page shows its applied state three ways: the sticky Quick apply button's hidden Applied span slides in with the class
// translate-y-0 (master's runner, 2 Dec), a disabled button reads Applied, or a plain Applied label stands where the Apply button was.
// An unapplied Quick apply button holds the Applied span too, out of view, so the span counts only with translate-y-0.
// GUESS: the classic page's #apply-button turning to Applied is the last form.
// GUESS: the green Applied control may carry an id such as already-applied, which "apply" does not match.
const jobApplied = (p: Page) => p.evaluate(() => {
  const slid = Array.from(document.querySelectorAll('button [class*="translate-y-0"]')).some((s) => /^\s*applied\s*$/i.test(s.textContent || ''))
  return slid || Array.from(document.querySelectorAll('button, [id*="apply" i], [id*="applied" i]')).some((b) => {
    const t = ((b as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim()
    const r = (b as HTMLElement).getBoundingClientRect()
    return r.width > 0 && r.height > 0 && (/^applied$/i.test(t) || ((b as HTMLButtonElement).disabled && /\bapplied\b/i.test(t) && !/^(quick )?apply$/i.test(t)))
  })
}).catch(() => false)

// The job page's own Apply: a button reading Apply, Apply now or Quick apply (master's runner saw a sticky Quick apply bar that renders
// after a scroll, its text running into a hidden Applied span, as in "Quick applyApplied"). "Apply on company site" never matches.
const jobApply = (p: Page) => p.locator('button, a[role=button]').filter({ hasText: /^\s*(quick apply|apply now|apply)(?![a-z])|^\s*quick apply/i }).filter({ hasNotText: /company site/i }).first()

async function apply(id: string, o: { out: string; press: boolean; triage: string }): Promise<Res> {
  const t0 = Date.now()
  const res: Res = { id, outcome: 'failed', applied_date: null, ledger_key: '', reasons: [], question: null, closed: false, notes: '', route: 'fallback', dry_run: !o.press,
    plan: '', drawer_buttons: [], questions: [], answers: [], llm_calls: 0, llm_tokens: 0, seconds: 0 }
  const notes: string[] = []
  const row = loadPlan(id)
  let reserved = false
  const fin = (): Res => {
    if (reserved && res.outcome !== 'applied' && !res.reasons[0]?.startsWith('STOPPED:')) {
      if (res.reasons.length) res.reasons[0] = 'STOPPED: ' + res.reasons[0]
      else res.reasons.push('STOPPED: opening reserved, outcome unknown')
    }
    res.seconds = +((Date.now() - t0) / 1000).toFixed(1); res.notes = notes.join('; ')
    mkdirSync(o.out, { recursive: true }); writeFileSync(join(o.out, `${id}.json`), JSON.stringify(res, null, 1) + '\n'); return res
  }
  const dd = engine('dedupe', 'check', row.company, row.role, row.link)
  if (dd.code !== 0) {
    res.route = 'script'
    if (dd.code !== 2) { res.outcome = 'held'; res.reasons.push(`STOPPED: dedupe check exited ${dd.code}`) }
    else if (/RESERVED/.test(dd.out)) { res.outcome = 'held'; res.reasons.push('STOPPED: an earlier run reserved this opening') }
    else res.outcome = 'already_applied'
    return fin()
  }
  const notInterested = /^NOT INTERESTED:/.test(o.triage)
  const ctx = await launch(true)
  let closing = false
  const close = async () => { if (closing) return; closing = true; await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 15_000))]) }
  const overall = setTimeout(async () => { res.reasons.push('overall timeout'); await close(); fin(); process.exit(3) }, 420_000)
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage())
    let drawer: Locator, text: string
    if (row.job) {
      // a search row: the job page is the drawer, and Not interested is an invite's answer only
      if (notInterested) throw new Stop('Not interested is for an invite, not a search row', 'held', { route: 'script' })
      const jp = await readJobPage(page, row.link)
      if (jp.closed) throw new Stop('posting no longer on Naukri', 'failed', { closed: true, route: 'script' })
      if (await jobApplied(page)) throw new Stop('the job page already shows Applied', 'already_applied', { route: 'script' })
      if (jp.offsite) throw new Stop('the job applies on the company site: the applier takes it')
      if (jp.title && !either(jp.title, row.role)) throw new Stop('FOCUS COLLISION DETECTED: the job page does not name the role', 'held', { route: 'script' })
      drawer = page.locator('body'); text = jp.jd
      await page.mouse.wheel(0, 400) // a sticky Apply bar can render only after a scroll
      await jobApply(page).waitFor({ timeout: 10_000 }).catch(() => {})
      if (await jobApply(page).count()) res.drawer_buttons.push((await jobApply(page).innerText().catch(() => 'Apply')).split('\n')[0].trim())
    } else {
      await gotoInbox(page)
      // find the card by key under each chip
      let n = -1
      for (const chip of CHIPS) {
        await openChip(page, chip)
        n = (await keysOf(page)).findIndex((k) => k.key === row.key)
        if (n >= 0) { if ((await keysOf(page))[n].answered) throw new Stop('the card shows it was answered', 'already_applied', { route: 'script' }); break }
      }
      if (n < 0) throw new Stop('invite no longer on the page', 'failed', { closed: true, route: 'script' })
      ;({ drawer, text } = await openDrawer(page, n))
      if (!either(text, row.role)) throw new Stop('FOCUS COLLISION DETECTED: the drawer does not name the role', 'held', { route: 'script' })
      for (const b of await drawer.getByRole('button').allInnerTexts().catch(() => [])) if (/^(apply|not interested)$/i.test(b.trim())) res.drawer_buttons.push(b.trim())
    }
    res.plan = notInterested ? 'not_interested' : 'apply'
    // an email ask is kept for hunt(), which files the email finding. The application carries on. The address stays out of the result.
    lastAsk = mailAsk(text)
    res.route = 'script'
    if (!o.press) { res.outcome = 'stopped_before_submit'; notes.push(`would ${notInterested ? 'press Not interested' : row.job ? 'press Quick apply' : 'press Apply'}; a questions or resume panel shows only after the press`); if (lastAsk) notes.push('JD asks for an email'); return res }
    if (lastAsk) notes.push('JD asks for an email')
    const press1 = async (name: RegExp) => {
      const b = row.job ? jobApply(page) : drawer.getByRole('button', { name }).or(drawer.getByText(name)).first()
      if (!(await b.count())) throw new Stop(row.job ? 'no Apply button on the job page' : `no ${name.source} control in the drawer`)
      const c0 = clicks
      await press(page, b)
      return clicks > c0
    }
    const answered = () => (row.job ? jobApplied(page) : answeredNow(page, row.key))
    const waitAnswered = async (ms: number) => { for (let w = 0; w < ms / 500; w++) { await page.waitForTimeout(500); if (await answered()) return true } return false }

    if (notInterested) {
      const total0 = await inboxTotal(page)
      await press1(/^not interested$/i)
      // Seen 7 Dec: Naukri asks for a reason first. A panel shows the chips Job role, Salary, Location, Company, Key skills and Other,
      // an optional text box and a Mark not interested button. On confirm a "Thanks for your feedback" toast shows and the invite
      // leaves the list. It is not tagged, so a declined invite is one whose key is gone while the All (N) total fell.
      const confirm = page.getByRole('button', { name: /^mark not interested$/i }).or(page.getByText(/^Mark not interested$/i)).first()
      await confirm.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
      if (await confirm.isVisible().catch(() => false)) {
        const chip = reasonChip(o.triage)
        await confirm.evaluate((el) => {
          document.querySelectorAll('[data-nk-reason]').forEach((x) => x.removeAttribute('data-nk-reason'))
          let a = el as HTMLElement
          while (a.parentElement && a.parentElement !== document.body && !/\bSalary\b/.test(a.innerText)) a = a.parentElement
          a.setAttribute('data-nk-reason', '1')
        })
        const reason = page.locator('[data-nk-reason]').first().getByText(chip, { exact: true }).first()
        if (!(await reason.count())) throw new Stop(`Not interested asked for a reason and the ${chip} chip was not found`)
        await press(page, reason)
        await page.waitForTimeout(500)
        await press(page, confirm)
        notes.push(`reason chip: ${chip}`)
      }
      for (let w = 0; w < 24; w++) {
        await page.waitForTimeout(500)
        if (await page.getByText(/thanks for your feedback/i).first().isVisible().catch(() => false)) break
        if (await answeredNow(page, row.key)) break
        if (total0 && (await inboxTotal(page)) === total0 - 1 && !(await keysOf(page)).some((k) => k.key === row.key)) break
        if (w === 23) throw new Stop('Not interested did not settle: no feedback toast, no tag and the invite is still listed')
      }
      res.outcome = 'declined'; notes.unshift(o.triage); return res
    }

    const rsv = engine('dedupe', 'reserve', '--id', id, '--company', row.company, '--role', row.role, '--link', row.link, '--channel', 'direct', '--source', row.source)
    if (rsv.code !== 0) throw new Stop(rsv.code === 2 ? 'STOPPED: opening already reserved or spent' : `STOPPED: dedupe reserve exited ${rsv.code}`, 'held')
    reserved = true
    clearTimeout(overall) // nothing may exit between the click and the record
    const c0 = clicks
    try { await press1(row.job ? /^quick apply$/i : /^apply$/i) } catch (e) { if (clicks === c0) { engine('dedupe', 'unreserve', '--id', id, '--reason', 'the Apply click was never sent'); reserved = false } throw e }
    // success: the card reads You shared interest. Otherwise a panel may open.
    // A job page's questions open in a side drawer whose Save is a div, while the page's own Save button only bookmarks the job. `artefact` 2026-12-23
    const chatPane = page.locator('.chatbot_Drawer').filter({ has: page.locator('.sendMsg') }).filter({ visible: true }).first()
    const savePanel = () => row.job ? chatPane.locator('.sendMsg').first() : page.getByRole('button', { name: /^save$/i }).or(page.getByText(/^Save$/)).first()
    const saveReady = async (l: Locator) => row.job ? l.evaluate((e) => !/disabled/i.test(e.className + ' ' + (e.parentElement?.className ?? ''))).catch(() => false) : l.isEnabled().catch(() => false)
    // Seen 7 Dec: after the last answer the page can move to /myapply/saveApply ("Apply Confirmation"), which holds no inbox cards.
    // Its address holds Naukri's result code. A search row's 200 is proof, since its job page can show Applied late. An invite still reads its card's tag.
    const answeredInInbox = async () => {
      const code = applyCode(page.url(), row.job)
      if (code === 200 && row.job) return true
      if (code && code !== 200) throw new Stop(`Naukri refused the application (code ${code})${res.answers.length ? ' after the answers' : ''}`)
      if (row.job) {
        // a search row: back on its job page, the Applied state is the proof. An apply that left Naukri is the applier's.
        if (!/(^|\.)naukri\.com$/.test(new URL(page.url()).hostname)) throw new Stop('the apply went off-site to ' + new URL(page.url()).hostname)
        if (jobIdOf(page.url().replace(/[?#].*$/, '')) === row.job) return false
        await page.goto(row.link, { waitUntil: 'domcontentloaded' }); await checkWall(page); await page.waitForTimeout(2500)
        return jobApplied(page)
      }
      if (/^\/mnjuser\/inbox/.test(new URL(page.url()).pathname)) return false
      await gotoInbox(page)
      for (const chip of CHIPS) { await openChip(page, chip); const k = (await keysOf(page)).find((x) => x.key === row.key); if (k) return k.answered }
      return false
    }
    let ok = false
    const typed: string[] = []
    for (let round = 0; round < 10 && !ok; round++) {
      if (await waitAnswered(round === 0 ? 8000 : 4000)) { ok = true; break }
      const save = savePanel()
      if (!(await save.isVisible().catch(() => false))) {
        if (await answeredInInbox()) { ok = true; break }
        if (await page.locator('input[type=file]').count()) throw new Stop('a resume panel opened: not mapped, the applier takes it')
        if (row.job && !/(^|\.)naukri\.com$/.test(new URL(page.url()).hostname)) throw new Stop('the apply went off-site to ' + new URL(page.url()).hostname)
        throw new Stop('no success state and no questions panel')
      }
      // The panel is the nearest ancestor of Save that holds an answer box and some text besides the controls, and no inbox card.
      await save.evaluate((el, BOX) => {
        document.querySelectorAll('[data-nk-panel]').forEach((x) => x.removeAttribute('data-nk-panel'))
        const own = (a: HTMLElement) => { let t = a.innerText; a.querySelectorAll(BOX + ', button').forEach((b) => { t = t.replace((b as HTMLElement).innerText, '') }); return t.replace(/\s+/g, ' ').replace(/\bsave\b/gi, '').trim().length }
        let a = el as HTMLElement
        while (a.parentElement && a.parentElement !== document.body && !a.parentElement.querySelector('[data-uniqueid]') && !(a.querySelector(BOX) && own(a) > 8)) a = a.parentElement
        a.setAttribute('data-nk-panel', '1')
      }, BOX)
      const panel = row.job ? chatPane : page.locator('[data-nk-panel]').first()
      // A chat shows a typing indicator before the next question, and until then the newest text is our own last answer.
      let fields: PF[] = []
      for (let w = 0; w < 16; w++) {
        fields = (await readPanel(panel)).filter((f) => f.label && !typed.includes(f.label.replace(/\s+/g, ' ').trim()))
        if (fields.length) break
        await page.waitForTimeout(500)
      }
      if (!fields.length) throw new Stop('a panel with a Save button but no readable question')
      res.questions.push(...fields.map((f) => ({ label: f.label, kind: f.kind })))
      // The clean form takes only the employer's data-processing consent. A question that asks to accept terms holds the row. 23 Dec 2026. `artefact` 2026-12-23
      const terms = fields.find((f) => /\bterms\s*(and|&|&amp;)\s*conditions?\b|\bterms of (use|service)\b/i.test(f.label))
      if (terms) throw new Stop('the form asks to accept terms and conditions: ' + terms.label.replace(/\s+/g, ' ').slice(0, 200), 'held', { route: 'script' })
      const date = row.job ? await startDate(panel, fields) : null
      const r: Awaited<ReturnType<typeof answerQuestions>> = date ? { answers: date, usage: { tokens: 0, seconds: 0, calls: 0 } } : await answerQuestions({ company: row.company, role: row.role, location: row.location, abroad: row.abroad }, fields.map(({ key, label, kind, required, value, options }) => (kind === 'radio' || kind === 'select') && PAY_LABEL.test(label) && options?.some((o) => /\d/.test(o))
        ? { key, label, kind: 'number' as const, required, value }
        : { key, label, kind: kind === 'textarea' && yearsQuestion(label) ? 'number' as const : kind, required, value, options }))
      res.llm_calls += r.usage.calls; res.llm_tokens += r.usage.tokens
      if (r.failed) throw new Stop('ANSWERS NEEDED: the model call failed')
      if (r.malformed) throw new Stop('MODEL REPLY MALFORMED')
      const held: string[] = []
      for (const f of fields) {
        const isPay = PAY_LABEL.test(f.label)
        let a: Answer = r.answers[f.key] ?? { action: 'hold', reason: 'no answer given' }
        const notice = bankNotice(f)
        if (notice) a = { action: 'answer', value: notice }
        else if (!date && isPay && a.action !== 'pay' && a.action !== 'hold') a = { action: 'hold', reason: 'a pay or notice question may only be answered with pay' }
        if (!isPay && a.action === 'pay') a = { action: 'hold', reason: 'pay action on a field that is not a pay question' }
        const cap = row.job ? ceilingAnswer(f) : null // an invite keeps its own floor and is always answered
        if (cap && 'below' in cap) throw new Stop(`${C.PAY_SKIP_NOTE}, employer's own band ${cap.below}`, 'failed', { pay_below: cap.below })
        if (cap) a = { action: 'answer', value: cap.yes }
        if (a.action === 'hold') { held.push(f.label); res.reasons.push(`question: ${f.label} (${a.reason.slice(0, 120)})`); continue }
        if (a.action === 'keep') continue
        let value: string
        try { value = a.action === 'pay' ? payValue(a.key) : a.value } catch { throw new Stop('ERROR: reading a pay value failed') }
        if (a.action === 'answer' && (f.kind === 'textarea' || f.kind === 'text') && yearsQuestion(f.label)) {
          value = yearsOnly(value)
          if (!value) { held.push(f.label); res.reasons.push(`question: ${f.label} (the answer holds no number of years)`); continue }
        }
        // Naukri refused two chats that held a long sentence, and took one of them once a relocation reply was cut to "Yes" (23 Dec 2026).
        if (a.action === 'answer' && f.kind === 'textarea' && value.length > 60) value = /^(yes|no)\b(?=[,.;:\s])/i.exec(value)?.[1] ?? value
        if (a.action === 'pay' && !/^\d+(\.\d+)?$/u.test(value)) throw new Stop('pay value is not numeric')
        if (a.action === 'pay' && (f.kind === 'radio' || f.kind === 'select')) {
          value = rangeOption(f.options ?? [], Number(value), /notice/.test(a.key))
          if (!value) throw new Stop(`no single choice holds the figure for: ${f.label}`)
        }
        try { await fillField(panel, f, value, isPay) } catch (e) { throw isPay && !(e instanceof Stop) ? new Stop('ERROR: filling a pay answer failed') : e }
        res.answers.push({ label: f.label, kind: f.kind, action: a.action, value: isPay ? 'filled, not shown' : value })
        if (!isPay) typed.push(value.replace(/\s+/g, ' ').trim())
      }
      if (held.length) throw new Stop('screening questions the bank cannot answer', 'held', { question: held.join(' | '), reasons: res.reasons })
      const s2 = savePanel()
      for (let w = 0; w < 10 && !(await saveReady(s2)); w++) await page.waitForTimeout(500)
      if (!(await saveReady(s2))) throw new Stop('Save stayed disabled after the answers')
      await press(page, s2)
    }
    if (!ok) throw new Stop('the questions panel did not finish in 10 rounds')
    res.outcome = 'applied'; res.applied_date = ist().slice(0, 10)
    const rec = engine('dedupe', 'record', '--source', row.source, '--company', row.company, '--role', row.role, '--link', row.link, '--channel', 'direct', '--role-file', `my-sessions/ledger/roles/${id}.md`)
    if (rec.code !== 0) notes.push('RECORD FAILED')
    reserved = false
    return res
  } catch (e) {
    const s = e instanceof Stop ? e : new Stop('ERROR: ' + (e as Error).message.split('\n')[0])
    Object.assign(res, { outcome: s.outcome, route: 'fallback' }, s.extra)
    if (!s.extra.reasons) res.reasons.push(s.message)
    // runner step 7: close the panel, reload, and unreserve only when the card still shows no answer
    if (reserved && !wallSeen) {
      try {
        const pg = ctx.pages()[0]
        await pg.keyboard.press('Escape').catch(() => {})
        if (row.job) {
          // a search row's Applied state can come late (seen 23 Dec): reload three times, waiting longer each time, before freeing the opening
          let shown = false
          for (const ms of [2500, 10_000, 20_000]) {
            await pg.goto(row.link, { waitUntil: 'domcontentloaded' }); await checkWall(pg); await pg.waitForTimeout(ms)
            if ((shown = await jobApplied(pg))) break
          }
          if (!shown) { engine('dedupe', 'unreserve', '--id', id, '--reason', s.message.slice(0, 150)); reserved = false }
          else {
            Object.assign(res, { outcome: 'applied', applied_date: ist().slice(0, 10), route: 'script', reasons: [], question: null })
            const rec = engine('dedupe', 'record', '--source', row.source, '--company', row.company, '--role', row.role, '--link', row.link, '--channel', 'direct', '--role-file', `my-sessions/ledger/roles/${id}.md`)
            if (rec.code !== 0) notes.push('RECORD FAILED')
            notes.push(`Applied showed on a later reload, after: ${s.message.slice(0, 150)}`)
            reserved = false
          }
        } else {
          await gotoInbox(pg)
          for (const chip of CHIPS) { if (await openChip(pg, chip).catch(() => false)) { const k = (await keysOf(pg)).find((x) => x.key === row.key); if (k) { if (!k.answered) { engine('dedupe', 'unreserve', '--id', id, '--reason', s.message.slice(0, 150)); reserved = false } break } } }
        }
      } catch { notes.push('WARNING: reload check threw, the reservation stays') }
    }
    return res
  } finally {
    clearTimeout(overall)
    try { await close() } finally {
      if (wallSeen && !res.reasons.some((r) => /SECURITY STOP|SIGNED OUT/.test(r))) res.reasons.push(wallSeen === 'security' ? 'SECURITY STOP: seen during clean-up' : 'SIGNED OUT during clean-up')
      fin()
    }
  }
}

// ---- hunt ------------------------------------------------------------------------------------------------------

const first = (s: string) => s.split('\n')[0]
const walled = (why: string) => /SECURITY STOP|SIGNED OUT/.test(why)

// The sweep of a live /hunt in one call: stdout ends in one NK-SWEEP line for the invites, or one NS-SWEEP line for the search lane.
// The sweep JSON is staged only on success.
async function huntSweep(S: string, lane: 'naukri' | typeof SEARCH = 'naukri', wide: Wide = {}): Promise<number> {
  const eng = (...a: string[]) => engine('--session', S, ...a)
  const out = (s: string) => console.log(s)
  const tok = lane === 'naukri' ? 'NK-SWEEP' : 'NS-SWEEP'
  const s0 = eng('session', 'started', 's-' + lane)
  if (s0.code !== 0) { out(`${tok} fallback session started failed: ${first(s0.out)}`); return 0 }
  const work = join(S, '.nk', lane === 'naukri' ? 'sweep' : 'search-sweep')
  rmSync(work, { recursive: true, force: true })
  const code = lane === 'naukri' ? await sweep(work, C.ROLES) : await searchSweep(work, C.ROLES, wide)
  for (const a of sweepAsks) { const r = fileMailAsk(S, { id: 'NK-' + a.link.split('#')[1], company: a.company, role: a.role, link: a.link, date: a.date }, a.ask); out(`NK-ASK ${a.company} | ${a.role}: ${r}`) }
  let sum: { kept?: number; reason?: string; no_jd?: number; truncated?: boolean; diag?: { drawer_errors?: string[] }; perQuery?: { q: string; pages: number; kept: number }[] } = {}
  try { sum = JSON.parse(readFileSync(join(work, lane === 'naukri' ? 'naukri-sweep-summary.json' : 'naukri-search-sweep-summary.json'), 'utf8')) } catch { /* no summary: fall back below */ }
  if (wide.abroad) eng('session', 'sweep', lane, 'abroad=yes')
  if (code === 4 || code === 5) {
    const why = code === 4 ? 'security check' : 'signed out'
    eng('session', 'sweep', lane, 'status=failed', 'reason=login wall')
    eng('finding', 'add', '--json', JSON.stringify({ kind: 'blocked', stage: 'sweep', id: '-', summary: `Naukri ${lane === 'naukri' ? '' : 'search '}sweep stopped: ${why}`, proposed: { reason: `the Naukri ${lane === 'naukri' ? '' : 'search '}sweep met a ${why}`, action_for_candidate: code === 5 ? 'run: node process/tools/naukri.ts login' : 'sign in to Naukri in the pinned Chrome yourself and clear the check' } }))
    out(`${tok} ${code === 4 ? 'security' : 'signed-out'}`); return 0
  }
  const files = existsSync(work) ? readdirSync(work).filter((f) => f.endsWith(`-${lane}-1.json`)) : []
  if (code !== 0 || files.length !== 1 || typeof sum.kept !== 'number') { out(`${tok} fallback ${sum.reason || 'sweep exited ' + code}`.slice(0, 200)); return 0 }
  // A row without its JD file leaves the matcher with nothing to read, so an invite sweep that missed any JD is no success (seen 7 Dec).
  // The search sweep never stages a row without its JD, so it has no such case.
  if (lane === 'naukri' && (sum.no_jd ?? 0) > 0) { out(`${tok} fallback JD not read for ${sum.no_jd} of ${sum.kept} invites: ${sum.diag?.drawer_errors?.[0] ?? 'no drawer text'}`.slice(0, 200)); return 0 }
  mkdirSync(join(S, '.stage/sweep'), { recursive: true })
  copyFileSync(join(work, files[0]), join(S, '.stage/sweep', files[0]))
  if (lane === 'naukri') eng('session', 'sweep', 'naukri', `query=${CHIPS.join(' + ')}`, 'pages=1', `kept=${sum.kept}`)
  else for (const q of sum.perQuery ?? []) eng('session', 'sweep', lane, `query=${q.q}`, `pages=${q.pages}`, `kept=${q.kept}`)
  eng('session', 'sweep', lane, 'status=ok')
  out(`${tok} ok ${sum.kept}${sum.truncated ? ' (time budget reached)' : ''}`)
  return 0
}

// Apply or Not interested comes from an invite's triage reason, and a search row is applied to only when its triage decision is `scored`.
// The triage JSON is read first, then the ledger note (`triage: <reason>` for a scored row, `triage <decision>: <reason>` otherwise),
// as the applier reads it. undefined means no triage was found, and the caller must not press anything.
type Triage = { decision: string; reason: string }
function triageOf(S: string, id: string): Triage | undefined {
  for (const d of [join(S, '.stage/triage/done'), join(S, '.stage/triage')]) {
    if (!existsSync(d)) continue
    for (const f of readdirSync(d).filter((n) => n.endsWith('.json') && n.includes(id)).sort().reverse()) {
      try { const j = JSON.parse(readFileSync(join(d, f), 'utf8')); if (j.id === id && typeof j.reason === 'string') return { decision: typeof j.decision === 'string' ? j.decision : 'scored', reason: j.reason } } catch { /* next file */ }
    }
  }
  const notes = readDicts(readFileSync(C.PROSPECTS, 'utf8')).rows.find((x) => x['id'] === id)?.['notes'] ?? ''
  const m = [...notes.matchAll(/triage(?: (\w+))?: ([^|]*)/gu)]
  return m.length ? { decision: m[m.length - 1][1] ?? 'scored', reason: m[m.length - 1][2].trim() } : undefined
}

// One invite or search row from a live /hunt: bookkeeping is done here, and stdout holds NK-RESULT and NK-OFF lines, for both Naukri lanes.
// Only an applied or declined result, or a pay ceiling under the floor, is staged.
async function hunt(id: string, S: string, line: string): Promise<number> {
  const eng = (...a: string[]) => engine('--session', S, ...a)
  const out = (s: string) => console.log(s)
  const s0 = eng('session', 'started', 'a-' + id)
  if (s0.code !== 0) { out(`NK-RESULT fallback ${id} session started failed: ${first(s0.out)}`); return 0 }
  const dir = join(S, '.nk'), off = join(dir, 'script-off')
  mkdirSync(dir, { recursive: true })
  if (existsSync(off)) { const why = first(readFileSync(off, 'utf8')); out(`NK-RESULT fallback ${id} ${why}`); out(`NK-OFF ${why}`); return 0 }
  const lrow = readDicts(readFileSync(C.PROSPECTS, 'utf8')).rows.find((x) => x['id'] === id)
  if (!lrow || !['naukri', SEARCH].includes(lrow['source'] ?? '')) { out(`NK-RESULT fallback ${id} not a Naukri row`); return 0 }
  const tri = triageOf(S, id)
  if (tri === undefined) { out(`NK-RESULT fallback ${id} no triage found`); return 0 }
  const triage = tri.reason
  if (lrow['source'] === SEARCH) {
    // a search row meets the decision table as any harvested role does: only a scored row is pressed
    if (tri.decision !== 'scored') { out(`NK-RESULT fallback ${id} triage decision is ${tri.decision}, not scored`); return 0 }
    if (!['scored', 'ready'].includes(lrow['status'] ?? '')) { out(`NK-RESULT fallback ${id} row status is ${lrow['status'] || 'empty'}`); return 0 }
  }
  if (!line?.trim()) { out(`NK-RESULT fallback ${id} no go-ahead line`); return 0 }
  if (eng('session', 'log', `a-${id}: ${lrow['source']} press under go-ahead: ${line}`).code !== 0) { out(`NK-RESULT fallback ${id} go-ahead log failed`); return 0 }
  let res: Res | undefined
  try { res = await apply(id, { out: dir, press: true, triage }) } catch (e) { console.error('apply threw: ' + (e as Error).message.split('\n')[0]) }
  let why = res?.reasons[0] ?? 'no result'
  // the script files the email ask, so the applier never files a second one
  if (lastAsk && !/^NOT INTERESTED:/.test(triage)) {
    try {
      const row = loadPlan(id)
      const r = fileMailAsk(S, { id, company: row.company, role: row.role, link: row.link, date: ist().slice(0, 10) }, lastAsk)
      if (r === 'filed' || r.startsWith('skipped')) why += ' (email ask filed)'
      else out(`NK-ASK ${id} ${r}`)
    } catch (e) { out(`NK-ASK ${id} error: ${(e as Error).message.split('\n')[0]}`) }
  }
  if (res && res.reasons.some(walled)) {
    const lapsed = res.reasons.some((r) => /SIGNED OUT/.test(r))
    const msg = lapsed ? "the script's Chrome profile is signed out; run node process/tools/naukri.ts login" : 'Naukri showed a security check'
    writeFileSync(off, msg + '\n')
    eng('finding', 'add', '--json', JSON.stringify({ kind: 'blocked', stage: 'apply', id, summary: lapsed ? 'Naukri script is signed out' : 'Naukri security check', proposed: { reason: msg, action_for_candidate: lapsed ? 'run: node process/tools/naukri.ts login' : 'sign in to Naukri in the pinned Chrome yourself and clear the check' } }))
    // a held row with a reservation keeps its STOPPED reason, as R6 says; otherwise the runner's ACCOUNT reason leads
    if (res.outcome !== 'applied' && !/^STOPPED:/.test(why)) res.reasons.unshift('ACCOUNT: Naukri session lapsed')
    res.outcome = res.outcome === 'applied' ? 'applied' : 'held'; res.route = 'script'
    mkdirSync(join(S, '.stage/apply'), { recursive: true })
    writeFileSync(join(S, '.stage/apply', `${id}.json`), JSON.stringify(res, null, 1) + '\n')
    out(`NK-RESULT security ${id} ${res.reasons[0]}`); out(`NK-OFF ${msg}`); return 0
  }
  // Code 403009 came with the banner "Your daily quota has been expired." on 23 Dec 2026, near the 50th apply of the day. It covers the account, so an applier cannot help.
  if (res?.reasons.some((r) => /\(code 403009\)/.test(r))) {
    const msg = 'Naukri daily apply quota reached: send nothing more today, dispatch no applier, leave the row scored for the next day'
    writeFileSync(off, msg + '\n')
    out(`NK-RESULT fallback ${id} ${msg}`); out(`NK-OFF ${msg}`); return 0
  }
  // a ceiling under the floor is staged so ingest skips the row, unless the opening is still reserved
  const under = !!res?.pay_below && !/^STOPPED:/.test(why)
  if (!res || !(res.outcome === 'applied' || res.outcome === 'declined' || under) || res.dry_run) { out(`NK-RESULT fallback ${id} ${why}`); return 0 }
  if (!under) try {
    const row = loadPlan(id)
    const body = [res.outcome === 'applied' ? 'submitted' : 'declined', ...res.answers.map((a) => `${a.label} [${a.kind}, ${a.action}]: ${a.value}`), ...res.reasons.map((r) => 'reason: ' + r), res.notes && 'notes: ' + res.notes].filter(Boolean).join('\n')
    const r = spawnSync('node', [join(C.PROCESS, 'engine.ts'), '--session', S, 'session', 'send', 'add', '--id', id, '--kind', 'application', '--title', `${row.company}, ${row.role}, ${row.source}`, '--body-file', '-'], { cwd: C.REPO, encoding: 'utf8', input: body })
    if (r.status !== 0) res.notes += '; send add FAILED'
  } catch (e) { res.notes += '; bookkeeping threw: ' + (e as Error).message.split('\n')[0] }
  // the commit point: nothing after this may fail the row
  mkdirSync(join(S, '.stage/apply'), { recursive: true })
  writeFileSync(join(S, '.stage/apply', `${id}.json`), JSON.stringify(res, null, 1) + '\n')
  out(`NK-RESULT staged ${id} ${res.outcome} ${res.reasons[0] ?? 'clean'}`)
  return 0
}

// ---- profile headline ------------------------------------------------------------------------------------------

// The resume headline is the one profile field these commands write. `headline --set` saves the text /profile locked, and
// `refresh` adds or removes one trailing full stop, so Naukri marks the profile as updated while the words stay the same.
// Selectors read from the profile page on 13 Dec 2026: the card div#resumeHeadline, its pencil, the editor's textarea#resumeHeadline.
const PROFILE_PAGE = 'https://www.naukri.com/mnjuser/profile'
const HEADLINE_MAX = 250 // GUESS: the field's limit. A 249-character headline was saved on 7 Dec 2026.

async function saveHeadline(next: (cur: string) => string): Promise<{ before: string; after: string }> {
  const ctx = await launch(true)
  try {
    const p = ctx.pages()[0] ?? (await ctx.newPage())
    await p.goto(PROFILE_PAGE, { waitUntil: 'domcontentloaded' })
    await p.waitForTimeout(5000)
    await checkWall(p)
    const shown = () => p.locator('div#resumeHeadline [class*="prefill"]').first().innerText({ timeout: 10_000 }).then((s) => s.trim())
    const before = await shown()
    const after = next(before)
    if (!after) throw new Stop('the new headline is empty')
    if (after.length > HEADLINE_MAX) throw new Stop(`the new headline is ${after.length} characters, over ${HEADLINE_MAX}`)
    await p.locator('div#resumeHeadline [aria-label="Edit Resume headline"]').click({ timeout: 10_000 })
    const ta = p.locator('textarea#resumeHeadline')
    await ta.waitFor({ state: 'visible', timeout: 10_000 })
    if ((await ta.inputValue()).trim() !== before) throw new Stop('the editor shows a different headline from the card')
    await ta.fill(after)
    if ((await ta.inputValue()) !== after) throw new Stop('the editor did not take the new headline')
    await p.locator('button[aria-label="Save"]').locator('visible=true').first().click({ timeout: 10_000 })
    await p.waitForTimeout(4000)
    await checkWall(p)
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.waitForTimeout(5000)
    const saved = await shown()
    if (saved !== after) throw new Stop(`the saved headline does not match, it ends "${saved.slice(-30)}"`)
    return { before, after }
  } finally {
    await ctx.close().catch(() => {})
  }
}

// `Naukri last changed:` under ## Sync surfaces in profile.md, which /profile reads to decide on a refresh.
function markNaukriChanged(): boolean {
  const f = resolve(C.REPO, C.profileDir(), 'profile.md')
  const s = readFileSync(f, 'utf8')
  if (!/^Naukri last changed: .*$/m.test(s)) return false
  writeFileSync(f, s.replace(/^Naukri last changed: .*$/m, 'Naukri last changed: ' + ist().slice(0, 10)))
  return true
}

// stdout holds one NK-PROFILE line. Exit 0 saved, 3 failed, 4 security check, 5 signed out.
async function headlineWrite(mode: 'set' | 'refresh', S: string, line: string, text = ''): Promise<number> {
  const log = (t: string) => engine('--session', S, 'outreach', 'log', t)
  if (!line?.trim()) { console.log('NK-PROFILE failed no go-ahead line'); return 3 }
  if (mode === 'set' && !text.trim()) { console.log('NK-PROFILE failed no headline text'); return 3 }
  if (log(`naukri headline ${mode} under go-ahead: ${line}`).code !== 0) { console.log('NK-PROFILE failed go-ahead log failed'); return 3 }
  try {
    const r = await saveHeadline(mode === 'set' ? () => text.trim() : (cur) => (cur.endsWith('.') ? cur.slice(0, -1) : cur + '.'))
    const marked = markNaukriChanged()
    const what = mode === 'set' ? `headline set, ${r.after.length} characters` : r.after.endsWith('.') ? 'trailing full stop added' : 'trailing full stop removed'
    log(`naukri ${what}${marked ? '; Naukri last changed set to today' : '; no Naukri last changed line in profile.md'}`)
    console.log(`NK-PROFILE ok ${what}`)
    return 0
  } catch (e) {
    const m = (e as Error).message.split('\n')[0]
    const tag = wallSeen === 'security' ? 'security' : wallSeen === 'signedout' ? 'signed-out' : 'failed'
    log(`naukri headline ${mode} ${tag}: ${m}`.slice(0, 300))
    console.log(`NK-PROFILE ${tag} ${m}`.slice(0, 200))
    return wallSeen === 'security' ? 4 : wallSeen === 'signedout' ? 5 : 3
  }
}

async function main(argv: string[]): Promise<number> {
  const [cmd, arg] = argv
  const val = (n: string) => argv[argv.indexOf(n) + 1]
  const num = (n: string) => (argv.includes(n) ? Number(val(n)) : undefined)
  const wide: Wide = { days: num('--days'), page: num('--page') }
  if (cmd === 'search-sweep' && argv.includes('--abroad')) {
    if (wide.days || wide.page) { console.error('usage: --abroad takes neither --days nor --page'); return 2 }
    if (!C.cfg().abroad) { console.error('usage: --abroad needs the [abroad] table in inputs.toml'); return 2 }
  }
  if (cmd === 'search-sweep' && [wide.days, wide.page].some((v) => v !== undefined && !(Number.isInteger(v) && v >= 1))) { console.error('usage: --days and --page take an integer of 1 or more'); return 2 }
  if (cmd === 'search-sweep' && argv.includes('--abroad')) wide.abroad = C.cfg().abroad ?? undefined
  if (cmd === 'login') return login()
  if (cmd === 'hunt-sweep' && argv.includes('--session')) {
    if (!existsSync(val('--session'))) { console.error('usage: the session folder does not exist: ' + val('--session')); return 2 }
    return huntSweep(val('--session'))
  }
  if (cmd === 'search-sweep' && argv.includes('--session')) {
    if (!existsSync(val('--session'))) { console.error('usage: the session folder does not exist: ' + val('--session')); return 2 }
    return huntSweep(val('--session'), SEARCH, wide)
  }
  if (cmd === 'search-sweep' && argv.includes('--out')) return searchSweep(val('--out'), val('--out'), wide)
  // search is the same command for a naukri_search row: hunt reads the row's source
  if ((cmd === 'hunt' || cmd === 'search') && arg && argv.includes('--session') && argv.includes('--go-ahead')) {
    if (!existsSync(val('--session'))) { console.error('usage: the session folder does not exist: ' + val('--session')); return 2 }
    return hunt(arg, val('--session'), val('--go-ahead'))
  }
  if ((cmd === 'refresh' || (cmd === 'headline' && argv.includes('--set'))) && argv.includes('--session') && argv.includes('--go-ahead')) {
    if (!existsSync(val('--session'))) { console.error('usage: the session folder does not exist: ' + val('--session')); return 2 }
    return headlineWrite(cmd === 'refresh' ? 'refresh' : 'set', val('--session'), val('--go-ahead'), cmd === 'headline' ? val('--set') : '')
  }
  if (cmd === 'backfill-email-asks') return backfill(Number(argv.includes('--days') ? val('--days') : 30) || 30, argv.includes('--session') ? val('--session') : undefined, argv.includes('--dry-run'))
  if (cmd === 'sweep' && argv.includes('--out')) return sweep(val('--out'))
  if (cmd === 'apply' && arg && argv.includes('--out')) {
    const r = await apply(arg, { out: val('--out'), press: argv.includes('--press'), triage: argv.includes('--triage-reason') ? val('--triage-reason') : '' })
    console.log(JSON.stringify(r, null, 1))
    const why = r.reasons.join()
    if (/SECURITY STOP/.test(why)) { console.error('SECURITY STOP. Tell the candidate; never retry.'); return 4 }
    return /SIGNED OUT/.test(why) ? 5 : 0
  }
  console.error('usage: naukri.ts login | refresh --session <R> --go-ahead "<line>" | headline --set "<text>" --session <R> --go-ahead "<line>" | hunt-sweep --session <S> | search-sweep --session <S> [--days <n>] [--page <n>] [--abroad] | hunt <row-id> --session <S> --go-ahead "<line>" | search <row-id> --session <S> --go-ahead "<line>" | sweep --out <dir> | search-sweep --out <dir> [--abroad] | backfill-email-asks [--days 30] [--session <S>] [--dry-run] | apply <row-id> --out <dir> [--press] [--triage-reason "<matcher reason>"]')
  return 2
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main(process.argv.slice(2)))
