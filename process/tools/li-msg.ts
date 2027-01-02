// LinkedIn messaging without the messenger and inbox-reader browser work: code sends a reply in an existing thread or a connection
// request, with its note or, for a note: none item, without one, and reads the inbox into files. It uses the Easy Apply script's signed-in Chrome profile, headless.
// `send` is a dry run unless --press. It also sends a first message to an existing connection, a connections-lane item, in a retro run only.
// Other first messages, InMails and email items are not its job: it answers route fallback for them.
// Every selector the runner does not name is a guess. Each is marked GUESS, so a first live run that fails points at it.
import { cpus, tmpdir } from 'node:os'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright-core'
import * as C from '../constants.ts'
import { readDicts, writeDicts } from '../lib/csv.ts'
import { decodeStrict } from '../lib/py.ts'
import { exportPath } from './connections.ts'
import { normaliseCompany } from './dedupe.ts'
import { engine, linkedinClear } from './ea-apply.ts'
import { PROFILE, profileBusy, profileFree } from './li-profile.ts'

const BASE = 'https://www.linkedin.com'
const OVERALL_MS = 1_200_000 // the parent runs the script in the background, so the only limit is a hang; typing 3000 characters takes about 12 minutes
const TEXT_MAX = 3000 // at the typing pace below, 3000 characters take about 12 minutes
const THREADS_MAX = 40

// shortcut: copied from ea-apply.ts, move to a shared module when a fourth script needs it
export function launch(headless: boolean) {
  let executablePath: string | undefined
  if (process.platform === 'darwin' && process.arch === 'x64' && cpus()[0]?.model.startsWith('Apple')) {
    executablePath = join(tmpdir(), 'li-msg-chrome-arm64.sh')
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

// `--wait <seconds>`: how long a command waits for the shared profile before it answers `fallback profile in use`. 0 without the flag. The
// cooldown is read again after a wait, because another script may have started it. `ours` 2026-12-27
let waitMs = 0
async function turn(): Promise<'' | 'busy' | 'cooldown'> {
  if (!profileBusy()) return ''
  if (!(await profileFree(waitMs, (s) => console.error(s)))) return 'busy'
  return linkedinClear() ? '' : 'cooldown'
}

// kind: fallback means nothing was clicked that could send, so the messenger may take the item. stopped means a Send click went
// out and the result is unconfirmed, so nothing may send it again. limit means LinkedIn showed its invitation limit, so the run sends
// no more invitations, and it starts no cooldown and files no finding.
type Kind = 'fallback' | 'security' | 'signedout' | 'stopped' | 'limit'
class Stop extends Error {
  kind: Kind
  constructor(msg: string, kind: Kind = 'fallback') { super(msg); this.kind = kind }
}
const settle = <T>(p: Promise<T>, ms: number): Promise<T | 'PENDING'> => Promise.race([p, new Promise<'PENDING'>((r) => setTimeout(() => r('PENDING'), ms))])
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const between = (a: number, b: number) => a + Math.random() * (b - a)
const first = (s: string) => s.split('\n')[0]
// One account profile view, counted before the profile loads, or a Stop when the day's budget refuses it. stated 2026-11-27 (master)
function profileView() {
  const vt = engine('outreach', 'view-tick', '--kind', 'profile')
  if (vt.code !== 0) throw new Stop('profile view budget: ' + first(vt.out))
}
const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim()

// shortcut: copied from ea-apply.ts, move to a shared module when a fourth script needs it
type Wall = 'security' | 'signedout'
async function wall(p: Page): Promise<Wall | null> {
  const path = new URL(p.url()).pathname
  if (/^\/checkpoint/.test(path)) return 'security'
  if (/^\/(login|uas|authwall)/.test(path)) return 'signedout'
  // visible only: on 26 Nov a messaging page with no challenge tripped this three times, likely on hidden captcha scaffolding
  if (await p.locator('iframe[src*="captcha" i]:visible, [id*="captcha" i]:visible').count().catch(() => 0)) { wallWhy = 'a visible captcha element'; return 'security' }
  const re = /security verification|security check|captcha|verify you.re human|account (is )?restricted|unusual activity/i
  // not a dialog with its own fields: the invitation dialog's note box may hold anything
  const dialogs = (await p.getByRole('dialog').filter({ hasNot: p.locator('input, select, textarea') }).allInnerTexts().catch(() => [])).join(' ').slice(0, 3000)
  const head = (await p.title().catch(() => '')) + ' ' + (await p.locator('h1').allInnerTexts().catch(() => [])).join(' ')
  const hit = re.exec(dialogs + ' ' + head)
  if (hit) wallWhy = `the words "${hit[0]}" in a dialog or heading`
  return hit ? 'security' : null
}
let wallWhy = ''
// LinkedIn's invitation limit notice. Not in wall(): a limit is no security check and starts no cooldown.
const LIMIT_RE = /weekly invitation limit|reached the weekly limit|too many invitations|invitation limit/i // GUESS: not seen live
async function limitWall(p: Page): Promise<boolean> {
  // A chat overlay is no notice: a conversation that mentions an invitation limit must not read as LinkedIn's own.
  const dialogs = (await p.locator('[role="dialog"]:visible:not([class*="msg-"]):not(:has([class*="msg-overlay"])), [role="alertdialog"]:visible').allInnerTexts().catch(() => [])).join(' ').slice(0, 3000)
  const head = (await p.title().catch(() => '')) + ' ' + (await p.locator('h1').allInnerTexts().catch(() => [])).join(' ')
  const hit = LIMIT_RE.exec(dialogs + ' ' + head)
  if (hit) wallWhy = `the words "${hit[0]}" in a dialog or heading`
  return !!hit
}
// The free custom notes are used up: Add a note opens a Premium upsell in place of the note box. artefact 2026-12-27 for the words. It is no
// invitation limit and no wall, so the same request goes out with no note. stated 2026-12-27
const NOTES_OUT_RE = /out of (free )?custom notes/i // the upsell's other line, unlimited personalized invites, may be a promo beside a working note box
const NOTES_OUT = 'free custom notes are used up, so the note was left out'
const limitStop = (p: Page) => new Stop(`INVITATION LIMIT: ${new URL(p.url()).pathname}, ${wallWhy}`, 'limit')
async function checkLimit(p: Page) {
  if (await limitWall(p)) throw limitStop(p)
}
async function checkWall(p: Page) {
  const w = await wall(p)
  if (!w) return
  const path = new URL(p.url()).pathname
  if (w === 'signedout') throw new Stop('SIGNED OUT at ' + path, 'signedout')
  throw new Stop(`SECURITY STOP: ${path}${wallWhy ? ', ' + wallWhy : ''}`, 'security')
}

// shortcut: copied from ea-apply.ts, move to a shared module when a fourth script needs it
// A real mouse click at the control's centre. It checks the page for a wall afterwards.
async function press(page: Page, el: Locator) {
  await el.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {})
  const b = await el.boundingBox({ timeout: 10_000 })
  if (!b) throw new Stop('control not visible')
  await settle(page.mouse.click(b.x + b.width / 2, b.y + b.height / 2), 10_000)
  await checkWall(page)
}

// What a selector that found nothing looked like, so the next edit has something to go on. Message bodies are cut to 150 characters.
async function missSample(page: Page, diag: string[], what: string) {
  if (diag.length >= 3) return
  const buttons = (await page.getByRole('button').evaluateAll((els) => els.slice(0, 15).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30))).catch(() => [] as string[])).filter(Boolean)
  const main = ((await page.locator('main').first().innerText({ timeout: 3000 }).catch(() => '')) as string).replace(/\s+/gu, ' ').slice(0, 150)
  diag.push(`${what} | ${new URL(page.url()).pathname} | buttons: ${buttons.join(' / ')} | main: ${main}`)
}

// ---- typing -------------------------------------------------------------------------------------------------------
// A person's pace: 120 to 300 ms a key, a short stop after a word now and then, a longer one after a sentence. Never Enter: a newline is insertParagraph, and
// LinkedIn may send on Enter. In a textarea (the invitation note) a newline is inserted as text.
async function typeHuman(page: Page, box: Locator, text: string, textarea: boolean) {
  await box.click({ timeout: 5000 })
  await sleep(between(300, 800))
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (i) { if (textarea) await page.keyboard.insertText('\n'); else await page.evaluate(() => document.execCommand('insertParagraph')) }
    for (const ch of lines[i]) {
      await page.keyboard.type(ch)
      await sleep(between(120, 300))
      if (ch === ' ' && Math.random() < 0.2) await sleep(between(300, 900))
      if (/[.!?]/u.test(ch) && Math.random() < 0.3) await sleep(between(500, 1500))
    }
  }
}
const boxText = async (box: Locator): Promise<string> => (await box.evaluate((el) => {
  if (el instanceof HTMLTextAreaElement) return el.value
  const ps = [...el.querySelectorAll('p')]
  return ps.length ? ps.map((p) => p.textContent ?? '').join('\n') : (el as HTMLElement).innerText
}).catch(() => '')).trim()
async function clearBox(page: Page, box: Locator) {
  await box.click({ timeout: 5000 }).catch(() => {})
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
  await page.keyboard.press('Backspace')
}

// ---- the item ------------------------------------------------------------------------------------------------------
// note is 'none' for a bare connect item, which sends with no note and has an empty text file. rank orders the bare sends, 0 for any other item.
type Sent = { n: number; thread_id: string; vanity: string; post_url: string; role_id?: string; channel: string; subject?: string; name: string; company: string; to?: string; attach?: string; text_file: string
  note?: string; lane?: string; rank?: number }
type Outcome = 'sent' | 'dry' | 'fallback' | 'security' | 'stopped' | 'limit'
type Result = {
  item: string; n: number; run: string; channel: string; outcome: Outcome; route: 'script' | 'fallback'; reason: string; dry_run: boolean
  thread_id: string; chars: number; attach: string; pressed: boolean; confirmed: boolean; recorded: boolean; seconds: number; at: string
  notes: string[]; miss_sample: string[]
}

const stageOf = (R: string) => join(resolve(C.REPO, R), C.STAGE_DIR, C.OUTREACH_STAGE)

// The candidate's send word is logged by `outreach log "approval: ..."` before approve runs, and the item is in approved.json only because the
// decision line chose it. A reply needs both, as R10's reply loop says. A prospect connect needs neither, because rule 9 clears it.
// Only a log entry that starts `approval:` counts. approve writes its own line as `approved: send ...`, and an older run's
// `approval: send <nums>, held <nums>` line, written by approve before that rename, is not the candidate's word either.
function approvalLogged(R: string): boolean {
  const notes = readFileSync(join(resolve(C.REPO, R), 'notes.md'), 'utf8')
  const log = notes.split(/^## Log$/mu)[1]?.split(/^## /mu)[0] ?? ''
  return log.split('\n').some((ln) => {
    const m = /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} IST {2}approval:\s*(\S.*)$/u.exec(ln)
    return !!m && !/^send [\d,-]+, held [\d,-]+$/u.test(m[1].trim())
  })
}

