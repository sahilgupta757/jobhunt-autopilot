// The prospect log: one folder per employer conversation in my-prospects/. Shapes are in section 10 of
// process/contracts.md. `put` is the only writer. It takes no lock, because my-prospects/ is not the ledger.
//
//     node process/engine.ts prospects put --file <path> [--replace]   upsert one prospect and its events
//     node process/engine.ts prospects check               validate every stored prospect and event
//     node process/engine.ts prospects list                one line per prospect
//     node process/engine.ts prospects sync               add the events the ledgers and interviews already hold, no model
//     node process/engine.ts prospects unlinked put --file <path>      add or replace unlinked items by id
//     node process/engine.ts prospects questions [--json]               every open question and unlinked item
//     node process/engine.ts prospects answer --prospect ID --question QID --text T
//     node process/engine.ts prospects answer --unlinked ID --text T --resolved linked:<pid>|new:<pid>|dropped
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { LEDGER, APPLIED, REPO, SESSIONS } from '../constants.ts'
import {
  EVENT_CHANNELS, EVENT_DIRS, EVENT_KINDS, PROSPECT_CLOSE_REASONS, PROSPECT_MOVES, UNLINKED_RESOLVED,
} from '../lib/vocab.ts'
import { writeAtomic, type Out } from './io.ts'
import { readCsv } from './ingest.ts'

const USAGE = 'usage: engine.ts prospects put --file PATH [--replace] | check | list | sync | questions [--json]\n' +
  '       engine.ts prospects unlinked put --file PATH\n' +
  '       engine.ts prospects answer --prospect ID --question QID --text TEXT\n' +
  '       engine.ts prospects answer --unlinked ID --text TEXT --resolved linked:<id>|new:<id>|dropped\n'

// A scratch --ledger/--session root keeps its own my-prospects, as my-applications does.
const ROOT = join(SESSIONS === join(REPO, 'my-sessions') ? REPO : SESSIONS, 'my-prospects')
const INDEX = join(ROOT, 'index.json')
const UNLINKED = join(ROOT, 'unlinked.json')

type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const ID = /^[a-z0-9]+(-[a-z0-9]+)*-\d{4}-(0[1-9]|1[0-2])$/u
const DATE = /^\d{4}-\d{2}-\d{2}$/u
const AT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/u
const validDate = (s: string): boolean => !Number.isNaN(Date.parse(s.slice(0, 10)))

function vet(o: Obj, label: string, strs: string[], errs: string[]): void {
  for (const k of strs) if (typeof o[k] !== 'string') errs.push(`${label}: ${k} must be a string`)
}
function oneOf(o: Obj, k: string, vocab: readonly string[], label: string, errs: string[]): void {
  if (typeof o[k] === 'string' && !vocab.includes(o[k])) errs.push(`${label}: ${k} "${o[k]}" is not one of ${vocab.join(', ')}`)
}
function strList(o: Obj, k: string, label: string, errs: string[]): void {
  if (!Array.isArray(o[k]) || o[k].some((x: unknown) => typeof x !== 'string')) errs.push(`${label}: ${k} must be a list of strings`)
}

