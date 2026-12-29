import type { Card } from '../data/types.ts'
import { INFO, classify } from '../data/holds.ts'
import { laneKey, wasApplied } from '../data/board.ts'
import { pct } from './format.ts'

export type SortKey = 'match' | 'company' | 'role' | 'source' | 'channel' | 'column' | 'location' | 'dateFound' | 'appliedDate'
type SortDir = 'asc' | 'desc'
export interface Sort { key: SortKey; dir: SortDir }

export interface Filters {
  q: string
  sources: string[]          // empty means every source
  columns: string[]          // board columns; empty means all
  minMatch: number | null
}

export const NO_FILTERS: Filters = { q: '', sources: [], columns: [], minMatch: null }

export const SORT_LABELS: Record<SortKey, string> = {
  match: 'Match', company: 'Company', role: 'Role', source: 'Source', channel: 'Channel',
  column: 'Status', location: 'Location', dateFound: 'Date found', appliedDate: 'Date applied',
}

// Scores and dates read best highest or newest first; text reads best A to Z.
export const defaultDir = (key: SortKey): SortDir => (key === 'match' || key === 'dateFound' || key === 'appliedDate' ? 'desc' : 'asc')

export const isFiltered = (f: Filters): boolean =>
  f.q.trim() !== '' || f.sources.length > 0 || f.columns.length > 0 || f.minMatch !== null

export function applyFilters(cards: Card[], f: Filters): Card[] {
  const q = f.q.trim().toLowerCase()
  return cards.filter((c) =>
    (!q || c.company.toLowerCase().includes(q) || c.role.toLowerCase().includes(q)) &&
    (f.sources.length === 0 || f.sources.includes(laneKey(c))) &&
    (f.columns.length === 0 || f.columns.includes(c.column)) &&
    (f.minMatch === null || (c.match !== null && c.match >= f.minMatch)))
}

// Empty values always sort last, whichever way the sort runs.
export function sortCards(cards: Card[], sort: Sort, order: readonly string[]): Card[] {
  const sign = sort.dir === 'asc' ? 1 : -1
  const val = (c: Card): string | number | null => {
    switch (sort.key) {
      case 'match': return c.match
      case 'column': { const i = order.indexOf(c.column); return i < 0 ? order.length : i }
      default: return c[sort.key].trim().toLowerCase() || null
    }
  }
  return [...cards].sort((a, b) => {
    const x = val(a)
    const y = val(b)
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
    return d * sign || (b.match ?? -1) - (a.match ?? -1) || a.company.localeCompare(b.company)
  })
}

// The one reason a held role shows on its card or row: the first recorded hold, named in plain words. Other roles have none.
export function reasonOf(c: Card): string | null {
  const first = c.holdReasons?.[0]
  if (!first) return null
  const kind = classify(first, false).kind
  return INFO[kind].label
}

// Whole days from the application to the rejection. Null when the role was not rejected or a date is missing.
function daysToReject(c: Card): number | null {
  if (c.column !== 'rejected') return null
  const d = (Date.parse(c.responseDate.slice(0, 10)) - Date.parse(c.appliedDate.slice(0, 10))) / 86_400_000
  return Number.isFinite(d) && d >= 0 ? Math.round(d) : null
}

// How long a rejection took, for its card, its row and the drawer.
export function rejectedAfter(c: Card): string | null {
  const d = daysToReject(c)
  return d === null ? null : d === 0 ? 'Same day' : `After ${d} ${d === 1 ? 'day' : 'days'}`
}

// The line over the Rejected column that sets the rejections against every application in view. Pass the cards before the
// status filter, so the share keeps its whole.
export function rejectionNote(cards: readonly Card[]): string {
  const sent = cards.filter(wasApplied)
  const rejected = sent.filter((c) => c.column === 'rejected')
  const days = rejected.map(daysToReject).filter((d) => d !== null).sort((a, b) => a - b)
  const half = days[Math.ceil(days.length / 2) - 1]
  const quiet = sent.filter((c) => c.response === '').length
  return [
    `${pct(rejected.length, sent.length)} of ${sent.length} ${sent.length === 1 ? 'application' : 'applications'}.`,
    days.length < 4 ? '' : half === 0 ? 'Half came the same day.' : `Half came within ${half} ${half === 1 ? 'day' : 'days'}.`,
    quiet > 0 ? `${quiet} ${quiet === 1 ? 'has' : 'have'} no answer yet.` : '',
  ].filter(Boolean).join(' ')
}