async function send(arg: string, R: string, pressIt: boolean): Promise<number> {
  const t0 = Date.now()
  const n = Number(/^(\d+)(\.\w+)?$/u.exec(basename(arg))?.[1])
  if (!n || !R) { console.error('usage: li-msg.ts send <item-file or number> --run <run folder> [--press]'); return 2 }
  const dir = stageOf(R)
  const resPath = join(dir, 'send', `${n}.result.json`)
  const markPath = join(dir, 'send', `${n}.pressed`)
  const res: Result = { item: String(n), n, run: R, channel: '', outcome: 'fallback', route: 'fallback', reason: '', dry_run: !pressIt, thread_id: '', chars: 0, attach: '',
    pressed: false, confirmed: false, recorded: false, seconds: 0, at: '', notes: [], miss_sample: [] }
  let exit = 0, secReason = ''
  let cur: Sent | undefined   // the approved item once it is read
  let overall: ReturnType<typeof setTimeout> | undefined
  const fin = (): number => {
    clearTimeout(overall)
    // after a click that can send, nothing else is true, except LinkedIn's limit notice, which says it refused the invitation
    if (res.pressed && res.outcome !== 'sent' && res.outcome !== 'limit') res.outcome = 'stopped'
    res.seconds = +((Date.now() - t0) / 1000).toFixed(1); res.at = new Date().toISOString()
    res.route = res.outcome === 'fallback' ? 'fallback' : 'script'
    try { mkdirSync(join(dir, 'send'), { recursive: true }); writeFileSync(resPath, JSON.stringify(res, null, 1) + '\n') } catch (e) { console.error('result not written: ' + (e as Error).message) }
    console.log(`LM-RESULT ${res.outcome} ${n} ${res.reason || 'ok'}`)
    return exit
  }
  const fb = (reason: string, code = 0): number => { res.outcome = 'fallback'; res.reason = reason; exit = code; return fin() }
  // The marker is written before the first click that can send. Once it exists the item is never fallback and never pressed again.
  const mark = () => { if (closing) throw new Stop('Chrome is closing, no click was made'); mkdirSync(join(dir, 'send'), { recursive: true }); writeFileSync(markPath, new Date().toISOString() + '\n'); res.pressed = true }
  // After a click that can send, every ending is sent or stopped, except the limit notice. A wall keeps its exit code and its cooldown.
  const wrap = (s: Stop) => {
    if (s.kind === 'security') secReason = s.message
    if (s.kind === 'limit') { res.outcome = 'limit'; res.reason = s.message + (res.pressed ? ', after a click that can send' : '') }
    else if (res.pressed) { res.outcome = 'stopped'; res.reason = `STOPPED: a click that can send went out, then ${s.message}` }
    else { res.outcome = s.kind === 'signedout' ? 'fallback' : s.kind; res.reason = s.message }
    exit = s.kind === 'security' ? 4 : s.kind === 'signedout' ? 5 : s.kind === 'limit' ? 6 : 0
  }
  // The cooldown for a wall, and a finding for /retro for a stopped item or one sent and not recorded. A limit only logs itself:
  // no cooldown and no finding, and the next run tries again.
  const after = () => {
    if (res.outcome === 'limit') { const l = engine('--session', R, 'outreach', 'limit', '--reason', res.reason); if (l.code !== 0) console.error('outreach limit failed: ' + first(l.out)); return }
    if (secReason) { const s = engine('--session', R, 'outreach', 'stop', '--reason', secReason); if (s.code !== 0) console.error('outreach stop failed: ' + first(s.out)) }
    if (res.outcome !== 'stopped' && !res.reason.startsWith('SENT, NOT RECORDED')) return
    // A first message to a connection that may have gone out: put the vanity in the finding and mark the row, so the next pickup holds it.
    const who = cur && cur.lane === 'connections' && cur.vanity ? cur : undefined
    if (who) {
      const m = engine('--session', R, 'outreach', 'record', '--vanity', who.vanity, '--name', who.name, '--company', who.company, '--status', 'drafted', '--lane', 'connections',
                       '--notes', `UNCONFIRMED send ${basename(R)} item ${n}`)
      if (m.code !== 0) console.error('unconfirmed mark failed: ' + first(m.out))
    }
    const f = engine('--session', R, 'finding', 'add', '--json', JSON.stringify({ kind: 'blocked', stage: /-(\w+)$/u.exec(basename(R))?.[1] ?? 'retro', id: `lm-${n}`,
      summary: `LinkedIn item ${n} (${who ? `${res.channel} to ${who.vanity}` : res.channel}) is ${res.outcome === 'stopped' ? 'stopped' : 'sent and not recorded'}: ${res.reason}`.slice(0, 200), evidence: res.reason,
      proposed: { reason: res.reason, action_for_candidate: 'Check the thread or the profile in LinkedIn. Never send this item again until it is settled.' } }))
    if (f.code !== 0) console.error('finding add failed: ' + first(f.out))
  }
  let ctx: Awaited<ReturnType<typeof launch>> | undefined
  let closing = false
  const close = async () => { if (closing || !ctx) return; closing = true; await Promise.race([ctx.close(), sleep(15_000)]) }
  // started at once, so a hang in the checks or the launch is covered too
  overall = setTimeout(async () => {
    wrap(new Stop('overall timeout'))
    await Promise.race([close(), sleep(20_000)]); fin(); after(); process.exit(res.outcome === 'security' ? 4 : 3)
  }, OVERALL_MS)

  const approved = join(dir, 'approved.json')
  if (!existsSync(approved)) return fb('no approved.json in the run')
  const it = (JSON.parse(readFileSync(approved, 'utf8')) as { send: Sent[] }).send.find((s) => s.n === n)
  if (!it) return fb(`item ${n} is not in approved.json`)
  res.channel = it.channel; res.thread_id = it.thread_id; cur = it
  // a sent item needs no second send, and an item that was ever pressed is never pressed again
  const old = existsSync(resPath) ? JSON.parse(readFileSync(resPath, 'utf8')) as Result : null
  if (old?.outcome === 'sent') { res.outcome = 'sent'; res.reason = 'an earlier call: ' + old.reason; res.pressed = old.pressed; res.confirmed = old.confirmed; res.recorded = old.recorded; return fin() }
  if (existsSync(markPath)) { res.outcome = 'stopped'; res.pressed = true; res.reason = 'already pressed once'; return fin() }
  const reply = it.channel !== 'email' && it.channel !== 'inmail' && it.channel !== 'connect' && !!it.thread_id
  // A first message to someone the candidate knows: only a connections item with a vanity and no thread, only in /retro, only on its logged approval.
  // A reason that starts `refused:` ends the item, and the parent records it skipped; it never goes to the messenger. Any other fallback
  // reason is page mechanics, which the messenger may take.
  const firstMsg = it.lane === 'connections' && !!it.vanity && !it.thread_id
  if (firstMsg && it.channel !== 'message') return fb(`refused: a connections item on channel ${it.channel || 'none'}`)
  if (firstMsg && !basename(resolve(C.REPO, R)).endsWith(C.RETRO_SUFFIX)) return fb('refused: a first message to a connection is sent only in a retro run')
  if (!reply && !firstMsg && it.channel !== 'connect') return fb(it.channel === 'email' ? 'email item' : it.channel === 'inmail' ? 'InMail is out of scope' : 'a first message is out of scope')
  // a bare item is a connection request with no note, so its text file is empty, and decided before the empty-text check
  const bare = it.channel === 'connect' && it.note === 'none'
  const textPath = resolve(C.REPO, it.text_file)
  if (!existsSync(textPath)) return fb('text file missing: ' + it.text_file)
  const text = readFileSync(textPath, 'utf8').replace(/\n+$/u, '')
  res.chars = text.length
  if (bare && text.trim()) return fb('a no-note connect item has text in its file')
  if (!bare && !text.trim()) return fb('text file is empty')
  if (text.length > TEXT_MAX) return fb(`text is ${text.length} characters, over the ${TEXT_MAX} that can be typed at a human pace`)
  if (pressIt && reply && !approvalLogged(R)) return fb('no logged approval in the run, so a reply is not pressed')
  if (pressIt && firstMsg && !approvalLogged(R)) return fb('refused: no logged approval in the run, so a first message is not pressed')
  if (!linkedinClear()) { res.outcome = 'security'; res.reason = 'LinkedIn security cooldown is running'; exit = 4; return fin() }
  const mine = await turn()
  if (mine === 'busy') return fb('profile in use')
  if (mine) { res.outcome = 'security'; res.reason = 'LinkedIn security cooldown is running'; exit = 4; return fin() }
  const attach = it.attach ? resolve(C.REPO, it.attach) : ''
  if (attach && !existsSync(attach)) return fb('attachment missing: ' + it.attach)
  res.attach = attach ? basename(attach) : ''

  // outreach check, as the messenger's limit 5 and the prospect rules say
  const checkArgs = reply ? ['--thread', it.thread_id] : it.post_url ? ['--post', it.post_url] : ['--vanity', it.vanity]
  const chk = engine('--session', R, 'outreach', 'check', ...checkArgs)
  const thisRunSent = chk.code === 2 && new RegExp(`session ${basename(R)}\\b`).test(chk.out) && /follow-up none/.test(chk.out)
  if (firstMsg) {
    // Two rows take a first message: a row at drafted (exit 0), and an accepted row with a drafted first message pending (exit 2).
    // A row this run already sent is done. Every other row is refused, a sent row with a follow-up drafted among them.
    const status = /\bstatus (\S+)/u.exec(first(chk.out))?.[1] ?? ''
    if (thisRunSent) { res.outcome = 'sent'; res.reason = 'already sent'; res.confirmed = true; res.recorded = true; return fin() }
    const ok = chk.code === 0 ? status === 'drafted' : chk.code === 2 && status === 'accepted' && /follow-up pending drafted/.test(chk.out)
    if (!ok && (chk.code === 0 || chk.code === 2)) return fb(`refused: the contacted row is not a first message waiting to go: ${first(chk.out).replace(/\s+/gu, ' ')}`)
  } else if (chk.code === 2 && (!reply || thisRunSent)) { res.outcome = 'sent'; res.reason = 'already sent'; res.confirmed = true; res.recorded = true; return fin() }
  if (chk.code !== 0 && chk.code !== 2) return fb('outreach check exited ' + chk.code + ': ' + first(chk.out))
  if (!reply && !it.vanity) return fb('the connect item has no vanity')
  const max = bare || firstMsg ? 0 : Number(/note_max_chars\s+(\d+)/u.exec(engine('outreach', 'prospect-inputs').out)?.[1] ?? 300)
  if (!reply && !firstMsg && !bare && text.length > max) return fb(`note is ${text.length} characters, over prospect.note_max_chars ${max}`)

  try { ctx = await launch(true) } catch (e) { return fb(profileBusy() ? 'profile in use' : 'launch failed: ' + first((e as Error).message)) }
  let page: Page | undefined
  try {
    page = ctx.pages()[0] ?? (await ctx.newPage())
    if (reply) await sendReply(page, it, text, attach, pressIt, res, mark)
    else if (firstMsg) await sendFirst(page, it, text, attach, pressIt, res, mark)
    else await sendConnect(page, it, text, max, bare, pressIt, res, mark)
    if (!pressIt) { res.outcome = 'dry'; res.reason = res.reason || `would send ${text.length} characters${attach ? ' with ' + basename(attach) : ''}` }
    else {
      res.outcome = 'sent'
      const noteLeftOut = res.notes.includes(NOTES_OUT)
      const rec = reply
        ? engine('--session', R, 'outreach', 'record', '--thread', it.thread_id, '--vanity', it.vanity, '--name', it.name, '--company', it.company, '--status', 'sent', '--notes', 'reply sent')
        : firstMsg
        ? engine('--session', R, 'outreach', 'record', '--vanity', it.vanity, '--name', it.name, '--company', it.company, ...(res.thread_id ? ['--thread', res.thread_id] : []),
                 '--status', 'sent', '--lane', 'connections', '--notes', res.thread_id ? 'first message sent' : 'first message sent; thread id not read')
        : engine('--session', R, 'outreach', 'record', ...(it.post_url ? ['--post', it.post_url] : it.role_id ? ['--role', it.role_id] : []), '--vanity', it.vanity, '--name', it.name, '--company', it.company, '--channel', 'connect', '--status', 'sent', '--notes', bare ? 'invitation sent with no note' : noteLeftOut ? `invitation sent with no note: ${NOTES_OUT}` : 'invitation sent')
      res.recorded = rec.code === 0
      res.reason = res.recorded ? (reply ? 'reply sent' : firstMsg ? 'first message sent' : noteLeftOut ? `invitation sent with no note: ${NOTES_OUT}` : 'invitation sent') : `SENT, NOT RECORDED: ${rec.code} ${first(rec.out)}`
    }
  } catch (e) {
    wrap(e instanceof Stop ? e : new Stop('ERROR: ' + first((e as Error).message)))
    if (page && res.outcome === 'fallback') await missSample(page, res.miss_sample, res.reason)
  } finally {
    await close()
  }
  const code = fin()
  after()
  return code
}

// Thread header names, GUESS: the full-page view has the name in a link to the profile, the overlay in its bubble header.
// Only these header elements count. A link elsewhere in main may name the candidate or someone quoted in the thread.
const HEADER_NAME = ['.msg-thread__link-to-profile', 'h2.msg-entity-lockup__entity-title', '.msg-overlay-bubble-header__title', 'a.msg-s-profile-card-one-to-one__profile-link'] // GUESS
const COMPOSER = '.msg-form__contenteditable[role=textbox], div[role=textbox][contenteditable=true]' // runner: .msg-form__contenteditable[role=textbox]; the second is GUESS
const nameMatches = (header: string, name: string): boolean => {
  const h = norm(header), t = norm(name).replace(/[^\p{L}\s]/gu, ' ').split(' ').filter(Boolean)
  return t.length > 0 && h.includes(t[0]) && h.includes(t[t.length - 1])
}