export function vetProspect(p: unknown): string[] {
  if (!isObj(p)) return ['prospect: must be an object']
  const errs: string[] = []
  const label = `prospect ${typeof p.id === 'string' ? p.id : '?'}`
  vet(p, label, ['id', 'company', 'via', 'next', 'move'], errs)
  if (typeof p.id === 'string' && !ID.test(p.id)) errs.push(`${label}: id must look like company-slug-yyyy-mm`)
  if (typeof p.company === 'string' && !p.company) errs.push(`${label}: company is empty`)
  oneOf(p, 'move', PROSPECT_MOVES, label, errs)
  for (const k of ['aliases', 'titles', 'application_ids']) strList(p, k, label, errs)
  if (p.brief !== undefined && typeof p.brief !== 'string') errs.push(`${label}: brief must be a string`)
  if (p.reviewed !== undefined && typeof p.reviewed !== 'string') errs.push(`${label}: reviewed must be a string`)
  if (!Array.isArray(p.people)) errs.push(`${label}: people must be a list`)
  else for (const x of p.people) {
    if (!isObj(x)) { errs.push(`${label}: a person must be an object`); continue }
    vet(x, `${label} person`, ['name', 'role'], errs)
    strList(x, 'refs', `${label} person`, errs)
    if (x.email !== undefined && typeof x.email !== 'string') errs.push(`${label} person: email must be a string`)
  }
  if (p.closed !== null) {
    if (!isObj(p.closed)) errs.push(`${label}: closed must be null or an object`)
    else {
      vet(p.closed, `${label} closed`, ['date', 'reason', 'note'], errs)
      if (typeof p.closed.date === 'string' && !(DATE.test(p.closed.date) && validDate(p.closed.date))) errs.push(`${label} closed: date must be YYYY-MM-DD`)
      oneOf(p.closed, 'reason', PROSPECT_CLOSE_REASONS, `${label} closed`, errs)
    }
  }
  if (!Array.isArray(p.questions)) errs.push(`${label}: questions must be a list`)
  else for (const q of p.questions) {
    if (!isObj(q)) { errs.push(`${label}: a question must be an object`); continue }
    vet(q, `${label} question ${q.id ?? '?'}`, ['id', 'asked', 'text', 'answer'], errs)
    if (typeof q.asked === 'string' && !(DATE.test(q.asked) && validDate(q.asked))) errs.push(`${label} question ${q.id}: asked must be YYYY-MM-DD`)
  }
  if (p.updated !== undefined && typeof p.updated !== 'string') errs.push(`${label}: updated must be a string`)
  return errs
}

export function vetEvent(e: unknown): string[] {
  if (!isObj(e)) return ['event: must be an object']
  const errs: string[] = []
  const label = `event ${typeof e.id === 'string' ? e.id : '?'}`
  vet(e, label, ['id', 'at', 'channel', 'dir', 'kind', 'who', 'summary', 'text', 'missing', 'source'], errs)
  if (typeof e.id === 'string' && !e.id) errs.push(`${label}: id is empty`)
  if (typeof e.at === 'string' && !(AT.test(e.at) && validDate(e.at))) errs.push(`${label}: at must be an ISO date or date-time`)
  oneOf(e, 'channel', EVENT_CHANNELS, label, errs)
  oneOf(e, 'dir', EVENT_DIRS, label, errs)
  oneOf(e, 'kind', EVENT_KINDS, label, errs)
  if (e.text === '' && e.missing === '') errs.push(`${label}: missing must say why text is empty`)
  if (e.link !== undefined && typeof e.link !== 'string') errs.push(`${label}: link must be a string`)
  return errs
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}
function readStore(): Obj[] {
  if (!existsSync(INDEX)) return []
  const j = readJson(INDEX)
  return isObj(j) && Array.isArray(j.prospects) ? j.prospects : []
}
const eventsPath = (id: string): string => join(ROOT, id, 'events.json')
const readEvents = (id: string): Obj[] => (existsSync(eventsPath(id)) ? (readJson(eventsPath(id)) as Obj[]) : [])
const json = (v: unknown): string => JSON.stringify(v, null, 2) + '\n'

