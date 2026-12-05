// The Prospects screen's data, read from my-prospects/, which `engine.ts prospects put` writes. The screen only reads.
// The shapes are in my-sessions/misc/28nov26-prospects/contract.md. The folder may be missing, and then there is nothing to show.
import { readText } from './files.ts'

export type Channel = 'gmail' | 'linkedin' | 'naukri' | 'call' | 'application' | 'other'
export type Dir = 'in' | 'out' | 'both' | 'none'
export type Kind = 'application' | 'invite' | 'message' | 'scheduling' | 'interview' | 'assessment' | 'rejection' | 'offer' | 'note'
export type CloseReason = 'rejected' | 'declined' | 'role_closed' | 'hired' | 'other'
export type Move = 'you' | 'them' | 'none'

export interface Person { name: string; role: string; refs: string[]; email?: string }
export interface Question { id: string; asked: string; text: string; answer: string }
export interface Prospect {
  id: string; company: string; via: string; aliases: string[]; titles: string[]; application_ids: string[]
  people: Person[]; closed: { date: string; reason: CloseReason; note: string } | null
  next: string; move: Move; questions: Question[]; updated: string; brief?: string; reviewed?: string
}
export interface Event {
  id: string; at: string; channel: Channel; dir: Dir; kind: Kind; who: string
  summary: string; text: string; missing: string; source: string; link?: string
}

export type State = 'active' | 'dormant' | 'closed'
// A prospect with its events and the status worked out from them. Status is never stored.
export interface Loaded extends Prospect { events: Event[]; last: string; state: State; quiet: number }

const DORMANT_DEFAULT = 10
const DAY = 86_400_000

// The key is [prospects] dormant_after_days in inputs.toml, read the way Outreach reads the invitation cap.
// vite.config.ts lets only the lines it names through, so that file must name this key too.
function dormantDays(): number {
  const m = /^\s*dormant_after_days\s*=\s*(\d+)/mu.exec(readText('/my-profile/inputs.toml') ?? '')
  return m ? Number(m[1]) : DORMANT_DEFAULT
}

function events(id: string): Event[] {
  try { const v: unknown = JSON.parse(readText(`/my-prospects/${id}/events.json`) ?? 'null'); return Array.isArray(v) ? (v as Event[]) : [] } catch { return [] }
}

export function loadProspects(now = new Date()): { prospects: Loaded[]; problem: string | null } {
  const raw = readText('/my-prospects/index.json')
  if (!raw) return { prospects: [], problem: null }
  let rows: Prospect[]
  try {
    const v = (JSON.parse(raw) as { prospects?: unknown }).prospects
    if (!Array.isArray(v)) throw new Error('no list')
    rows = v as Prospect[]
  } catch {
    return { prospects: [], problem: 'The list of prospects is damaged, so none can show. Ask Claude in chat to repair it.' }
  }
  const limit = dormantDays()
  const prospects = rows.map((p): Loaded => {
    const evs = events(p.id)
    const last = evs.reduce((m, e) => (e.at.slice(0, 10) > m ? e.at.slice(0, 10) : m), '')
    const quiet = last ? Math.max(0, Math.floor((now.getTime() - Date.parse(last)) / DAY)) : 0
    const state: State = p.closed ? 'closed' : last && quiet > limit ? 'dormant' : 'active'
    return { ...p, via: p.via ?? '', titles: p.titles ?? [], people: p.people ?? [], questions: p.questions ?? [], events: evs, last, state, quiet }
  })
  return { prospects: prospects.sort((a, b) => b.last.localeCompare(a.last)), problem: null }
}

const ALONE: ReadonlySet<Kind> = new Set<Kind>(['interview', 'application', 'offer', 'rejection'])
const days = (a: Event, b: Event): number => (Date.parse(b.at.slice(0, 10)) - Date.parse(a.at.slice(0, 10))) / DAY

// Steps for the timeline, oldest first. Events join one step when they share a non-empty source (one thread),
// or share kind and channel and each falls within 3 days of the one before. Interviews, applications, offers
// and rejections always stand alone.
export function groupSteps(evs: Event[]): Event[][] {
  const steps: Event[][] = []
  for (const e of [...evs].sort((a, b) => a.at.localeCompare(b.at))) {
    const step = steps.at(-1)
    const prev = step?.at(-1)
    const joins = step && prev && !ALONE.has(e.kind) && !ALONE.has(prev.kind) && ((!!e.source && e.source === prev.source) || (e.kind === prev.kind && e.channel === prev.channel && days(prev, e) <= 3))
    if (joins) step.push(e)
    else steps.push([e])
  }
  return steps
}

// A conversation that ties to no prospect, or to two. The file may be missing, and then there is nothing to show.
export interface Unlinked {
  id: string; at: string; channel: string; who: string; company: string; summary: string; question: string
  candidates: string[]; source: string; asked: string; answer: string; resolved: string
}

export function loadUnlinked(): Unlinked[] {
  try {
    const v = (JSON.parse(readText('/my-prospects/unlinked.json') ?? 'null') as { items?: unknown } | null)?.items
    return Array.isArray(v) ? (v as Unlinked[]).filter((u) => u && !u.resolved).map((u) => ({ ...u, candidates: u.candidates ?? [] })).sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')) : []
  } catch { return [] }
}

// True when the newest event is later than the time the brief and next were last written.
export function isStale(p: Loaded): boolean {
  const seen = Date.parse(p.reviewed || p.updated)
  return p.events.some((e) => Date.parse(e.at) > seen)
}
