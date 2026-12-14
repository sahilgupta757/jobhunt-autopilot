import { readText } from './files.ts'
import { SCORE_LABELS, human } from '../components/format.ts'

// Parts 1 and 2 of the match (`fd_30`, `ai_25`) belong to the target role, so their names come from
// part1_label and part2_label under [match] in inputs.toml, read the way Outreach reads the invitation cap. stated 2026-12-14
function matchLabel(key: string): string | null {
  const toml = readText('/my-profile/inputs.toml') ?? ''
  const table = /^\[match\][^\n]*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/mu.exec(toml)?.[1] ?? ''
  const m = new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, 'mu').exec(table)
  return m ? m[1] : null
}

const PART_KEYS: Readonly<Record<string, string>> = { fd_30: 'part1_label', ai_25: 'part2_label' }

// The plain name of one match component, for the score bars.
export function scoreLabel(key: string): string {
  const part = PART_KEYS[key]
  return (part && matchLabel(part)) || SCORE_LABELS[key] || human(key)
}