function put(argv: string[], out: Out): number {
  const i = argv.indexOf('--file')
  if (i < 0 || !argv[i + 1]) { process.stderr.write(USAGE); return 2 }
  const replace = argv.includes('--replace')
  let input: Obj
  try { input = readJson(argv[i + 1]) as Obj } catch (e) {
    out(`cannot read ${argv[i + 1]}: ${(e as Error).message}\n`)
    return 2
  }
  const errs: string[] = []
  if (!isObj(input) || !isObj(input.prospect) || !Array.isArray(input.events)) errs.push('put file must be { prospect, events }')
  else {
    errs.push(...vetProspect(input.prospect))
    for (const e of input.events) errs.push(...vetEvent(e))
    // An empty file under --replace would wipe the prospect's events, so refuse it.
    if (replace && input.events.length === 0) errs.push('--replace refused: the put file holds no events')
  }
  if (errs.length) { out(errs.join('\n') + '\n'); return 2 }

  const prospect: Obj = { ...input.prospect, updated: new Date().toISOString() }
  const stored = readStore()
  const old = stored.find((p) => p.id === prospect.id)
  // A put that omits the brief keeps the stored one. A missing person email is ''.
  prospect.brief ??= old?.brief ?? ''
  if (prospect.reviewed === undefined && old?.reviewed !== undefined) prospect.reviewed = old.reviewed
  prospect.people = prospect.people.map((x: Obj) => ({ ...x, email: x.email ?? '' }))
  // An empty incoming answer never wipes a stored one.
  for (const q of prospect.questions) {
    if (!q.answer) q.answer = old?.questions?.find((o: Obj) => o.id === q.id)?.answer ?? ''
  }
  const events = new Map<string, Obj>(readEvents(prospect.id).map((e) => [e.id, e]))
  let added = 0
  let replaced = 0
  for (const e of input.events as Obj[]) {
    if (events.has(e.id)) replaced++; else added++
    events.set(e.id, e)
  }
  // Under --replace, drop every stored event the file does not name.
  let dropped = 0
  if (replace) {
    const keep = new Set((input.events as Obj[]).map((e) => e.id))
    for (const id of [...events.keys()]) if (!keep.has(id)) { events.delete(id); dropped++ }
  }
  const sorted = [...events.values()].sort((a, b) => a.at.localeCompare(b.at))
  mkdirSync(join(ROOT, prospect.id), { recursive: true })
  writeAtomic(eventsPath(prospect.id), json(sorted))
  writeAtomic(INDEX, json({ prospects: [...stored.filter((p) => p.id !== prospect.id), prospect] }))
  const dropNote = replace ? `, ${dropped} dropped` : ''
  out(`put ${prospect.id}: ${sorted.length} events (${added} new, ${replaced} replaced${dropNote})\n`)
  return 0
}

// ---- unlinked items, questions and answers

const resolvedOk = (r: string): boolean => r === '' || r === 'dropped' || /^(?:linked|new):/u.test(r) && ID.test(r.slice(r.indexOf(':') + 1))

export function vetUnlinked(u: unknown): string[] {
  if (!isObj(u)) return ['unlinked item: must be an object']
  const errs: string[] = []
  const label = `unlinked ${typeof u.id === 'string' ? u.id : '?'}`
  vet(u, label, ['id', 'at', 'channel', 'who', 'company', 'summary', 'question', 'source', 'asked', 'answer', 'resolved'], errs)
  if (typeof u.id === 'string' && !u.id) errs.push(`${label}: id is empty`)
  if (typeof u.at === 'string' && !(AT.test(u.at) && validDate(u.at))) errs.push(`${label}: at must be an ISO date or date-time`)
  oneOf(u, 'channel', EVENT_CHANNELS, label, errs)
  strList(u, 'candidates', label, errs)
  if (typeof u.asked === 'string' && !(DATE.test(u.asked) && validDate(u.asked))) errs.push(`${label}: asked must be YYYY-MM-DD`)
  if (typeof u.resolved === 'string' && !resolvedOk(u.resolved)) errs.push(`${label}: resolved must be '', linked:<prospect id>, new:<prospect id> or dropped`)
  return errs
}

function readUnlinked(): Obj[] {
  if (!existsSync(UNLINKED)) return []
  const j = readJson(UNLINKED)
  return isObj(j) && Array.isArray(j.items) ? j.items : []
}
const writeUnlinked = (items: Obj[]): void => { mkdirSync(ROOT, { recursive: true }); writeAtomic(UNLINKED, json({ items })) }

