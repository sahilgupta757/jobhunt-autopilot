import type { OutreachLane } from '../constants.ts'
import type { CsvRow } from './csv.ts'

// The /outreach lane of a contacted.csv row: the stored `lane`, else inferred for a row written before the column existed.
export function laneOf(r: CsvRow): OutreachLane | '' {
  if (r['lane']) return r['lane'] as OutreachLane
  if (r['role_id']) return 'roles'
  if (r['post_url']) return 'posts'
  return ''
}
