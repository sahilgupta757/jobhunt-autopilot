// Ledger statuses and board lanes at engine commit 85a71e6. constants.ts re-exports the sets; the
// dashboard imports everything. STATUSES and LANES hold every legacy value too.
export const STATUSES: ReadonlySet<string> = new Set([
  'new', 'extracted', 'ready', 'scored', 'queued', 'applied', 'skipped', 'wrong_job',
  'held', 'blocked_info', 'account', 'dropped',
])
// `blocked_info` is the older name for `held`. One row may still carry it; nothing new writes it.
export const HELD_STATUSES: ReadonlySet<string> = new Set(['held', 'blocked_info'])
// Rows that wait on the candidate. `account` waits for an account only the candidate can make, so it stays out of
// HELD_STATUSES: the retro question list and `ingest age` never see it. stated 2026-11-26
export const WAITING_STATUSES: ReadonlySet<string> = new Set([...HELD_STATUSES, 'account'])
export const LANES: readonly string[] = [
  'swept', 'matching', 'matched', 'tailoring', 'tailored', 'applying', 'sent', 'held',
  'dropped', 'blocked',
]
// A lane only an old board carries. validate accepts it on a closed session.
export const LEGACY_LANES: ReadonlySet<string> = new Set(['ready_to_send'])

// Legacy value -> the column that holds its current equivalent. Only the dashboard uses it.
const LEGACY_STATUS = new Map<string, string>([['blocked_info', 'held']])
export const currentStatus = (status: string): string => LEGACY_STATUS.get(status) ?? status

// The prospect log (my-prospects/). Shapes are in section 10 of process/contracts.md.
export const PROSPECT_CLOSE_REASONS: readonly string[] = ['rejected', 'declined', 'role_closed', 'hired', 'other']
// An unlinked item's `resolved` is '', `dropped`, or one of these prefixes followed by a prospect id.
export const UNLINKED_RESOLVED: readonly string[] = ['linked:', 'new:']
export const PROSPECT_MOVES: readonly string[] = ['you', 'them', 'none']
export const EVENT_CHANNELS: readonly string[] = ['gmail', 'linkedin', 'naukri', 'call', 'application', 'other']
export const EVENT_DIRS: readonly string[] = ['in', 'out', 'both', 'none']
export const EVENT_KINDS: readonly string[] = [
  'application', 'invite', 'message', 'scheduling', 'interview', 'assessment', 'rejection', 'offer', 'note',
]
