import { Fragment, useMemo, useState } from 'react'
import { Handshake } from 'lucide-react'
import { PageHeader } from './PageHeader.tsx'
import { StateLabel, Tile } from './Chip.tsx'
import { EmptyState, ListDetail, ListRow } from './ui.tsx'
import { groupSteps, isStale, loadProspects, loadUnlinked, type CloseReason, type Dir, type Event, type Kind, type Loaded, type Move, type Person, type State, type Unlinked } from '../data/prospects.ts'
import { maskPay } from '../data/holds.ts'
import { addr, go, usePath } from './nav.ts'
import { toggleSet } from '../util.ts'
import { label, longDate, shortDate, type Tone } from './format.ts'

const STATE_WORD: Record<State, string> = { active: 'Active', dormant: 'Dormant', closed: 'Closed' }
const STATE_TONE: Record<State, Tone> = { active: 'blue', dormant: 'amber', closed: 'gray' }
const CLOSE: Record<CloseReason, string> = { rejected: 'Rejected', declined: 'Declined by you', role_closed: 'Role closed', hired: 'Hired', other: 'Closed' }
const CHANNEL: Record<string, string> = { call: 'Call', application: 'Application', other: 'Other' }
const KIND: Record<Kind, string> = { application: 'application', invite: 'invitation', message: 'message', scheduling: 'scheduling', interview: 'interview', assessment: 'assessment', rejection: 'rejection', offer: 'offer', note: 'note' }
const MOVE: Record<Move, string> = { you: 'Your move', them: 'Their move', none: '' }
const MOVE_TONE: Record<Move, Tone> = { you: 'amber', them: 'blue', none: 'gray' }

const day = (at: string): string => (at.slice(0, 4) === String(new Date().getFullYear()) ? shortDate(at.slice(0, 10)) : longDate(at.slice(0, 10)))
const channel = (c: string): string => CHANNEL[c] ?? label(c)
const actor = (dir: Dir, who: string): string => (dir === 'in' ? who || 'They' : dir === 'out' ? 'You' : dir === 'both' ? (who ? `You and ${who}` : 'You and they') : 'System')
// The status with its cause inside it: how long a dormant prospect has been quiet, or why a closed one ended.
const reason = (p: Loaded): string => (p.state === 'closed' ? CLOSE[p.closed!.reason] ?? 'Closed' : p.state === 'dormant' ? `Quiet for ${p.quiet} days` : '')
const Status = ({ p }: { p: Loaded }) => <StateLabel tone={STATE_TONE[p.state]}>{[STATE_WORD[p.state], reason(p)].filter(Boolean).join(', ')}</StateLabel>
const Move_ = ({ move }: { move: Move }) => (MOVE[move] ? <StateLabel tone={MOVE_TONE[move]}>{MOVE[move]}</StateLabel> : null)

// Interviewing, worked out here and never stored: an open prospect with an interview event, or a scheduling step that names a coming interview date.
// shortcut: reads the "4 Dec" in the summary (year taken from the event), so a step with no date in its text is not seen. Upgrade when events carry a date field.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const SCHEDULE = /interview|screen|round|discussion/iu
function mentioned(e: Event): string[] {
  const y = Number(e.at.slice(0, 4))
  return [...e.summary.matchAll(/\b(\d{1,2}) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/giu)].map((m) => {
    const d = `${y}-${String(MONTHS.indexOf(m[2]!.toLowerCase()) + 1).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`
    return d < e.at.slice(0, 10) ? d.replace(String(y), String(y + 1)) : d
  })
}
interface Rounds { done: number; lastDone: string; next: string; at: string }
function interviewing(p: Loaded): Rounds | null {
  if (p.state !== 'active') return null
  const today = new Date().toISOString().slice(0, 10)
  const ints = p.events.filter((e) => e.kind === 'interview')
  const next = p.events.filter((e) => (e.kind === 'scheduling' || e.kind === 'invite') && SCHEDULE.test(e.summary)).flatMap(mentioned).filter((d) => d >= today).sort()[0] ?? ''
  if (!ints.length && !next) return null
  const lastDone = ints.map((e) => e.at.slice(0, 10)).sort().at(-1) ?? ''
  return { done: ints.length, lastDone, next, at: p.last }
}
const weekday = (iso: string): string => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' })
const roundLine = (r: Rounds): string => (r.next ? `Round ${r.done + 1} · next ${weekday(r.next)} ${shortDate(r.next)}` : `Round ${r.done} done, ${shortDate(r.lastDone)}`)
// Upcoming first (soonest), then the latest round, then the newest step.
const byInterview = (a: [Loaded, Rounds], b: [Loaded, Rounds]): number =>
  (a[1].next && b[1].next ? a[1].next.localeCompare(b[1].next) : a[1].next ? -1 : b[1].next ? 1 : 0) || b[1].done - a[1].done || b[0].last.localeCompare(a[0].last)