function unlinkedPut(argv: string[], out: Out): number {
  const i = argv.indexOf('--file')
  if (i < 0 || !argv[i + 1]) { process.stderr.write(USAGE); return 2 }
  let input: Obj
  try { input = readJson(argv[i + 1]) as Obj } catch (e) {
    out(`cannot read ${argv[i + 1]}: ${(e as Error).message}\n`)
    return 2
  }
  const errs: string[] = []
  if (!isObj(input) || !Array.isArray(input.items)) errs.push('put file must be { items }')
  else for (const u of input.items) errs.push(...vetUnlinked(u))
  if (errs.length) { out(errs.join('\n') + '\n'); return 2 }
  const stored = new Map<string, Obj>(readUnlinked().map((u) => [u.id, u]))
  let added = 0
  let replaced = 0
  for (const u of input.items as Obj[]) {
    const old = stored.get(u.id)
    if (old) replaced++; else added++
    stored.set(u.id, { ...u, answer: u.answer || old?.answer || '', resolved: u.resolved || old?.resolved || '' })
  }
  writeUnlinked([...stored.values()])
  out(`unlinked put: ${stored.size} items (${added} new, ${replaced} replaced)\n`)
  return 0
}

function questions(argv: string[], out: Out): number {
  const p = readStore().flatMap((x) => (x.questions as Obj[]).filter((q) => !q.answer).map((q): Obj => ({ prospect: x.id, ...q })))
  const u = readUnlinked().filter((x) => !x.resolved)
  if (argv.includes('--json')) { out(json({ prospects: p, unlinked: u })); return 0 }
  for (const q of p) out(`P | ${q.prospect} | ${q.id} | ${q.asked} | ${q.text}\n`)
  for (const x of u) out(`U | ${x.id} | ${x.asked} | ${x.question}\n`)
  return 0
}

function answer(argv: string[], out: Out): number {
  const flag = (k: string): string | undefined => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  const text = flag('--text')
  if (!text) { process.stderr.write(USAGE); return 2 }
  if (flag('--prospect') !== undefined) {
    const qid = flag('--question')
    if (!qid) { process.stderr.write(USAGE); return 2 }
    const rows = readStore()
    const q = rows.find((p) => p.id === flag('--prospect'))?.questions.find((x: Obj) => x.id === qid)
    if (!q) { out(`no question ${qid} on prospect ${flag('--prospect')}\n`); return 2 }
    q.answer = text
    writeAtomic(INDEX, json({ prospects: rows }))
    out(`answered ${flag('--prospect')} ${qid}\n`)
    return 0
  }
  const id = flag('--unlinked')
  const resolved = flag('--resolved')
  if (id === undefined || resolved === undefined) { process.stderr.write(USAGE); return 2 }
  if (!resolved || !resolvedOk(resolved)) { out(`--resolved must be ${UNLINKED_RESOLVED.join(', ')} followed by a prospect id, or dropped\n`); return 2 }
  if (resolved.startsWith('linked:') && !readStore().some((p) => p.id === resolved.slice(7))) { out(`no prospect ${resolved.slice(7)} to link to\n`); return 2 }
  const items = readUnlinked()
  const it = items.find((x) => x.id === id)
  if (!it) { out(`no unlinked item ${id}\n`); return 2 }
  it.answer = text
  it.resolved = resolved
  writeUnlinked(items)
  out(`answered unlinked ${id}: ${resolved}\n`)
  return 0
}

// ---- sync: mechanical, no model. Only the exact ties the contract names count.

const norm = (s: unknown): string => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/gu, '')
const today = (): string => new Date().toISOString().slice(0, 10)
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

// `02Nov2026-1206-outreach` -> 2026-11-02, else ''.
function sessionDate(name: string): string {
  const m = /^(\d{2})([A-Za-z]{3})(\d{4})-/u.exec(name)
  const mi = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1
  return m && mi >= 0 ? `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1]}` : ''
}