async function sendReply(page: Page, it: Sent, text: string, attach: string, pressIt: boolean, res: Result, mark: () => void) {
  await page.goto(`${BASE}/messaging/thread/${encodeURIComponent(it.thread_id)}/`, { waitUntil: 'domcontentloaded' })
  await checkWall(page)
  const box = page.locator(COMPOSER).first()
  await box.waitFor({ timeout: 25_000 }).catch(async () => {
    // a message request shows Accept and Decline and no box until accepted
    if (await page.getByRole('button', { name: /^accept$/i }).count().catch(() => 0)) return
    await missSample(page, res.miss_sample, 'composer not found'); throw new Stop('composer not found')
  })
  await checkWall(page)
  const names: string[] = []
  for (const s of HEADER_NAME) names.push(...(await page.locator(s).allInnerTexts().catch(() => [])).map((x) => x.split('\n').map((l) => l.trim()).find(Boolean) ?? '').filter(Boolean)) // name line only, as readThread
  if (!names.length) { await missSample(page, res.miss_sample, 'header name not found'); throw new Stop('header name not found') }
  if (!names.some((x) => nameMatches(x, it.name))) throw new Stop(`THREAD MISMATCH: the header names ${names[0].replace(/\s+/gu, ' ').slice(0, 40)}`)
  const accept = page.getByRole('button', { name: /^accept$/i }).first()
  if (await accept.count().catch(() => 0)) {
    if (!pressIt) { res.reason = 'dry run: the thread is a message request, Accept was not clicked'; return }
    await press(page, accept)
    await box.waitFor({ timeout: 15_000 }).catch(() => { throw new Stop('composer did not appear after Accept') })
  }
  // Send and the file chip belong to the composer's own form, never to another button on the page
  const form = box.locator('xpath=ancestor::form[1]')
  if (!(await form.count().catch(() => 0))) { await missSample(page, res.miss_sample, 'composer has no form'); throw new Stop('composer has no form') }
  const sendBtn = form.getByRole('button', { name: /^send$/i }).first() // GUESS: the runner says "click Send"
  const region = page.locator('main').first()
  const tail = norm(text).slice(-80)
  const occurs = async () => (norm(await region.innerText({ timeout: 5000 }).catch(() => '')).split(tail).length - 1)
  const before = await occurs()
  const chips = region.getByText(basename(attach || 'no-attachment'))
  const chipBefore = await chips.count().catch(() => 0) // the same file name may sit in an earlier message
  await sleep(between(3000, 6000)) // the reading pause
  await typeHuman(page, box, text, false)
  if (norm(await boxText(box)) !== norm(text)) { await clearBox(page, box); throw new Stop('typed text does not match the file') }
  if (attach) {
    const docs = page.locator('input[type=file][accept*=".pdf"], input[type=file]:not([accept^="image"])').first() // runner: one input accepts image/*, the other .pdf and others
    for (let a = 0; a < 2 && (await chips.count().catch(() => 0)) <= chipBefore; a++) {
      if (!(await docs.count())) { await clearBox(page, box); throw new Stop('attachment not confirmed: no file input') }
      await docs.setInputFiles(attach)
      await chips.nth(chipBefore).waitFor({ timeout: 8000 }).catch(() => {})
    }
    if ((await chips.count().catch(() => 0)) <= chipBefore) { await clearBox(page, box); throw new Stop('attachment not confirmed') }
  }
  if (!pressIt) {
    await clearBox(page, box)
    if (attach) {
      const rm = form.locator('button[aria-label*="emove" i], button[aria-label*="ismiss" i], button[aria-label*="elete" i]').first() // GUESS
      if (await rm.count().catch(() => 0)) await rm.click({ timeout: 3000 }).catch(() => {})
    }
    await sleep(3000) // LinkedIn saves a draft after a short wait, so look again after it
    if ((await boxText(box)) || (attach && (await chips.count().catch(() => 0)) > chipBefore)) throw new Stop('draft may remain', 'stopped')
    res.reason = ''
    return
  }
  if (!(await sendBtn.isEnabled({ timeout: 5000 }).catch(() => false))) { await clearBox(page, box); throw new Stop('Send button not found or disabled') }
  mark() // before the pause: from here on the result is sent or stopped, and the timer reports stopped
  await sleep(between(800, 2000))
  await press(page, sendBtn)
  // the newest message is ours: the tail of the text appears one more time and the box is empty
  for (let i = 0; i < 15; i++) {
    await sleep(1000)
    if ((await occurs()) > before && !(await boxText(box))) { res.confirmed = true; return }
  }
  throw new Stop('the sent text did not show as the newest message')
}

// The profile page has no h1, so the name is the first segment of document.title, `<Name> | LinkedIn`, after an optional `(<n>) `
// notification count. main h1 and h1 come first, in case LinkedIn brings the heading back. tried holds each source and the first
// 30 characters it gave, for the miss reason. artefact 2026-12-11
async function profileName(page: Page): Promise<{ name: string; tried: string }> {
  const tried: string[] = []
  for (const sel of ['main h1', 'h1']) {
    const loc = page.locator(sel).first()
    const t = (await loc.count().catch(() => 0)) ? first((await loc.innerText({ timeout: 3000 }).catch(() => '')).trim()).trim() : ''
    tried.push(`${sel} "${t.slice(0, 30)}"`)
    if (t) return { name: t, tried: tried.join(', ') }
  }
  const title = await page.title().catch(() => '')
  tried.push(`document.title "${title.slice(0, 30)}"`)
  const cut = title.replace(/^\(\d+\)\s+/u, '')
  const at = cut.indexOf(' | LinkedIn')
  return { name: at > 0 ? cut.slice(0, at).trim() : '', tried: tried.join(', ') }
}

// The top card's controls are anchors, and the card is rendered twice in the DOM, so a control is taken only where it is visible.
// The profile's own More is scoped to main, because the global nav has a More button too. artefact 2026-12-11
const CONNECT_SEL = 'a[aria-label^="Invite " i][aria-label$=" to connect" i]' // artefact 2026-12-11: aria-label "Invite <Name> to connect", text Connect
const MENU_CONNECT_SEL = '[role="menuitem"][aria-label^="Invite " i][aria-label$=" to connect" i]' // artefact 2026-12-11: a[role=menuitem] under the profile's More
const PENDING_SEL = 'a[aria-label^="Pending" i], button[aria-label^="Pending" i]' // artefact 2026-12-11 for the anchor "Pending, click to withdraw ..."; the button is GUESS
const MORE_SEL = 'button[aria-label="More"]' // artefact 2026-12-11: main button[aria-label="More"]
const MESSAGE_SEL = 'a[href*="messaging/compose"]' // artefact 2026-12-11: Message is a link, never a button

// The first visible Connect control under scope whose aria-label names the item's person, so a Connect for anyone else is never clicked.
async function connectFor(scope: Page | Locator, sel: string, name: string): Promise<{ el: Locator | null; hidden: number }> {
  const all = scope.locator(sel)
  let hidden = 0
  for (let i = 0, n = await all.count().catch(() => 0); i < n; i++) {
    const el = all.nth(i)
    const who = /^invite (.+) to connect$/iu.exec(((await el.getAttribute('aria-label').catch(() => '')) ?? '').trim())?.[1] ?? ''
    if (!who || !nameMatches(who, name)) continue
    if (await el.isVisible().catch(() => false)) return { el, hidden }
    hidden++
  }
  return { el: null, hidden }
}

