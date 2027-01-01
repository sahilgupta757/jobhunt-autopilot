// Which places abroad a `/hunt --abroad` run works. With `abroad.week` a run works the slots of the day it started, one after another, and the
// remote search first. Without it, every place of `first` and then `rotate`, which starts one place later each day. `stated` 2027-01-01
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Abroad, AbroadPlace } from '../constants.ts'

export type Slot = { name: string; places: readonly AbroadPlace[]; rows: number; remote: boolean }

const IST_MS = 5.5 * 3600_000
// Monday is 0, in IST.
export const weekday = (at: Date): number => (new Date(at.getTime() + IST_MS).getUTCDay() + 6) % 7

// When the session started, so a run that goes past midnight keeps its slots. Now, with no session or no readable start.
export function runStart(S: string | null | undefined): Date {
  try {
    const at = Date.parse(/^started: *(\S+)/mu.exec(readFileSync(join(S ?? '', 'notes.md'), 'utf8'))?.[1] ?? '')
    if (!Number.isNaN(at)) return new Date(at)
  } catch { /* no session */ }
  return new Date()
}

// The run's slots in order. Empty with no `abroad.week`.
export function slotsOn(a: Abroad, at: Date): Slot[] {
  if (!a.week.length) return []
  const days = a.week[weekday(at)].map((places) => ({ name: places.map((p) => p.name).join(', '), places, rows: a.rows_per_slot, remote: false }))
  return a.remote ? [{ name: `${a.remote.name} (remote)`, places: [a.remote], rows: a.remote_rows, remote: true }, ...days] : days
}

// The places Naukri and the portals work. The remote search is LinkedIn's alone.
export function placesOn(a: Abroad, at: Date): AbroadPlace[] {
  if (a.week.length) return a.week[weekday(at)].flat()
  const by = a.rotate.length ? Math.floor((at.getTime() + IST_MS) / 86400e3) % a.rotate.length : 0
  return [...a.first, ...a.rotate.slice(by), ...a.rotate.slice(0, by)]
}