// The sent text of one contacted row, from the run's approved.json, or ''. Only a run on the step's own day counts.
function sentText(row: Obj, date: string): { text: string; file: string } {
  const none = { text: '', file: '' }
  const session = String(row['session'] ?? '')
  if (!session || sessionDate(session) !== date) return none
  const path = join(REPO, 'my-sessions', session, '.stage', 'outreach', 'approved.json')
  if (!existsSync(path)) return none
  const send = (readJson(path) as Obj)?.send
  if (!Array.isArray(send)) return none
  const t = String(row['thread_id'] ?? '')
  const v = String(row['vanity'] ?? '').toLowerCase()
  const hit = [...send].reverse().find((s: Obj) => (t && s.thread_id === t) || (v && String(s.vanity ?? '').toLowerCase() === v))
  const file = hit?.text_file ? join(REPO, String(hit.text_file)) : ''
  return file && existsSync(file) ? { text: readFileSync(file, 'utf8'), file: String(hit.text_file) } : none
}

function sync(out: Out): number {
  const rows = readStore()
  const evs = new Map<string, Obj[]>(rows.map((p) => [p.id, readEvents(p.id)]))
  const unlinked = readUnlinked()
  const touched = new Set<string>()
  const addedBy = new Map<string, Obj[]>()
  const n = { application: 0, contact: 0, interview: 0, unlinked: 0 }
  const hasEvent = (pid: string, id: string): boolean => evs.get(pid)!.some((e) => e.id === id)
  const add = (pid: string, e: Obj, kind: 'application' | 'contact' | 'interview'): void => {
    if (vetEvent(e).length || hasEvent(pid, e.id)) return
    evs.get(pid)!.push(e)
    if (!addedBy.has(pid)) addedBy.set(pid, [])
    addedBy.get(pid)!.push(e)
    touched.add(pid)
    n[kind]++
  }
  const addUnlinked = (u: Obj): void => {
    if (unlinked.some((x) => x.id === u.id) || vetUnlinked(u).length) return
    unlinked.push(u)
    n.unlinked++
  }
  const byName = (name: string, openOnly: boolean): Obj[] => rows.filter((p) =>
    (!openOnly || !p.closed) && [p.company, ...p.aliases].some((a: string) => norm(a) && norm(a) === norm(name)))

  // 1. Applications
  if (existsSync(APPLIED)) {
    for (const r of readCsv(APPLIED)[1] as Obj[]) {
      const id = basename(String(r['role_file'] ?? ''), '.md')
      if (r['status'] !== 'applied' || !id) continue
      const own = rows.find((p) => p.application_ids.includes(id))
      let target = own
      if (!own) {
        const m = byName(r['company'], true)
        if (m.length >= 2) {
          addUnlinked({ id: `application:${id}`, at: r['applied_date'], channel: 'application', who: '', company: r['company'],
            summary: `You applied for the ${r['role']} role at ${r['company']}, and two open conversations carry that name.`,
            question: `Which conversation does your application for the ${r['role']} role at ${r['company']} belong to?`,
            candidates: m.map((p) => p.id), source: 'my-sessions/ledger/applied.csv', asked: today(), answer: '', resolved: '' })
          continue
        }
        target = m[0]
      }
      if (!target) continue
      if (!own) { target.application_ids.push(id); touched.add(target.id) }
      add(target.id, { id: `application:${id}`, at: r['applied_date'], channel: 'application', dir: 'out', kind: 'application', who: '',
        summary: `You applied for the ${r['role']} role at ${r['company']}.`, text: '', missing: 'An application has no message text.',
        source: 'my-sessions/ledger/applied.csv' }, 'application')
    }
  }

  // 2. Contacts
  const contacted = join(LEDGER, 'contacted.csv')
  if (existsSync(contacted)) {
    for (const r of readCsv(contacted)[1] as Obj[]) {
      const t = String(r['thread_id'] ?? '')
      const v = String(r['vanity'] ?? '').toLowerCase()
      const ties = rows.filter((p) => p.people.some((x: Obj) => x.refs.some((ref: string) => (t && ref === t) || (v && ref.toLowerCase() === v))))
      if (ties.length !== 1) continue
      const pid = ties[0].id
      const ref = t || String(r['vanity'])
      const ch = r['channel']
      const first = String(r['name'] ?? '').trim().split(/\s+/u)[0] || 'the contact'
      const steps: { date: string; suffix: string; dir: string; kind: string; summary: string }[] = []
      const sent = ['sent', 'accepted', 'withdrawn'].includes(r['status'])
      const kind = ch === 'connect' ? 'invite' : 'message'
      if (sent) steps.push({ date: r['first_date'], suffix: '', dir: 'out', kind, summary: ch === 'connect' ? `You sent ${first} a connection request.` : ch === 'email' ? `You emailed ${first}.` : `You sent ${first} a message on LinkedIn.` })
      if (r['replied_date']) steps.push({ date: r['replied_date'], suffix: ':in', dir: 'in', kind: 'message', summary: `${first} replied to you.` })
      if (r['status'] === 'accepted' && r['last_date']) steps.push({ date: r['last_date'], suffix: ':accepted', dir: 'in', kind: 'invite', summary: `${first} accepted your connection request.` })
      if (r['status'] === 'withdrawn' && r['last_date']) steps.push({ date: r['last_date'], suffix: ':withdrawn', dir: 'out', kind: 'invite', summary: `You withdrew your connection request to ${first}.` })
      for (const s of steps) {
        if (!DATE.test(s.date ?? '')) continue
        const channel = ch === 'email' ? 'gmail' : 'linkedin'
        // A model has read everything up to `reviewed` (else `updated`), so only later steps are new. Any event on the
        // same day in the same direction, whatever its id or channel, already holds the step.
        const p = rows.find((x) => x.id === pid)!
        if (s.date < String(p.reviewed || p.updated || '').slice(0, 10)) continue
        if (evs.get(pid)!.some((e) => e.dir === s.dir && e.at.slice(0, 10) === s.date)) continue
        const body = s.suffix === '' ? sentText(r, s.date) : { text: '', file: '' }
        add(pid, { id: `contact:${ref}:${s.date}${s.suffix}`, at: s.date, channel, dir: s.dir, kind: s.kind, who: r['name'] ?? '', summary: s.summary,
          text: body.text, missing: body.text ? '' : 'The message text was not saved.', source: body.file || 'my-sessions/ledger/contacted.csv' }, 'contact')
      }
    }
  }

  // 3. Interviews
  const ivPath = join(REPO, 'my-interviews', 'index.json')
  if (existsSync(ivPath)) {
    const ivs = readJson(ivPath)
    for (const iv of (Array.isArray(ivs) ? ivs : []) as Obj[]) {
      const eid = `interview:${iv.folder}`
      if (!iv.folder || !DATE.test(iv.date ?? '') || [...evs.values()].some((l) => l.some((e) => e.id === eid))) continue
      const m = byName(iv.company, false)
      if (m.length === 1) {
        add(m[0].id, { id: eid, at: iv.date, channel: 'call', dir: 'both', kind: 'interview', who: '',
          summary: `You had the ${iv.round} for the ${iv.role} role at ${iv.company}.`, text: '',
          missing: 'The transcript is in the interview review, not in this log.', source: `my-interviews/${iv.folder}`,
          link: `#interviews/${iv.folder}` }, 'interview')
      } else {
        addUnlinked({ id: eid, at: iv.date, channel: 'call', who: '', company: iv.company,
          summary: `You had the ${iv.round} for the ${iv.role} role at ${iv.company}.`,
          question: `Which conversation does your ${iv.round} with ${iv.company} belong to?`,
          candidates: m.map((p) => p.id), source: `my-interviews/${iv.folder}`, asked: today(), answer: '', resolved: '' })
      }
    }
  }

  // 4. move follows the newest event sync added, when that is also the prospect's newest event.
  for (const [pid, added] of addedBy) {
    const newest = [...added].sort((a, b) => a.at.localeCompare(b.at)).at(-1)!
    if (evs.get(pid)!.some((e) => e.at.slice(0, 10) > newest.at.slice(0, 10))) continue
    const p = rows.find((x) => x.id === pid)!
    if (newest.dir === 'out') p.move = 'them'
    else if (newest.dir === 'in') p.move = 'you'
  }

  // Events first, then the index, each through a temp file and a rename.
  for (const pid of touched) {
    mkdirSync(join(ROOT, pid), { recursive: true })
    writeAtomic(eventsPath(pid), json([...evs.get(pid)!].sort((a, b) => a.at.localeCompare(b.at))))
  }
  if (touched.size) writeAtomic(INDEX, json({ prospects: rows }))
  if (n.unlinked) writeUnlinked(unlinked)
  const total = n.application + n.contact + n.interview
  out(`sync: ${touched.size} prospects touched, ${total} events added (${n.application} applications, ${n.contact} contacts, ${n.interview} interviews), ${n.unlinked} unlinked items added\n`)
  return 0
}