type Item = { p: Loaded } | { u: Unlinked }
interface Row { key: string; head: string; rows: Item[] }

const SILENT = 7
const gap = (a: string, b: string): number => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86_400_000)
const silence = (n: number) => <li className="pr-quiet"><span /><span /><em>{n} days with no message</em></li>
const range = (a: Event, b: Event): string => {
  const x = day(a.at), y = day(b.at)
  if (x === y) return x
  const rest = (v: string) => v.split(' ').slice(1).join(' ')
  return rest(x) === rest(y) ? `${x.split(' ')[0]} to ${y}` : `${x} to ${y}`
}

// The text under a step, or why there is none.
function Body({ e, open }: { e: Event; open: boolean }) {
  return (
    <>
      {e.text && open && <p className="pr-text">{maskPay(e.text)}</p>}
      {!e.text && e.missing && <p className="pr-missing">{e.missing}</p>}
      {e.link && <p className="pr-link"><a href={e.link} target="_blank" rel="noreferrer">Open the linked page</a></p>}
    </>
  )
}

// A line that opens its text on click. Without text it is plain and the reason shows muted.
function Line({ e, open, onToggle, children }: { e: Event; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return e.text
    ? <button type="button" className="pr-ev" aria-expanded={open} onClick={onToggle}>{children}</button>
    : <div className="pr-ev">{children}</div>
}

function Step({ evs, openIds, onToggle }: { evs: Event[]; openIds: ReadonlySet<string>; onToggle: (id: string) => void }) {
  const first = evs[0]!, last = evs.at(-1)!
  const dot = `pr-dot ${first.dir}`
  if (evs.length === 1) {
    return (
      <li className="pr-step">
        <time className="num" title={longDate(first.at.slice(0, 10))}>{day(first.at)}</time>
        <i className={dot} aria-hidden="true" />
        <div className="pr-card">
          <Line e={first} open={openIds.has(first.id)} onToggle={() => onToggle(first.id)}>
            <span className="pr-tags"><span className="tag small">{label(KIND[first.kind] ?? first.kind)}</span><span className="tag small">{channel(first.channel)}</span><b>{actor(first.dir, first.who)}</b></span>
            <span className="pr-sum">{first.summary}</span>
          </Line>
          <Body e={first} open={openIds.has(first.id)} />
        </div>
      </li>
    )
  }
  return (
    <li className="pr-step">
      <time className="num">{range(first, last)}</time>
      <i className={dot} aria-hidden="true" />
      <div className="pr-card">
        <p className="pr-group"><b>{label(KIND[first.kind] ?? first.kind)}, {evs.length} {first.channel === 'gmail' ? 'emails' : 'messages'}</b> <span className="muted">{channel(first.channel)}</span></p>
        <ul className="pr-lines">
          {evs.map((e) => (
            <li key={e.id}>
              <Line e={e} open={openIds.has(e.id)} onToggle={() => onToggle(e.id)}>
                <time className="num">{day(e.at)}</time>
                <span className="pr-sum"><b>{actor(e.dir, e.who)}</b> {e.summary}</span>
              </Line>
              <Body e={e} open={openIds.has(e.id)} />
            </li>
          ))}
        </ul>
      </div>
    </li>
  )
}

function Person({ x }: { x: Person }) {
  return (
    <span className="pr-person">
      <span className={`pr-chip${x.email ? ' has-tip' : ''}`} tabIndex={x.email ? 0 : undefined}>
        <span className="tag">{x.name}</span>
        {x.email && <span className="pr-tip" role="tooltip">{x.email}</span>}
      </span>
      {x.role && <span className="muted">{x.role}</span>}
    </span>
  )
}

function Detail({ p, openIds, onToggle }: { p: Loaded; openIds: ReadonlySet<string>; onToggle: (id: string) => void }) {
  const sorted = [...p.events].sort((a, b) => a.at.localeCompare(b.at))
  const steps = groupSteps(p.events)
  const tags = [...p.titles, ...new Set(sorted.map((e) => channel(e.channel)))]
  const nInt = p.events.filter((e) => e.kind === 'interview').length
  if (nInt) tags.push(`${nInt} ${nInt === 1 ? 'interview' : 'interviews'}`)
  if (p.events.some((e) => e.kind === 'assessment')) tags.push('Assessment')
  const brief = (p.brief ?? '').split(/\n\s*\n/u).map((t) => t.trim()).filter(Boolean)
  return (
    <>
      <div className="th-head">
        <div>
          <b>{p.company}</b>
          {p.via && <span className="who-sub"><span>Via {p.via}</span></span>}
        </div>
        <Status p={p} />
      </div>
      <div className="pr-tags-row">
        {tags.map((t) => <span key={t} className="tag small">{t}</span>)}
        <Move_ move={p.move} />
      </div>
      {brief.length > 0 && (
        <section className="pr-brief" aria-label="About this prospect">
          <p className="pr-cap">About this prospect</p>
          {brief.map((t, i) => <p key={i}>{maskPay(t)}</p>)}
        </section>
      )}
      {p.people.length > 0 && <div className="pr-people" aria-label="People">{p.people.map((x) => <Person key={x.name} x={x} />)}</div>}
      <h2 className="pr-h">Where it stands</h2>
      <p>{p.next}{p.move !== 'none' && <> <span className="muted">{MOVE[p.move]}.</span></>}</p>
      {isStale(p) && <p className="pr-stale">New steps arrived after this was written. Your next /retro refreshes it.</p>}
      {p.questions.length > 0 && (
        <>
          <h2 className="pr-h">Questions for /retro</h2>
          <ul className="pr-qs">{p.questions.map((q) => <li key={q.id}>{q.text}{q.answer && <p className="muted">Your answer: {q.answer}</p>}</li>)}</ul>
        </>
      )}
      <h2 className="pr-h">Timeline</h2>
      {steps.length === 0 ? <p className="ctx-note">No events were saved for this prospect.</p> : (
        <ol className="pr-tl" aria-label="Timeline">
          {steps.map((evs, i) => {
            const before = i > 0 ? gap(steps[i - 1]!.at(-1)!.at, evs[0]!.at) : 0
            return (
              <Fragment key={evs[0]!.id}>
                {before > SILENT && silence(before)}
                <Step evs={evs} openIds={openIds} onToggle={onToggle} />
              </Fragment>
            )
          })}
          {p.state !== 'closed' && p.quiet > SILENT && silence(p.quiet)}
        </ol>
      )}
    </>
  )
}

function UnlinkedDetail({ u, known }: { u: Unlinked; known: ReadonlyMap<string, string> }) {
  return (
    <>
      <div className="th-head">
        <div>
          <b>{u.who || 'Unknown sender'}</b>
          {u.company && <span className="who-sub"><span>{u.company}</span></span>}
        </div>
      </div>
      <div className="pr-tags-row"><span className="tag small">{channel(u.channel)}</span></div>
      <p>{maskPay(u.summary)}</p>
      <p className="pr-cap pr-gap">Question for /retro</p>
      <p>{maskPay(u.question)}</p>
      {u.candidates.length > 0 && (
        <>
          <p className="pr-cap pr-gap">Could be</p>
          <div className="pr-people">{u.candidates.map((c) => <a key={c} className="tag" href={addr('prospects', c)} onClick={(e) => { e.preventDefault(); go(addr('prospects', c)) }}>{known.get(c) ?? c}</a>)}</div>
        </>
      )}
      {u.answer && <p className="muted">Your answer: {maskPay(u.answer)}</p>}
    </>
  )
}

// Prospects: one conversation with one employer each, from my-prospects/. The screen only reads. The address carries the choice.
export function Prospects() {
  const { prospects, problem } = useMemo(() => loadProspects(), [])
  const path = usePath()
  const unlinked = useMemo(() => loadUnlinked(), [])
  const uid = path[1] === 'unlinked' ? path[2] : undefined
  const id = path[1]
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set())
  const by = (s: State) => prospects.filter((p) => p.state === s)
  const ints = useMemo(() => new Map(prospects.flatMap((p) => { const r = interviewing(p); return r ? [[p.id, r] as const] : [] })), [prospects])
  const hot = prospects.filter((p) => ints.has(p.id)).map((p) => [p, ints.get(p.id)!] as [Loaded, Rounds]).sort(byInterview).map(([p]) => p)
  const rows: Row[] = [
    { key: 'interviewing', head: 'Interviewing', rows: hot.map((p) => ({ p })) },
    ...(['active', 'dormant', 'closed'] as State[]).map((s) => ({ key: s, head: STATE_WORD[s], rows: by(s).filter((p) => !ints.has(p.id)).map((p): Row['rows'][number] => ({ p })) })),
    { key: 'unlinked', head: 'Not linked yet', rows: unlinked.map((u) => ({ u })) },
  ]
  const groups = rows.filter((g) => g.rows.length > 0 || (g.key !== 'unlinked' && g.key !== 'interviewing'))
  const rowKey = (r: Item): string => ('p' in r ? r.p.id : `unlinked/${r.u.id}`)
  const names = new Map(prospects.map((p) => [p.id, p.company]))
  const current: Item | null = (uid !== undefined ? unlinked.find((u) => u.id === uid) : undefined) ? { u: unlinked.find((u) => u.id === uid)! }
    : prospects.find((p) => p.id === id) ? { p: prospects.find((p) => p.id === id)! }
    : groups.find((g) => g.rows.length > 0)?.rows[0] ?? null
  const title = prospects.length === 0 && unlinked.length === 0 ? 'No prospects yet' : `${by('active').length} active ${by('active').length === 1 ? 'prospect' : 'prospects'}, ${by('dormant').length} dormant, ${by('closed').length} closed`
  return (
    <>
      <PageHeader cap="Prospects" title={title} />
      {problem ? <EmptyState icon={Handshake} title="The prospects can't be read"><p>{problem}</p></EmptyState>
        : current === null ? <EmptyState icon={Handshake} title="No prospects yet"><p>No conversation has moved two steps past its application yet.</p></EmptyState>
        : (
          <ListDetail
            label="Prospects"
            groups={groups}
            id={rowKey}
            selected={rowKey(current)}
            onSelect={(r) => go('p' in r ? addr('prospects', r.p.id) : addr('prospects', 'unlinked', r.u.id), { replace: true })}
            row={(r) => 'u' in r ? (
              <ListRow
                lead={<Tile name={r.u.company || r.u.who || '?'} />}
                name={[r.u.who, r.u.company].filter(Boolean).join(', ') || 'Unknown sender'}
                meta={r.u.at ? <span title={longDate(r.u.at.slice(0, 10))}>{day(r.u.at)}</span> : undefined}
              />
            ) : ((p) => (
              <ListRow
                lead={<Tile name={p.company} />}
                name={p.company}
                meta={p.last ? <span title={longDate(p.last)}>{day(p.last)}</span> : undefined}
                line={[ints.has(p.id) && roundLine(ints.get(p.id)!), p.via && `Via ${p.via}`, p.titles.at(-1)].filter(Boolean).join(' · ') || undefined}
                foot={<>{reason(p) && <span>{reason(p)}</span>}{p.state !== 'closed' && <Move_ move={p.move} />}</>}
              />
            ))(r.p)}
          >
            {'u' in current ? <UnlinkedDetail key={current.u.id} u={current.u} known={names} /> : <Detail key={current.p.id} p={current.p} openIds={openIds} onToggle={(k) => setOpenIds((s) => toggleSet(s, k))} />}
          </ListDetail>
        )}
    </>
  )
}