// A connect item, noted or bare (note: none). Without pressIt nothing is clicked: the page is read, and the result is dry. A dry run
// does not close chat overlays or open the More menu; it says it would. A noted item goes out with no note when the free custom notes are used up.
async function sendConnect(page: Page, it: Sent, text: string, max: number, bare: boolean, pressIt: boolean, res: Result, mark: () => void) {
  profileView()
  await page.goto(`${BASE}/in/${encodeURIComponent(it.vanity)}/`, { waitUntil: 'domcontentloaded' })
  await checkWall(page)
  await checkLimit(page) // a limit notice can show before any click
  // the name is in document.title, and the top card's controls come in later
  await page.waitForFunction(() => / \| LinkedIn\s*$/u.test(document.title), undefined, { timeout: 25_000 }).catch(() => {})
  await page.locator(`main ${MORE_SEL}:visible, main ${MESSAGE_SEL}:visible, main ${CONNECT_SEL}:visible`).first().waitFor({ timeout: 15_000 }).catch(() => {})
  await sleep(between(1500, 3000))
  await checkWall(page)
  await checkLimit(page)
  // earlier threads reopen as overlays and cover the top card, so close each (runner quirk 2026-10-28). These close a chat overlay and send nothing.
  // A dry run clicks nothing, so it leaves them open.
  if (pressIt) {
    for (const b of await page.getByRole('button', { name: CLOSE_CHAT_RE }).all()) await b.click({ timeout: 3000 }).catch(() => {})
    await checkLimit(page)
  }
  const { name, tried } = await profileName(page)
  if (!name) { await missSample(page, res.miss_sample, 'profile name not found'); throw new Stop(`profile name not found (tried: ${tried})`) }
  if (!nameMatches(name, it.name)) throw new Stop(`PROFILE MISMATCH: the page names ${name.replace(/\s+/gu, ' ').slice(0, 40)}`)
  const card = page.locator('main').first()
  const degree = /·\s*(1st|2nd|3rd\+?)/u.exec(await card.innerText({ timeout: 5000 }).catch(() => ''))?.[1] ?? 'not shown'
  res.notes.push(`degree: ${degree}`)
  // Pending in either copy of the top card: a request is out already, and clicking Pending withdraws it
  if (await card.locator(PENDING_SEL).count().catch(() => 0)) throw new Stop('the profile already shows Pending')

  let { el: connect, hidden } = await connectFor(card, CONNECT_SEL, it.name)
  let how = 'Connect'
  let menuOpen = false
  const closeMenu = async () => { if (!menuOpen) return; await page.keyboard.press('Escape').catch(() => {}); await sleep(600); menuOpen = false }
  if (!connect) {
    const more = card.locator(`${MORE_SEL}:visible`).first()
    if (await more.count().catch(() => 0)) {
      if (!pressIt) { res.reason = `the page names ${name.replace(/\s+/gu, ' ').slice(0, 40)}, ${degree}; no Connect in the top card, would open More to look`; return }
      await press(page, more) // opens the profile's own More menu, which sends nothing
      menuOpen = true
      await page.locator('[role="menuitem"]:visible').first().waitFor({ timeout: 5000 }).catch(() => {})
      if (await page.locator(`[role="menuitem"][aria-label^="Pending" i]:visible`).count().catch(() => 0)) { await closeMenu(); throw new Stop('the profile already shows Pending') } // GUESS: Pending under More not seen live
      const m = await connectFor(page, MENU_CONNECT_SEL, it.name)
      connect = m.el; hidden += m.hidden
      how = 'More, then Connect'
    }
  }
  if (!connect) {
    await closeMenu()
    if (hidden) throw new Stop('a Connect control for the person is in the page but not visible')
    // Message and no Connect, in the top card or under More: the person is a connection already
    if (await card.locator(MESSAGE_SEL).or(card.getByRole('link', { name: 'Message', exact: true })).count().catch(() => 0)) throw new Stop('already a connection')
    await missSample(page, res.miss_sample, 'no Connect control'); throw new Stop('no Connect button')
  }
  if (!pressIt) {
    await closeMenu()
    res.reason = `the page names ${name.replace(/\s+/gu, ' ').slice(0, 40)}, ${degree}; would click ${how}, then ${bare ? 'Send without a note' : `Add a note, and type ${text.length} characters`}`
    return
  }

  // From here on pressIt is set. The Connect click can send an invitation with no dialog, so the marker goes first.
  // A send shows as a visible Pending control in the top card, which the check above ruled out before the click, or as one more visible
  // toast such as "Invitation sent" or "Your invitation to <Name> was sent" (GUESS) than before the click. Visible only: the card renders twice.
  const toasts = () => page.getByText(/invitation sent|invitation to .* was sent/i).filter({ visible: true }).count().catch(() => 0)
  const toastBefore = await toasts()
  const sentNow = async () => (await card.locator(PENDING_SEL).filter({ visible: true }).count().catch(() => 0)) > 0 || (await toasts()) > toastBefore
  const waitSent = async (ms: number): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) if (await sentNow()) return true
    return sentNow()
  }
  // A limit notice after a click that can send. If the send shows as made, it counts as sent (true), and the next item's page-load
  // check reports the limit for the run. Otherwise LinkedIn refused it, and the result is limit.
  const limitAfter = async (): Promise<boolean> => {
    if (!(await limitWall(page))) return false
    if (await sentNow()) return true
    throw limitStop(page)
  }
  // a send right after the Connect click is the one a bare item wants, and for a noted item it went out with no note
  const early = (): void => { if (!bare) throw new Stop('sent without a note'); res.confirmed = true }
  await sleep(between(1200, 3000))
  mark()
  await press(page, connect)
  if (await limitAfter()) return early()
  const dialog = page.getByRole('dialog').filter({ visible: true }).first()
  const opened = await dialog.waitFor({ timeout: 10_000 }).then(() => true, () => false)
  if (await limitAfter()) return early()
  if (!opened) {
    // no dialog: LinkedIn may have sent the invitation as it was
    if (await waitSent(3000)) return early()
    await missSample(page, res.miss_sample, 'no invitation dialog')
    throw new Stop(bare ? 'no-note send not confirmed' : 'no invitation dialog after Connect')
  }
  const dismiss = async () => { await page.keyboard.press('Escape').catch(() => {}); await sleep(800) }
  // What the dialog says, kept in the result: a free account with no personalized invitations left this month gets one with no Add a note
  const dialogText = async () => (await dialog.innerText({ timeout: 3000 }).catch(() => '')).replace(/\s+/gu, ' ').trim().slice(0, 300)
  if (await dialog.locator('input[type=email], input[name=email]').count().catch(() => 0)) { await dismiss(); throw new Stop('asks for email') } // GUESS
  if (bare) {
    // a note: none item is the one connect that sends with no note; every other connect keeps its note
    const go = dialog.getByRole('button', { name: /send without a note/i }).first() // GUESS: confirmed at the first live send
    if (!(await go.isEnabled({ timeout: 5000 }).catch(() => false))) { await missSample(page, res.miss_sample, 'no Send without a note'); await dismiss(); throw new Stop('no Send without a note control') }
    res.notes.push(`dialog: ${await dialogText()}`)
    await sleep(between(800, 2000))
    await press(page, go)
    if (!(await limitAfter()) && !(await waitSent(15_000)) && !(await limitAfter())) throw new Stop('no-note send not confirmed')
    res.confirmed = true
    return
  }
  const add = dialog.getByRole('button', { name: /add a note/i }).first()
  // The dialog can open before its buttons are in, so the button gets time. On 2026-12-22 and 2026-12-26 a check with no wait stopped 6 noted
  // items, and none had gone out. The dialog is read before it is dismissed, because afterwards nothing shows why.
  // artefact 2026-12-26: the dialog for both of that day's people did hold Add a note, so the missing wait was the cause.
  if (!(await add.waitFor({ timeout: 8000 }).then(() => true, () => false))) {
    const said = await dialogText()
    res.notes.push(`dialog: ${said || 'empty'}`)
    await missSample(page, res.miss_sample, 'no Add a note')
    await dismiss()
    if (await waitSent(2000)) return early()
    const still = !!(await connectFor(card, CONNECT_SEL, it.name)).el
    throw new Stop(`no Add a note control${/personali[sz]ed invitation|custom (invite|invitation|note)/i.test(said) ? ', personalized invitations look used up' : ''}; dialog dismissed, ${still ? 'the profile still shows Connect, so nothing went out' : 'no Pending shows, check the sent invitations page'}`)
  }
  await press(page, add)
  // The note box or the upsell, whichever shows first. The upsell sends nothing, so the profile is loaded again and the request goes out as a
  // bare one. The load closes the upsell, and a Pending on the fresh page stops the item before any second click.
  const upsell = page.getByText(NOTES_OUT_RE).filter({ visible: true }).first()
  const box = page.getByRole('dialog').locator('textarea:visible').first()
  await box.or(upsell).first().waitFor({ timeout: 8000 }).catch(() => {})
  if (!(await box.isVisible().catch(() => false)) && await upsell.isVisible().catch(() => false)) {
    res.notes.push(NOTES_OUT)
    await dismiss()
    return sendConnect(page, it, '', max, true, pressIt, res, mark)
  }
  const note = dialog.locator('textarea').first() // GUESS: textarea#custom-message
  await note.waitFor({ timeout: 8000 }).catch(async () => { await dismiss(); throw new Stop('note box not found') })
  await sleep(between(2500, 5000))
  await typeHuman(page, note, text, true)
  if (norm(await boxText(note)) !== norm(text)) { await clearBox(page, note); await dismiss(); throw new Stop('typed note does not match the file') }
  // the counter reads "<used>/<max>" (GUESS); either the used or the remaining count has to agree with the text
  const counter = /(\d+)\s*\/\s*(\d+)/u.exec(await dialog.innerText({ timeout: 3000 }).catch(() => ''))
  if (counter) {
    const used = Number(counter[1]), cap = Number(counter[2])
    if (used !== text.length && cap - used !== text.length) { await clearBox(page, note); await dismiss(); throw new Stop(`note counter reads ${counter[0]} for ${text.length} characters`) }
    if (cap > max) res.notes.push(`the dialog allows ${cap}, prospect.note_max_chars is ${max}`)
  } else res.notes.push('no note counter found')
  const go = dialog.getByRole('button', { name: /^send( invitation| now)?$/i }).first() // GUESS
  if (!(await go.isEnabled({ timeout: 5000 }).catch(() => false))) { await clearBox(page, note); await dismiss(); throw new Stop('Send button not found or disabled') }
  await sleep(between(800, 2000))
  await press(page, go)
  if (!(await limitAfter()) && !(await waitSent(15_000)) && !(await limitAfter())) throw new Stop('neither "Invitation sent" nor Pending appeared')
  res.confirmed = true
}

// The visible dialog with a message box that names the person, waited for up to 15 seconds. The name comes from its
// "Close your conversation with <Name>" button, or else from the first line of its text. artefact 2026-12-11 for the dialog and the button.
// With no earlier thread the dialog is a composer headed "New message" with a "Close your draft conversation" button. Its one recipient
// is a chip with a "Remove <Name>" button, so the name comes from there, and a composer with no recipient or several is refused. artefact 2026-12-28
const CLOSE_CHAT_RE = /^close your (draft )?conversation/i
const RECIPIENT_RE = /^remove\s+(.+)$/iu
async function recipients(d: Locator): Promise<string[]> {
  const out: string[] = []
  for (const b of await d.getByRole('button', { name: RECIPIENT_RE }).all()) {
    const label = (await b.getAttribute('aria-label', { timeout: 1000 }).catch(() => '')) || (await b.innerText({ timeout: 1000 }).catch(() => ''))
    const who = RECIPIENT_RE.exec(label.replace(/\s+/gu, ' ').trim())?.[1]
    if (who) out.push(who)
  }
  return out
}
async function messageDialog(page: Page, name: string): Promise<Locator | null> {
  const all = page.getByRole('dialog').filter({ visible: true }).filter({ has: page.getByRole('textbox') })
  for (const end = Date.now() + 15_000; Date.now() < end; await sleep(500)) {
    for (let i = 0, n = await all.count().catch(() => 0); i < n; i++) {
      const d = all.nth(i)
      const label = ((await d.locator('button[aria-label^="Close your conversation with" i]').first().getAttribute('aria-label', { timeout: 1000 }).catch(() => '')) ?? '').trim()
      let who = /^close your conversation with (.+)$/iu.exec(label)?.[1] ?? first((await d.innerText({ timeout: 3000 }).catch(() => '')).trim())
      if (/^new message$/iu.test(who.trim())) { const to = await recipients(d); who = to.length === 1 ? to[0] : '' }
      if (who && nameMatches(who, name)) return d
    }
  }
  return null
}

