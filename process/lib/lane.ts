import type { OutreachLane } from '../constants.ts'
import type { CsvRow } from './csv.ts'

// The /outreach lane of a contacted.csv row: the stored `lane`, else inferred for a row written before the column existed.
export function laneOf(r: CsvRow): OutreachLane | '' {
  if (r['lane']) return r['lane'] as OutreachLane
  if (r['role_id']) return 'roles'
  if (r['post_url']) return 'posts'
  return ''
}

// The lane that first found the person. `lane` turns into `connections` once a first message is drafted, and this does not. A row
// written before the column existed is read from its role or its post, else from its lane.
export function foundBy(r: CsvRow): OutreachLane | '' {
  if (r['found_by']) return r['found_by'] as OutreachLane
  if (r['role_id']) return 'roles'
  if (r['post_url']) return 'posts'
  return laneOf(r)
}