function check(out: Out): number {
  const errs: string[] = []
  const rows = readStore()
  let n = 0
  for (const p of rows) {
    errs.push(...vetProspect(p))
    if (typeof p.id !== 'string' || !existsSync(eventsPath(p.id))) errs.push(`prospect ${p.id}: no events.json`)
  }
  for (const p of rows) {
    if (typeof p.id !== 'string' || !existsSync(eventsPath(p.id))) continue
    const ev = readEvents(p.id)
    if (!ev.length) errs.push(`prospect ${p.id}: no events`)
    n += ev.length
    for (const e of ev) errs.push(...vetEvent(e))
  }
  const un = readUnlinked()
  const seen = new Set<string>()
  for (const u of un) {
    errs.push(...vetUnlinked(u))
    if (seen.has(u.id)) errs.push(`unlinked ${u.id}: duplicate id`)
    seen.add(u.id)
  }
  if (existsSync(ROOT)) {
    for (const d of readdirSync(ROOT)) {
      if (statSync(join(ROOT, d)).isDirectory() && !rows.some((p) => p.id === d)) errs.push(`folder ${d}: no index row`)
    }
  }
  if (errs.length) { out(errs.join('\n') + '\n'); return 1 }
  out(`ok ${rows.length} prospects, ${n} events${existsSync(UNLINKED) ? `, ${un.length} unlinked items` : ''}\n`)
  return 0
}

function list(out: Out): number {
  for (const p of readStore()) {
    const ev = readEvents(p.id)
    out([p.id, p.company, p.via, ev.length, ev[0]?.at.slice(0, 10) ?? '', ev.at(-1)?.at.slice(0, 10) ?? '',
      p.closed ? p.closed.reason : 'open', p.move].join(' | ') + '\n')
  }
  return 0
}

export function main(argv: string[], out: Out = (s) => { process.stdout.write(s) }): number {
  const [sub, ...rest] = argv
  if (sub === 'put') return put(rest, out)
  if (sub === 'check') return check(out)
  if (sub === 'list') return list(out)
  if (sub === 'sync') return sync(out)
  if (sub === 'questions') return questions(rest, out)
  if (sub === 'answer') return answer(rest, out)
  if (sub === 'unlinked' && rest[0] === 'put') return unlinkedPut(rest.slice(1), out)
  if (sub === '-h' || sub === '--help') { out(USAGE); return 0 }
  process.stderr.write(USAGE)
  return 2
}