// A first message to an existing 1st-degree connection, from the profile's Message dialog: a connections item in a retro run, which the
// candidate approved. Without pressIt the profile is only read, and Message, the box and Send are never touched. With pressIt the marker goes
// down just before the Send click, the one click that can send, so every ending after it is sent or stopped. Before it an ending is a
// fallback, with the box cleared. A reason that starts `refused:` (the wrong person, or not a connection) ends the item and never goes to
// the messenger. The path stays /in/<vanity>/ while the dialog is open, so the thread id comes from a thread link in the dialog when the
// URL has none. artefact 2026-12-11
async function sendFirst(page: Page, it: Sent, text: string, attach: string, pressIt: boolean, res: Result, mark: () => void) {
  profileView()
  await page.goto(`${BASE}/in/${encodeURIComponent(it.vanity)}/`, { waitUntil: 'domcontentloaded' })
  await checkWall(page)
  await page.waitForFunction(() => / \| LinkedIn\s*$/u.test(document.title), undefined, { timeout: 25_000 }).catch(() => {})
  await page.locator(`main ${MORE_SEL}:visible, main ${MESSAGE_SEL}:visible, main ${CONNECT_SEL}:visible`).first().waitFor({ timeout: 15_000 }).catch(() => {})
  await sleep(between(1500, 3000))
  await checkWall(page)
  const { name, tried } = await profileName(page)
  if (!name) { await missSample(page, res.miss_sample, 'profile name not found'); throw new Stop(`profile name not found (tried: ${tried})`) }
  if (!nameMatches(name, it.name)) throw new Stop(`refused: PROFILE MISMATCH: the page names ${name.replace(/\s+/gu, ' ').slice(0, 40)}`)
  const card = page.locator('main').first()
  const degree = /·\s*(1st|2nd|3rd\+?)/u.exec(await card.innerText({ timeout: 5000 }).catch(() => ''))?.[1] ?? 'not shown'
  res.notes.push(`degree: ${degree}`)
  // A connection three ways: the 1st-degree mark, no Connect or Pending for the person in either copy of the top card, and a visible Message link
  if (degree !== '1st') throw new Stop(`refused: not a 1st-degree connection: degree ${degree}`)
  if (await card.locator(PENDING_SEL).count().catch(() => 0)) throw new Stop('refused: not a 1st-degree connection: the profile shows Pending')
  const conn = await connectFor(card, CONNECT_SEL, it.name)
  if (conn.el || conn.hidden) throw new Stop('refused: not a 1st-degree connection: the profile shows Connect')
  // The draft names a company: the person must work there now, read from the profile's Experience entries marked Present.
  // A draft that names none needs no check. Read before Message is found, because the read scrolls the page.
  if (it.company.trim()) {
    const cur = await readCurrent(page, it.vanity, [it.company])
    res.notes.push(`current: ${cur.state}${cur.present.length ? ` (${cur.present.join(' | ')})` : ''} via ${cur.how}`)
    if (cur.state === 'moved') throw new Stop(`refused: current company mismatch: the draft names ${it.company}, the profile's Present entries show ${cur.present.join(' | ').slice(0, 120)}`)
    if (cur.state === 'none') throw new Stop(`refused: current company mismatch: the draft names ${it.company}, the profile has no Present entry`)
    if (cur.state === 'unread') { await missSample(page, res.miss_sample, 'current company not read'); throw new Stop(`current company not read (${cur.how})`) }
    if (cur.navigated) {
      await page.goto(`${BASE}/in/${encodeURIComponent(it.vanity)}/`, { waitUntil: 'domcontentloaded' })
      await checkWall(page)
      await page.locator(`main ${MORE_SEL}:visible, main ${MESSAGE_SEL}:visible, main ${CONNECT_SEL}:visible`).first().waitFor({ timeout: 15_000 }).catch(() => {})
    }
    await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('main')?.scrollTo?.(0, 0) }).catch(() => {})
    await sleep(between(800, 1600))
  }
  const message = card.locator(MESSAGE_SEL).or(card.getByRole('link', { name: 'Message', exact: true })).filter({ visible: true }).first()
  if (!(await message.count().catch(() => 0))) { await missSample(page, res.miss_sample, 'no Message link'); throw new Stop('no visible Message link') }
  if (!pressIt) {
    res.notes.push(`the page names ${name.replace(/\s+/gu, ' ').slice(0, 40)}`)
    res.reason = `would message ${text.length} chars${attach ? ' with ' + basename(attach) : ''}`
    return
  }

  // From here on pressIt is set. Earlier threads reopen as overlays over the top card; these clicks close a chat overlay and send nothing.
  for (const b of await page.getByRole('button', { name: CLOSE_CHAT_RE }).all()) await b.click({ timeout: 3000 }).catch(() => {})
  await sleep(between(1200, 3000))
  await press(page, message) // opens the dialog, and sends nothing
  const dialog = await messageDialog(page, it.name)
  if (!dialog) { await missSample(page, res.miss_sample, 'no message dialog'); throw new Stop('no message dialog naming the person opened') }
  await checkWall(page)
  const box = dialog.getByRole('textbox').first()
  // a 1st-degree message is free, so any InMail line means this is not the conversation it should be
  if (/\binmail\b/iu.test(await dialog.innerText({ timeout: 5000 }).catch(() => ''))) throw new Stop('the dialog shows an InMail line')
  if (await boxText(box)) throw new Stop('the message box already holds a draft, left as it was')
  const key = norm(text).slice(0, 40)
  const occurs = async () => (norm(await dialog.innerText({ timeout: 5000 }).catch(() => '')).split(key).length - 1)
  const before = await occurs()
  const sendBtn = dialog.getByRole('button', { name: /^send$/i }).first() // artefact 2026-12-11: Send, beside Open send options
  const chip = dialog.getByText(basename(attach || 'no-attachment')).first()
  if (attach && (await chip.count().catch(() => 0))) throw new Stop('the conversation already shows a file with the resume name')
  // Anything that goes wrong between the first key and the Send click clears the box, so no draft of ours is left for the messenger to find.
  try {
    await sleep(between(3000, 6000)) // the reading pause
    await typeHuman(page, box, text, false)
    if (norm(await boxText(box)) !== norm(text)) throw new Stop('typed text does not match the file')
    if (attach) {
      // The dialog holds two file inputs: image/* alone, and one for documents whose accept list also starts with image/*. artefact 2026-12-28
      const docs = dialog.locator('input[type=file][accept*=".pdf"], input[type=file]:not([accept^="image"])').first()
      if (!(await docs.count().catch(() => 0))) { await missSample(page, res.miss_sample, 'no file input in the dialog'); throw new Stop('attachment not confirmed: no file input') }
      await docs.setInputFiles(attach)
      await chip.waitFor({ timeout: 15_000 }).catch(() => {})
      if (!(await chip.count().catch(() => 0))) { await missSample(page, res.miss_sample, 'no file chip in the dialog'); throw new Stop('attachment not confirmed') }
      await sleep(between(1500, 3000))
    }
    if (!(await sendBtn.isEnabled({ timeout: 5000 }).catch(() => false))) throw new Stop('Send button not found or disabled')
  } catch (e) {
    if (attach && (await chip.count().catch(() => 0))) await dialog.getByRole('button', { name: /remove/i }).last().click({ timeout: 3000 }).catch(() => {}) // the file chip comes after a new composer's recipient chip, artefact 2026-12-28
    await clearBox(page, box).catch(() => {})
    const left = await boxText(box).catch(() => '')
    const why = e instanceof Stop ? e.message : 'ERROR: ' + first((e as Error).message)
    throw e instanceof Stop && e.kind !== 'fallback' ? e : new Stop(why + (left ? ', and the box still holds text' : ', box cleared'))
  }
  await sleep(between(800, 2000))
  mark() // just before the Send click: from here on the result is sent or stopped, and the timer reports stopped
  await press(page, sendBtn)
  // ours is the newest message: the start of the text shows once more in the dialog and the box is empty
  for (let i = 0; i < 15 && !res.confirmed; i++) {
    await sleep(1000)
    if ((await occurs()) > before && !(await boxText(box))) res.confirmed = true
  }
  if (!res.confirmed) throw new Stop('the sent text did not show in the conversation')
  const idOf = (href: string): string => {
    const m = /\/messaging\/thread\/([^/?#]+)/u.exec(href)
    try { return m ? decodeURIComponent(m[1]) : '' } catch { return '' }
  }
  let id = idOf(new URL(page.url()).pathname)
  if (!id) for (const a of await dialog.locator('a[href*="/messaging/thread/"]').filter({ visible: true }).all()) { id = idOf((await a.getAttribute('href').catch(() => '')) ?? ''); if (id) break }
  if (id) res.thread_id = id
  else res.notes.push('thread id not read')
}

// ---- the current company ------------------------------------------------------------------------------------------
// The company a connections draft names comes from the Connections page headline, which is often stale: on 2026-12-13 five of ten
// drafts named a company the person had left. So the person's current employers are read from the profile's Experience entries whose
// date range ends in Present, and the draft's company must match one of them. `ours` 2026-12-13
// The section is read as text lines, because LinkedIn has two layouts and neither keeps the company inside one <li>. `ours` 2026-12-15
// A flat entry is: title, `Company · Full-time` (or the company alone), the date range, then location and description. A grouped
// entry (one company, several positions) is a header line with the company, a duration line such as `8 yrs 7 mos`, then each
// position as title, `Full-time`, date range. On 2026-12-15 the grouped positions were <li>s without the header, and a flat list
// had no <li> at all, so every pick read `moved` or `unread`. A Present position's company is looked for in the two lines above
// its date range and in the nearest group header above it. Visually hidden copies repeat lines, so a repeat is dropped.
// GUESS: the section is the one whose heading reads Experience; the /details/experience/ page is the fallback.
type Current = { state: 'ok' | 'moved' | 'none' | 'unread'; present: string[]; how: string; navigated: boolean }
const DATE_RANGE = /\b(?:19|20)\d{2}\s+[-–]\s+(?:Present\b|\S*\s?(?:19|20)\d{2}\b)/u
const DURATION = /(?:^|·\s*)(?:\d+\s+yrs?(?:\s+\d+\s+mos?)?|\d+\s+mos?|less than a year)$/iu
// Headings of the sidebar and footer that follow the section on the details page, where the fallback root is <main>.
const AFTER_SECTION = /^(?:More profiles for you|People you may know|Explore Premium profiles|You might like|People also viewed|About|Accessibility)$/iu

async function experienceLines(page: Page, detail: boolean): Promise<string[] | null> {
  const raw = await page.evaluate((detail) => {
    const main = document.querySelector('main')
    if (!main) return null
    let root: Element | null = document.getElementById('experience')?.closest('section') ?? null
    if (!root) for (const sec of main.querySelectorAll('section')) {
      const h = sec.querySelector('h2, h3, [role=heading]')
      const t = ((h as HTMLElement | null)?.innerText ?? '').split('\n').map((x) => x.trim()).find(Boolean) ?? ''
      if (/^experience$/iu.test(t)) { root = sec; break }
    }
    if (!root && detail) root = main
    return root ? (root as HTMLElement).innerText : null
  }, detail).catch(() => null)
  if (raw == null) return null
  const lines: string[] = []
  for (const l of raw.split('\n').map((x) => x.replace(/\s+/gu, ' ').trim()).filter(Boolean)) {
    if (AFTER_SECTION.test(l)) break
    if (lines[lines.length - 1] !== l) lines.push(l)
  }
  if (/^experience$/iu.test(lines[0] ?? '')) lines.shift()
  return lines
}

// A line names the company when its first part, before any ` · `, normalises to the company or holds it as whole words.
function namesCompany(line: string, company: string): boolean {
  const want = normaliseCompany(company), have = normaliseCompany(line.split(' · ')[0] ?? '')
  if (!want || !have) return false
  const has = (a: string, b: string) => b.length >= 3 && ` ${a} `.includes(` ${b} `)
  return have === want || has(have, want) || has(want, have)
}

function judge(lines: string[], companies: readonly string[], how: string, navigated: boolean): Current {
  const dated = lines.map((l, i) => (DATE_RANGE.test(l) ? i : -1)).filter((i) => i >= 0)
  if (!dated.length) return { state: 'unread', present: [], how: how + ': no dated entry', navigated }
  const present: string[] = []
  let matched = false
  dated.forEach((at, n) => {
    if (!/\bPresent\b/u.test(lines[at])) return
    const prev = n ? dated[n - 1] : -1
    const own = [at - 2, at - 1].filter((i) => i > prev).map((i) => lines[i])
    // The nearest group header above: the line before a duration line. The walk may cross other Present positions of the same
    // group, and stops at a position that ended, because a group lists its newest position first.
    let header = ''
    for (let i = at - 1; i > 0; i--) {
      if (DATE_RANGE.test(lines[i]) && !/\bPresent\b/u.test(lines[i])) break
      if (DURATION.test(lines[i]) && !DATE_RANGE.test(lines[i])) { header = lines[i - 1]; break }
    }
    const heads = [header, ...own].filter((l) => l && l.length <= 120)
    const title = own.find((l) => !DURATION.test(l) && !/^Present$/u.test(l) && l !== header) ?? ''
    present.push([header, title].filter(Boolean).join(' / ').slice(0, 80))
    if (heads.some((l) => companies.some((c) => namesCompany(l, c)))) matched = true
  })
  return { state: matched ? 'ok' : present.length ? 'moved' : 'none', present, how, navigated }
}

// Reads on the open profile page first, scrolling to load the section, then on /details/experience/. The top card's
// "Current company: <name>" button settles a match on its own when the section is not read.
// `companies` is the one company a draft names, or, for a pick with no company, the blocked list. `ok` means one of them matched.
async function readCurrent(page: Page, vanity: string, companies: readonly string[]): Promise<Current> {
  const topLabel = async () => ((await page.locator('main button[aria-label^="Current company:" i]').first().getAttribute('aria-label', { timeout: 2000 }).catch(() => '')) ?? '')
  for (let i = 0; i < 4; i++) {
    const got = await experienceLines(page, false)
    if (got && got.length) { const j = judge(got, companies, 'profile Experience', false); if (j.state !== 'unread') return j }
    await page.evaluate((y) => { window.scrollBy(0, y); const m = document.querySelector('main'); if (m && m.scrollHeight > m.clientHeight) m.scrollBy(0, y) }, 900).catch(() => {})
    await sleep(between(1200, 2400))
  }
  const top = /^current company:\s*(.+?)(?:\.\s*click.*)?$/iu.exec((await topLabel()).trim())?.[1] ?? ''
  if (top && companies.some((c) => namesCompany(top, c))) return { state: 'ok', present: [top], how: 'top card', navigated: false }
  await sleep(between(2000, 4000))
  await page.goto(`${BASE}/in/${encodeURIComponent(vanity)}/details/experience/`, { waitUntil: 'domcontentloaded' })
  await checkWall(page)
  await page.locator('main').getByText(/\b(?:19|20)\d{2}\s+[-–]\s+/u).first().waitFor({ timeout: 15_000 }).catch(() => {})
  await sleep(between(1500, 3000))
  const got = await experienceLines(page, true)
  const j = got && got.length ? judge(got, companies, 'details/experience', true) : { state: 'unread' as const, present: [], how: 'details/experience: no entries', navigated: true }
  // The top card names a company the draft does not: that is a mismatch even when the section could not be read.
  if (j.state === 'unread' && top) return { state: 'moved', present: [top], how: 'top card', navigated: true }
  return j
}

// The check before drafting, for O1d: reads the picks `outreach connections` printed (saved to a file) and visits each pick's profile
// in the script's headless Chrome, at a human pace. It opens nothing else, clicks nothing and records nothing in contacted.csv. It prints
// one line per pick, `CURRENT <vanity> ok|moved|none|unread|nocompany|blocked <detail>`, writes the same as JSON to the run's
// .stage/connections-current.json, and ends with `LM-RESULT current <n> read, <ok> ok, <moved> moved, <none> none, <unread> unread`.
// The post-reader drafts only an `ok` or `nocompany` pick. `ours` 2026-12-13
// A pick with no company is read too, against search.blocked_companies: `blocked` when a Present entry is at one of them, `nocompany`
// when none is, `unread` when the profile gave no answer. With an empty blocked list it is `nocompany` with no page load. `ours` 2026-12-28
async function current(picksPath: string, R: string): Promise<number> {
  const out = (s: string) => console.log(s)
  if (!existsSync(picksPath)) { console.error('picks file missing: ' + picksPath); return 2 }
  const picks: { vanity: string; company: string }[] = []
  for (const l of readFileSync(picksPath, 'utf8').split('\n')) {
    const m = /^\d+\.\s+group \S+\s+vanity (\S+)\s+name .*?\s+company (.+?)\s+position /u.exec(l)
    if (m) picks.push({ vanity: m[1], company: m[2] === '-' ? '' : m[2].trim() })
  }
  if (!picks.length) { out('LM-RESULT current 0 read'); return 0 }
  if (!linkedinClear()) { out('LM-RESULT fallback security cooldown is running'); return 4 }
  const mine = await turn()
  if (mine) { out(`LM-RESULT fallback ${mine === 'busy' ? 'profile in use' : 'security cooldown is running'}`); return mine === 'busy' ? 3 : 4 }
  let ctx: Awaited<ReturnType<typeof launch>>
  try { ctx = await launch(true) } catch (e) { out(`LM-RESULT fallback ${profileBusy() ? 'profile in use' : 'launch failed: ' + first((e as Error).message)}`); return 3 }
  let closing = false
  const close = async () => { if (closing) return; closing = true; await Promise.race([ctx.close(), sleep(15_000)]) }
  const results: Record<string, { company: string; state: string; present: string[]; how: string }> = {}
  const save = () => {
    try { const d = join(resolve(C.REPO, R), C.STAGE_DIR); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'connections-current.json'), JSON.stringify(results, null, 1) + '\n') }
    catch (e) { console.error('connections-current.json not written: ' + (e as Error).message) }
  }
  const overall = setTimeout(async () => { save(); await Promise.race([close(), sleep(20_000)]); out('LM-RESULT fallback timeout'); process.exit(3) }, OVERALL_MS)
  let code = 0, line = ''
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage())
    let visited = 0
    for (const p of picks) {
      const blockedList = C.cfg().blocked_companies
      if (!p.company && !blockedList.length) { results[p.vanity] = { company: '', state: 'nocompany', present: [], how: 'no company named' }; out(`CURRENT ${p.vanity} nocompany`); continue }
      if (visited++) await sleep(between(4000, 9000))
      await page.goto(`${BASE}/in/${encodeURIComponent(p.vanity)}/`, { waitUntil: 'domcontentloaded' })
      await checkWall(page)
      await page.waitForFunction(() => / \| LinkedIn\s*$/u.test(document.title), undefined, { timeout: 25_000 }).catch(() => {})
      await sleep(between(1500, 3000))
      let r: Current
      try { r = await readCurrent(page, p.vanity, p.company ? [p.company] : blockedList) } catch (e) { if (e instanceof Stop && e.kind !== 'fallback') throw e; r = { state: 'unread', present: [], how: 'ERROR: ' + first((e as Error).message), navigated: false } }
      const state = p.company || r.state === 'unread' ? r.state : r.state === 'ok' ? 'blocked' : 'nocompany'
      results[p.vanity] = { company: p.company, state, present: r.present, how: r.how }
      out(`CURRENT ${p.vanity} ${state} names ${p.company || '-'}${r.present.length ? `; Present: ${r.present.join(' | ')}` : ''}; via ${r.how}`)
    }
    const n = (s: string) => Object.values(results).filter((x) => x.state === s).length
    line = `LM-RESULT current ${visited} read, ${n('ok')} ok, ${n('moved')} moved, ${n('none')} none, ${n('unread')} unread, ${n('nocompany')} nocompany, ${n('blocked')} blocked`
  } catch (e) {
    const s = e instanceof Stop ? e : new Stop('ERROR: ' + first((e as Error).message))
    if (s.kind === 'security') {
      const r = engine('--session', R, 'outreach', 'stop', '--reason', s.message); if (r.code !== 0) console.error('outreach stop failed: ' + first(r.out))
      line = 'LM-RESULT security ' + s.message; code = 4
    } else { line = `LM-RESULT fallback ${s.message}`; code = s.kind === 'signedout' ? 5 : 3 }
  } finally { clearTimeout(overall); save(); await close() }
  out(line)
  return code
}

// ---- the inbox -----------------------------------------------------------------------------------------------------
type Card = { id: string; name: string; unread: boolean; sponsored: boolean; tab: string }

async function readCards(page: Page, tab: string): Promise<Card[]> {
  return page.evaluate((tabName) => {
    const items = [...document.querySelectorAll('li[class*="msg-conversation"], li[class*="conversation-listitem"]')] // GUESS
    return items.map((li) => {
      const a = li.querySelector('a[href*="/messaging/thread/"]') as HTMLAnchorElement | null // GUESS
      const id = a ? decodeURIComponent(/\/messaging\/thread\/([^/?#]+)/u.exec(a.getAttribute('href') ?? '')?.[1] ?? '') : ''
      const name = (li.querySelector('[class*="participant-names"], h3') as HTMLElement | null)?.innerText.trim() ?? ''
      const unread = !!li.querySelector('[class*="unread-count"], [class*="unread-dot"], [class*="notification-badge--show"]') || /unread/i.test(li.getAttribute('aria-label') ?? '') // GUESS
      return { id, name, unread, sponsored: /sponsored/i.test((li as HTMLElement).innerText), tab: tabName }
    }).filter((c) => c.name || c.id)
  }, tab)
}

// Scrolls the virtualised list and collects every card on the way, because a card scrolled out of sight leaves the DOM.
async function collect(page: Page, tab: string, into: Map<string, Card>, diag: string[]) {
  let still = 0
  for (let round = 0; round < 25 && still < 3; round++) {
    const cards = await readCards(page, tab)
    const sizeBefore = into.size
    for (const c of cards) { const k = c.id || 'name:' + norm(c.name); if (!into.has(k)) into.set(k, c) }
    still = into.size === sizeBefore ? still + 1 : 0
    if (!cards.length && round === 0) { await missSample(page, diag, 'no conversation cards'); return }
    await page.evaluate(() => {
      const li = document.querySelector('li[class*="msg-conversation"], li[class*="conversation-listitem"]')
      for (let el = li?.parentElement ?? null; el; el = el.parentElement) { if (el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY)) { el.scrollTop = el.scrollHeight; return } }
    })
    await sleep(between(1200, 2200))
  }
}

const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/gu, '_')

// One thread file in the shape of the Gmail staging (mail thread): a `# <who>` line, `key: value` lines, then `## <sender> | <time>` for each message.
async function readThread(page: Page, id: string, set: string, card: Card | undefined, diag: string[]): Promise<string> {
  await page.goto(`${BASE}/messaging/thread/${encodeURIComponent(id)}/`, { waitUntil: 'domcontentloaded' })
  await checkWall(page)
  await page.locator('[class*="msg-s-message-list"], main').first().waitFor({ timeout: 20_000 }).catch(() => {})
  await sleep(between(1500, 3000))
  await checkWall(page)
  const t = await page.evaluate(() => {
    const txt = (sel: string) => (document.querySelector(sel) as HTMLElement | null)?.innerText.replace(/\s+/gu, ' ').trim() ?? ''
    const link = document.querySelector('.msg-thread__link-to-profile[href*="/in/"], [class*="msg-entity-lockup"] a[href*="/in/"], [class*="msg-title-bar"] a[href*="/in/"]') as HTMLAnchorElement | null // GUESS: the header's own link only
    // innerText puts the name and the headline on separate lines, so the name is the first non-empty line
    const first1 = (sel: string) => ((document.querySelector(sel) as HTMLElement | null)?.innerText ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? ''
    const name = first1('.msg-thread__link-to-profile') || first1('h2.msg-entity-lockup__entity-title') || (link?.innerText ?? '').split('\n').map((l) => l.trim()).find(Boolean) || '' // GUESS
    const headline = txt('.msg-entity-lockup__entity-info') || txt('.msg-s-profile-card__headline') || txt('.msg-thread__link-to-profile + *') // GUESS
    let who = ''
    const msgs: { from: string; at: string; text: string }[] = []
    for (const ev of document.querySelectorAll('.msg-s-message-list__event, li[class*="msg-s-event-listitem"]')) { // GUESS
      const g = (ev.querySelector('.msg-s-message-group__name') as HTMLElement | null)?.innerText.trim(); if (g) who = g
      const at = (ev.querySelector('time, .msg-s-message-group__timestamp, .msg-s-message-list__time-heading') as HTMLElement | null)?.innerText.trim() ?? ''
      const body = (ev.querySelector('.msg-s-event-listitem__body, [class*="event-listitem__body"]') as HTMLElement | null)?.innerText.trim() ?? ''
      const attached = [...ev.querySelectorAll('[class*="attachment"]')].map((a) => (a as HTMLElement).innerText.replace(/\s+/gu, ' ').trim()).filter(Boolean)
      if (body || attached.length) msgs.push({ from: who, at, text: [body, ...attached.map((a) => '[attachment] ' + a)].filter(Boolean).join('\n') })
    }
    const main = (document.querySelector('main') as HTMLElement | null)?.innerText ?? ''
    return { name, headline, vanity: /\/in\/([^/?#]+)/u.exec(link?.getAttribute('href') ?? '')?.[1] ?? '', msgs, main,
      request: !!Array.from(document.querySelectorAll('button')).find((b) => /^accept$/i.test(b.innerText.trim())), inmail: /inmail/i.test(main.slice(0, 4000)) }
  })
  // fallback: a one-line header with the headline glued on
  if (t.headline && t.name.endsWith(t.headline)) t.name = t.name.slice(0, -t.headline.length).trim()
  const lines = [`# ${t.name || card?.name || id}`, '', 'source: linkedin', `thread: ${id}`, `url: ${BASE}/messaging/thread/${encodeURIComponent(id)}/`, `name: ${t.name || card?.name || ''}`,
    `headline: ${t.headline}`, `vanity: ${decodeURIComponent(t.vanity)}`, `set: ${set}`, `unread: ${card?.unread ? 'yes' : 'no'}`, `tab: ${card?.tab ?? ''}`,
    `sponsored: ${card?.sponsored ? 'yes' : 'no'}`, `message_request: ${t.request ? 'yes' : 'no'}`, `inmail: ${t.inmail ? 'yes' : 'no'}`]
  if (!t.msgs.length) {
    await missSample(page, diag, 'no message events')
    lines.push('', '## raw page text (the message selectors found nothing)', '', t.main.replace(/\n{3,}/gu, '\n\n').trim())
  }
  for (const m of t.msgs) lines.push('', `## ${m.from} | ${m.at}`, '', m.text)
  return lines.join('\n') + '\n'
}

// The thread ids on `outreach drafted` or `outreach recent-sent`. A line keys on `thread:<id>`. A gmail: or email: id is not LinkedIn's,
// and a drafted line with a post and no (follow-up) mark is a prospect row, which the reader leaves alone.
function listed(sub: 'drafted' | 'recent-sent'): string[] {
  return engine('outreach', sub).out.split('\n').filter((l) => /^thread:/.test(l) && !/^thread:(gmail|email):/.test(l) && !(sub === 'drafted' && / post http/.test(l) && !/\(follow-up\)/.test(l)))
    .map((l) => /^thread:(\S+)/.exec(l)![1])
}

async function inbox(R: string): Promise<number> {
  if (!R) { console.error('usage: li-msg.ts inbox --run <run folder>'); return 2 }
  const t0 = Date.now()
  const out = (s: string) => console.log(s)
  const outDir = join(resolve(C.REPO, R), C.STAGE_DIR, 'mail')
  const diag: string[] = []
  if (!linkedinClear()) { out('LM-INBOX fallback security cooldown is running'); return 0 }
  const mine = await turn()
  if (mine) { out(`LM-INBOX fallback ${mine === 'busy' ? 'profile in use' : 'security cooldown is running'}`); return 0 }
  let ctx: Awaited<ReturnType<typeof launch>>
  try { ctx = await launch(true) } catch (e) { out(`LM-INBOX fallback ${profileBusy() ? 'profile in use' : 'launch failed: ' + first((e as Error).message)}`); return 0 }
  let closing = false, written = 0
  const close = async () => { if (closing) return; closing = true; await Promise.race([ctx.close(), sleep(15_000)]) }
  const overall = setTimeout(async () => { await Promise.race([close(), sleep(20_000)]); out(`LM-INBOX fallback timeout after ${written} threads`); process.exit(3) }, OVERALL_MS) // 20 minutes, a hang only: the parent runs this in the background
  const report = (path: string, extra: object) => writeFileSync(path, JSON.stringify({ at: new Date().toISOString(), seconds: +((Date.now() - t0) / 1000).toFixed(1), miss_sample: diag, ...extra }, null, 1) + '\n')
  const indexPath = join(resolve(C.REPO, R), C.STAGE_DIR, 'linkedin-inbox.json')
  mkdirSync(join(resolve(C.REPO, R), C.STAGE_DIR), { recursive: true })
  let code = 0, line = ''
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage())
    await page.goto(`${BASE}/messaging/`, { waitUntil: 'domcontentloaded' })
    await checkWall(page)
    await page.locator('li[class*="msg-conversation"], li[class*="conversation-listitem"]').first().waitFor({ timeout: 25_000 }).catch(() => {}) // GUESS
    // every unread sender goes down before any thread opens, because opening one marks it read
    const cards = new Map<string, Card>()
    // LinkedIn may open the newest thread by itself on this page, which marks it read. Read the list once at once and write what it shows, before anything else.
    const firstCards = await readCards(page, 'focused')
    report(indexPath, { stage: 'first read of the list, before any scroll or thread', cards: firstCards.length, unread: firstCards.filter((c) => c.unread).map((c) => ({ name: c.name, id: c.id, sponsored: c.sponsored })) })
    const auto = /^\/messaging\/thread\/([^/?#]+)/u.exec(new URL(page.url()).pathname)?.[1]
    if (auto) diag.push(`LinkedIn opened thread ${decodeURIComponent(auto)} on its own, so its unread mark may have cleared before the read`)
    await collect(page, 'focused', cards, diag)
    {
      const area = page.locator('main, [class*="msg-conversations-container"]').first() // the messaging list's area, never the whole page
      const el = area.getByRole('tab', { name: /^other$/i }).or(area.getByRole('button', { name: /^other$/i })).or(area.getByRole('link', { name: /^other$/i })).first()
      if (!(await el.count().catch(() => 0))) diag.push('no Other tab found')
      else {
        await el.click({ timeout: 5000 }).catch(() => {}); await sleep(between(1500, 2500)); await checkWall(page)
        await collect(page, 'other', cards, diag)
      }
    }
    const unread = [...cards.values()].filter((c) => c.unread)
    const drafted = listed('drafted'), recent = listed('recent-sent')
    mkdirSync(outDir, { recursive: true })
    report(indexPath, { cards: cards.size, unread: unread.map((c) => ({ name: c.name, id: c.id, tab: c.tab, sponsored: c.sponsored })), drafted, recent_sent: recent })
    // thread ids: from the list's links; a card with no link in the list is opened by name, which marks it read, after the index above is written
    const todo = new Map<string, { set: string; card?: Card }>()
    for (const c of unread) if (c.id) todo.set(c.id, { set: 'unread', card: c })
    if (auto && !todo.has(decodeURIComponent(auto))) todo.set(decodeURIComponent(auto), { set: 'auto-opened', card: cards.get(decodeURIComponent(auto)) })
    for (const id of drafted) if (!todo.has(id)) todo.set(id, { set: 'drafted', card: cards.get(id) })
    for (const id of recent) if (!todo.has(id)) todo.set(id, { set: 'recent-sent', card: cards.get(id) })
    const noId = unread.filter((c) => !c.id)
    if (noId.length) diag.push(`${noId.length} unread cards carry no thread link: ${noId.map((c) => c.name).join(', ').slice(0, 200)}`)
    for (const [id, v] of [...todo].slice(0, THREADS_MAX)) {
      writeFileSync(join(outDir, `linkedin-${safe(id)}.md`), await readThread(page, id, v.set, v.card, diag))
      written++
      await sleep(between(2000, 5000))
    }
    report(indexPath, { cards: cards.size, unread: unread.map((c) => ({ name: c.name, id: c.id, tab: c.tab, sponsored: c.sponsored })), drafted, recent_sent: recent, written, no_link: noId.map((c) => c.name) })
    line = noId.length || !cards.size ? `LM-INBOX fallback ${cards.size ? noId.length + ' unread threads have no link in the list' : 'no conversation cards found'}` : `LM-INBOX ok ${written}`
  } catch (e) {
    const s = e instanceof Stop ? e : new Stop('ERROR: ' + first((e as Error).message))
    if (s.kind === 'security') {
      const r = engine('--session', R, 'outreach', 'stop', '--reason', s.message); if (r.code !== 0) console.error('outreach stop failed: ' + first(r.out))
      line = 'LM-INBOX security ' + s.message; code = 4
    } else { line = `LM-INBOX fallback ${s.message}`; code = s.kind === 'signedout' ? 5 : 0 }
  } finally { clearTimeout(overall); await close() }
  out(line)
  return code
}

// The acceptance check: the Connections page lists the candidate's connections newest first, each card with its /in/ link and
// "Connected on <Month> <d>, <yyyy>". Every pending connect row whose vanity shows there is recorded accepted. It clicks nothing but
// a scroll of <main>, which is the scroll container. artefact 2026-12-11
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const CONNECTED_RE = /Connected on ([A-Za-z]+) (\d{1,2}), (\d{4})/u
const ymd = (m: string, d: string, y: string): string | null => {
  const i = MONTHS.indexOf(m.toLowerCase())
  return i < 0 ? null : `${y}-${String(i + 1).padStart(2, '0')}-${d.padStart(2, '0')}`
}
const vanityOf = (href: string): string => {
  const m = /\/in\/([^/?#]+)/u.exec(href)
  if (!m) return ''
  let v = m[1]
  try { v = decodeURIComponent(v) } catch { /* keep as written */ }
  return v.toLowerCase().replace(/^\/+|\/+$/gu, '')
}

async function accepted(R: string): Promise<number> {
  if (!R) { console.error('usage: li-msg.ts accepted --run <run folder>'); return 2 }
  const out = (s: string) => console.log(s)
  if (!linkedinClear()) { out('LM-RESULT fallback security cooldown is running'); return 4 }
  const pend = engine('outreach', 'pending-connects')
  if (pend.code !== 0) { out('LM-RESULT fallback pending-connects failed: ' + first(pend.out)); return 3 }
  const pending = new Map<string, string>()
  for (const l of pend.out.split('\n')) { const m = /^(\S+) (\d{4}-\d{2}-\d{2})$/u.exec(l.trim()); if (m) pending.set(m[1], m[2]) }
  if (!pending.size) { out('LM-RESULT accepted 0 nothing pending'); return 0 }
  const oldest = [...pending.values()].sort()[0]
  const mine = await turn()
  if (mine) { out(`LM-RESULT fallback ${mine === 'busy' ? 'profile in use' : 'security cooldown is running'}`); return mine === 'busy' ? 3 : 4 }
  let ctx: Awaited<ReturnType<typeof launch>>
  try { ctx = await launch(true) } catch (e) { out(`LM-RESULT fallback ${profileBusy() ? 'profile in use' : 'launch failed: ' + first((e as Error).message)}`); return 3 }
  let closing = false
  const close = async () => { if (closing) return; closing = true; await Promise.race([ctx.close(), sleep(15_000)]) }
  const overall = setTimeout(async () => { await Promise.race([close(), sleep(20_000)]); out('LM-RESULT fallback timeout'); process.exit(3) }, 300_000)
  let code = 0, line = ''
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage())
    await page.goto(`${BASE}/mynetwork/invite-connect/connections/`, { waitUntil: 'domcontentloaded' })
    await checkWall(page)
    await page.locator('a[href*="/in/"]').first().waitFor({ timeout: 25_000 }).catch(() => {})
    const seen = new Set<string>(), hits = new Set<string>()
    let cards = 0
    for (let round = 0; round <= 10; round++) {
      await checkWall(page)
      const read = await page.evaluate(() => {
        const res: { href: string; text: string }[] = [], done = new Set<string>()
        for (const a of Array.from(document.querySelectorAll('a[href*="/in/"]'))) {
          const href = (a as HTMLAnchorElement).getAttribute('href') ?? ''
          let el: Element | null = a
          for (let i = 0; i < 8 && el && !/Connected on/.test(el.textContent ?? ''); i++) el = el.parentElement
          if (!el || done.has(href)) continue
          done.add(href); res.push({ href, text: el.textContent ?? '' })
        }
        return res
      })
      let fresh = 0, stop = false
      for (const c of read) {
        const v = vanityOf(c.href)
        if (!v || seen.has(v)) continue
        seen.add(v); fresh++; cards++
        const m = CONNECTED_RE.exec(c.text)
        const day = m ? ymd(m[1], m[2], m[3]) : null
        if (day && day < oldest) { stop = true; break }
        if (pending.has(v)) hits.add(v)
      }
      if (stop || !fresh || round === 10) break
      await page.locator('main').first().evaluate((el) => { el.scrollTop = el.scrollHeight })
      await sleep(between(3500, 5000))
    }
    if (!cards) throw new Stop('no cards read from the connections page')
    let n = 0
    for (const v of hits) {
      const r = engine('--session', R, 'outreach', 'record', '--vanity', v, '--status', 'accepted', '--notes', 'accepted (connections page)')
      if (r.code === 0) n++; else console.error(`record failed (exit ${r.code}): ${first(r.out)}`)
    }
    line = `LM-RESULT accepted ${n} (${pending.size} pending, scanned ${cards} cards)`
  } catch (e) {
    const s = e instanceof Stop ? e : new Stop('ERROR: ' + first((e as Error).message))
    if (s.kind === 'security') {
      const r = engine('--session', R, 'outreach', 'stop', '--reason', s.message); if (r.code !== 0) console.error('outreach stop failed: ' + first(r.out))
      line = 'LM-RESULT security ' + s.message; code = 4
    } else { line = `LM-RESULT fallback ${s.message}`; code = s.kind === 'signedout' ? 5 : 3 }
  } finally { clearTimeout(overall); await close() }
  out(line)
  return code
}

// The connections read: the same Connections page, read for the connections lane. It writes the profile's Connections.csv in the
// export's columns plus Headline, so the lane has a company and a position without LinkedIn's export. It clicks nothing but a
// "Show more results" or "Load more" button, which only loads more of the list, and it opens no profile. artefact 2026-12-13
const CONN_COLS = ['First Name', 'Last Name', 'URL', 'Email Address', 'Company', 'Position', 'Connected On', 'Headline'] as const
const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const CONN_MORE = /^(show more results|load more|show more)$/iu
const CONN_OVERALL_MS = 300_000
// "<role> at <company>", "<role> @ <company>" or "<role> @<company>". Only the first segment is read, a segment ends at "|", "||", "·" or "•",
// and the LAST at/@ in it splits role from company. The company stops at an "Ex-" note, as in "Brevo ( Formerly X) l Ex- Y".
export function parseHeadline(h: string): { position: string; company: string } {
  const seg = (h.trim().split(/\s*(?:\|+|·|•)\s*/u)[0] ?? '').trim()
  let at = -1, len = 0
  for (const m of seg.matchAll(/\s+at\s+|\s+@\s*/giu)) { at = m.index!; len = m[0].length }
  if (at < 0) return { position: seg, company: '' }
  const co = seg.slice(at + len)
  const ex = /\s(?:l|\||,)?\s*ex[-\s]/iu.exec(co)
  return { position: seg.slice(0, at).trim(), company: (ex ? co.slice(0, ex.index) : co).trim() }
}
const connDate = (text: string): string => {
  const m = CONNECTED_RE.exec(text)
  const i = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1
  return m && i >= 0 ? `${m[2].padStart(2, '0')} ${MON3[i]} ${m[3]}` : ''
}

// --new is the daily read once the list holds everyone: the page lists the newest first, so it stops at a run of this many known cards.
const CONN_KNOWN_RUN = 40

async function connections(max: number, outPath: string, R: string, newOnly = false): Promise<number> {
  const out = (s: string) => console.log(s)
  if (!linkedinClear()) { out('LM-RESULT fallback security cooldown is running'); return 4 }
  const mine = await turn()
  if (mine) { out(`LM-RESULT fallback ${mine === 'busy' ? 'profile in use' : 'security cooldown is running'}`); return mine === 'busy' ? 3 : 4 }
  let ctx: Awaited<ReturnType<typeof launch>>
  try { ctx = await launch(true) } catch (e) { out(`LM-RESULT fallback ${profileBusy() ? 'profile in use' : 'launch failed: ' + first((e as Error).message)}`); return 3 }
  let closing = false
  const close = async () => { if (closing) return; closing = true; await Promise.race([ctx.close(), sleep(15_000)]) }
  const soft = Date.now() + CONN_OVERALL_MS - 30_000 // the same start as the hard exit below
  const overall = setTimeout(async () => { await Promise.race([close(), sleep(20_000)]); out('LM-RESULT fallback timeout'); process.exit(3) }, CONN_OVERALL_MS)
  let code = 0, line = ''
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage())
    await page.goto(`${BASE}/mynetwork/invite-connect/connections/`, { waitUntil: 'domcontentloaded' })
    await checkWall(page)
    await page.locator('a[href*="/in/"]').first().waitFor({ timeout: 25_000 }).catch(() => {})
    const got = new Map<string, Record<string, string>>()
    // The list this command wrote earlier. Its vanities are the known set, which the read passes quickly and refreshes.
    let oldText = '', oldCols: string[] = [], oldRows: Record<string, string | undefined>[] = []
    if (existsSync(outPath)) {
      oldText = decodeStrict(readFileSync(outPath))
      if (oldText.charCodeAt(0) === 0xfeff) oldText = oldText.slice(1)
      const at = oldText.split(/\r?\n/u).findIndex((l) => l.startsWith('First Name,Last Name,URL'))
      if (at >= 0) { const d = readDicts(oldText.split(/\r?\n/u).slice(at).join('\n')); oldCols = d.cols; oldRows = d.rows }
    }
    const known = new Set<string>()
    if (oldCols.includes('Headline')) for (const r of oldRows) { const v = vanityOf(r['URL'] ?? ''); if (v) known.add(v) }
    const oldBy = new Map<string, Record<string, string | undefined>>()
    if (oldCols.includes('Headline')) for (const r of oldRows) { const v = vanityOf(r['URL'] ?? ''); if (v) oldBy.set(v, r) }
    const linked = new Set<string>()
    let caughtUp = false
    let idle = 0, timedOut = false, newN = 0, pageTotal = 0, strictEnd = false, idleH = -1
    for (let round = 0; round < 400; round++) {
      if (Date.now() > soft) { timedOut = true; break }
      await checkWall(page)
      const { cards: read, links } = await page.evaluate(() => {
        const main = document.querySelector('main')
        if (!main) return { cards: [] as { href: string; name: string; headline: string; text: string }[], links: [] as string[] }
        const van = (h: string) => /\/in\/([^/?#]+)/.exec(h)?.[1]?.toLowerCase() ?? ''
        const best = new Map<string, { href: string; name: string; headline: string; text: string }>()
        // Only links inside <main> count, and a card is an ancestor that holds exactly one distinct /in/ vanity.
        for (const a of Array.from(main.querySelectorAll('a[href*="/in/"]'))) {
          const href = (a as HTMLAnchorElement).getAttribute('href') ?? ''
          const v = van(href)
          if (!v) continue
          let el: Element | null = a
          for (let i = 0; i < 8 && el && el !== main && !/Connected on/.test(el.textContent ?? ''); i++) el = el.parentElement
          if (!el || el === main) continue
          const vs = new Set(Array.from(el.querySelectorAll('a[href*="/in/"]')).map((x) => van(x.getAttribute('href') ?? '')).filter(Boolean))
          if (vs.size !== 1) continue
          const lines = ((el as HTMLElement).innerText ?? el.textContent ?? '').split('\n').map((x) => x.trim()).filter(Boolean)
          const occ = el.querySelector('[class*="occupation"]') // GUESS: not seen live
          const nameEl = el.querySelector('[class*="connection-card__name"], [class*="entity-lockup__title"]') // GUESS: not seen live
          const linkLine = (a as HTMLElement).innerText?.split('\n').map((x) => x.trim()).filter(Boolean)[0] ?? ''
          const name = (nameEl as HTMLElement | null)?.innerText?.trim().split('\n')[0] || linkLine || ''
          let headline = (occ as HTMLElement | null)?.innerText?.trim() ?? ''
          if (!headline && name) {
            const i = lines.findIndex((l) => l === name)
            const next = i >= 0 ? lines[i + 1] : undefined
            headline = next && !/^Connected on/.test(next) && !/^(Message|Remove)/i.test(next) ? next : ''
          }
          const cur = best.get(v)
          if (!cur || (!cur.name && name) || (!cur.headline && headline)) best.set(v, { href, name: name || cur?.name || '', headline: headline || cur?.headline || '', text: el.textContent ?? '' })
        }
        const links = Array.from(main.querySelectorAll('a[href*="/in/"]')).map((x) => van(x.getAttribute('href') ?? '')).filter(Boolean)
        return { cards: [...best.values()], links }
      })
      for (const v of links) linked.add(vanityOf(`/in/${v}`))
      if (pageTotal === 0) {
        // The page heading, tried every round until it shows "<n> connections". artefact 2026-12-13
        const heads = await page.locator('h1, h2, h3, [role="heading"]').allInnerTexts().catch(() => [] as string[])
        for (const h of heads) { const m = /^([\d,]+)\s+connections?$/iu.exec(h.trim()); if (m) { pageTotal = Number(m[1].replace(/,/gu, '')); break } }
      }
      if (round === 0 && read.length && !read.some((c) => c.name || c.headline)) throw new Stop('connections cards have no name or headline (selectors)')
      let fresh = 0, fresher = 0
      for (const c of read) {
        const v = vanityOf(c.href)
        const old = got.get(v)
        if (old) {
          const nm0 = c.name.replace(/\s+/gu, ' ').trim(), hl0 = c.headline.replace(/\s+/gu, ' ').trim()
          if (!old['First Name'] && nm0) { const i = nm0.indexOf(' '); old['First Name'] = i < 0 ? nm0 : nm0.slice(0, i); old['Last Name'] = i < 0 ? '' : nm0.slice(i + 1) }
          if (!old['Connected On'] && connDate(c.text)) old['Connected On'] = connDate(c.text)
          if (!old['Headline'] && hl0) { const pr = parseHeadline(hl0); old['Headline'] = hl0; old['Position'] = pr.position; old['Company'] = pr.company }
          continue
        }
        if (!v) continue
        const nm = c.name.replace(/\s+/gu, ' ').trim()
        const sp = nm.indexOf(' ')
        const hl = c.headline.replace(/\s+/gu, ' ').trim()
        const { position, company } = parseHeadline(hl)
        const row: Record<string, string> = { 'First Name': sp < 0 ? nm : nm.slice(0, sp), 'Last Name': sp < 0 ? '' : nm.slice(sp + 1), URL: `https://www.linkedin.com/in/${v}`,
                     'Email Address': '', Company: company, Position: position, 'Connected On': connDate(c.text), Headline: hl }
        // A fresh read of a known card keeps the old value of any field the fresh read left empty.
        const was = oldBy.get(v)
        if (was) for (const k of CONN_COLS) if (!row[k] && was[k]) row[k] = was[k] as string
        got.set(v, row)
        fresh++
        if (!known.has(v)) { fresher++; newN++ }
        if (newN >= max) break
      }
      if (newN >= max) break
      if (newOnly && read.length >= CONN_KNOWN_RUN && read.slice(-CONN_KNOWN_RUN).every((c) => known.has(vanityOf(c.href)))) { caughtUp = true; break }
      idle = fresh ? 0 : idle + 1
      const h = await page.locator('main').first().evaluate((el) => el.scrollHeight)
      if (idle === 1) idleH = h
      if (!idle) idleH = -1
      // With a page total two empty rounds end the read. Without one, the end needs 4 slow empty rounds with no growth of <main>;
      // a stall that is not the end only ends this read.
      if (pageTotal > 0 ? idle >= 2 : idle >= 4) { strictEnd = pageTotal === 0 && h <= idleH; break }
      await page.locator('main').first().evaluate((el) => { el.scrollTop = el.scrollHeight })
      // Only a round that loaded cards, all already known, goes fast. A round that showed no new link keeps the slow pace.
      await sleep(fresh && !fresher ? between(500, 1000) : between(2000, 4000))
      // The one click this command may make: a button that loads more of the list.
      const more = page.locator('button:visible').filter({ hasText: CONN_MORE }).first()
      if (await more.count().catch(() => 0)) { await more.click().catch(() => {}); await sleep(between(2000, 4000)) }
    }
    if (!got.size) throw new Stop('no cards read from the connections page')
    // Merge: earlier rows this read did not reach stay, so the newest read wins on a shared vanity. A LinkedIn export is replaced.
    const rows = new Map<string, Record<string, string>>(got)
    if (oldCols.includes('Headline')) {
      for (const r of oldRows) { const v = vanityOf(r['URL'] ?? ''); if (v && !rows.has(v)) rows.set(v, Object.fromEntries(CONN_COLS.map((k) => [k, r[k] ?? '']))) }
    } else if (existsSync(outPath) && !existsSync(outPath + '.export.bak')) copyFileSync(outPath, outPath + '.export.bak')
    mkdirSync(dirname(outPath), { recursive: true })
    const tmp = `${outPath}.tmp-${process.pid}`
    writeFileSync(tmp, writeDicts(CONN_COLS, [...got.values(), ...[...rows].filter(([v]) => !got.has(v)).map(([, r]) => r)]))
    renameSync(tmp, outPath)
    const withCo = [...got.values()].filter((r) => r['Company']).length
    const withHl = [...got.values()].filter((r) => r['Headline']).length
    const unparsed = [...linked].filter((v) => !got.has(v)).length
    const complete = pageTotal > 0 ? rows.size >= pageTotal : strictEnd
    line = `LM-RESULT connections ${got.size} read, ${newN} new, ${rows.size} in file${pageTotal > 0 ? ` of ${pageTotal} on the page` : ''}, ${withCo} with a company, ${withHl} with a headline${complete ? ', complete' : ''}${timedOut ? ', stopped at the time limit' : ''}${unparsed ? `, ${unparsed} profile links without a card` : ''}${caughtUp ? ', caught up with the known list' : ''}`
  } catch (e) {
    const s = e instanceof Stop ? e : new Stop('ERROR: ' + first((e as Error).message))
    if (s.kind === 'security') {
      const r = engine('--session', R, 'outreach', 'stop', '--reason', s.message); if (r.code !== 0) console.error('outreach stop failed: ' + first(r.out))
      line = 'LM-RESULT security ' + s.message; code = 4
    } else { line = `LM-RESULT fallback ${s.message}`; code = s.kind === 'signedout' ? 5 : 3 }
  } finally { clearTimeout(overall); await close() }
  out(line)
  return code
}

async function main(argv: string[]): Promise<number> {
  const [cmd, arg] = argv
  const val = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] ?? '' : '')
  if (argv.includes('--wait')) {
    const w = Number(val('--wait'))
    if (!Number.isInteger(w) || w < 0 || w > 3600) { console.error('usage: --wait takes whole seconds, 0 to 3600'); return 2 }
    waitMs = w * 1000
  }
  if (cmd === 'send' && arg && !arg.startsWith('--')) return send(arg, val('--run'), argv.includes('--press'))
  if (cmd === 'inbox') return inbox(val('--run'))
  if (cmd === 'accepted') return accepted(val('--run'))
  if (cmd === 'connections') {
    const t = (C.load() as Record<string, unknown>)['prospect'] as Record<string, unknown> | undefined
    const dflt = typeof t?.['connections_read_max'] === 'number' && (t['connections_read_max'] as number) >= 1 ? (t['connections_read_max'] as number) : 1000
    const m = argv.includes('--max') ? Number(val('--max')) : dflt
    if (!Number.isInteger(m) || m < 1 || !val('--run')) { console.error('usage: li-msg.ts connections --run <run folder> [--max N] [--out PATH]'); return 2 }
    return connections(m, val('--out') || exportPath(), val('--run'), argv.includes('--new'))
  }
  if (cmd === 'current') {
    if (!val('--run') || !val('--picks')) { console.error('usage: li-msg.ts current --run <run folder> --picks <file holding the outreach connections output>'); return 2 }
    return current(resolve(C.REPO, val('--picks')), val('--run'))
  }
  console.error('usage: li-msg.ts send <item-file or number> --run <run folder> [--press] | inbox --run <run folder> | accepted --run <run folder> | connections --run <run folder> [--new] [--max N] [--out PATH] | current --run <run folder> --picks <file>\n' +
    'any command takes --wait <seconds>: wait that long for the shared Chrome profile before it answers profile in use. Never wait with a shell loop on pgrep\n' +
    'exit 0 any LM-RESULT or LM-INBOX line, 2 usage, 3 timeout, 4 security stop, 5 signed out (run node process/tools/ea-apply.ts login), ' +
    '6 LM-RESULT limit: LinkedIn showed its invitation limit, so send no more invitations this run')
  return 2
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main(process.argv.slice(2)))
