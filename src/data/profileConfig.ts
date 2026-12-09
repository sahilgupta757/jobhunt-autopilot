// The few profile settings the dashboard shell follows, read from the allowlisted slice of inputs.toml that vite.config.ts emits.
// Nothing else in that file reaches the browser. A missing key gives a neutral default, so an older profile renders as it did.
import { parse } from 'smol-toml'
import { readText } from './files.ts'

export type OptionalArea = 'learn' | 'projects' | 'notebook'

export interface ProfileConfig {
  areas: readonly string[]                              // the optional left-rail areas that are on
  interviewer: string                                   // the Learn grader's role, as one phrase
  liveSources: readonly string[] | null                 // the application lanes in search.live_sources; null when the file does not say
  liveLanes: readonly string[] | null                   // the outreach lanes in prospect.live_lanes; null when the file does not say
  parts: Readonly<Record<string, { label: string; max: number }>>
}

const ALL_AREAS: readonly string[] = ['learn', 'projects', 'notebook']
const PART_MAX: Record<string, number> = { fd_30: 30, ai_25: 25, reach_20: 20, level_15: 15, stack_10: 10 }
const PART_DEFAULT: Record<string, string> = { fd_30: 'Core fit', ai_25: 'Domain fit', reach_20: 'Reach', level_15: 'Level', stack_10: 'Tools' }
const strs = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null)

function read(): ProfileConfig {
  let t: Record<string, any> = {}
  try { t = parse(readText('/my-profile/inputs.toml') ?? '') as Record<string, any> } catch { /* an unreadable slice gives the defaults */ }
  const parts: Record<string, { label: string; max: number }> = {}
  for (const k of Object.keys(PART_MAX)) {
    const label = t.scores?.parts?.[k]?.label
    parts[k] = { label: typeof label === 'string' && label.trim() ? label : PART_DEFAULT[k], max: PART_MAX[k] }
  }
  return {
    areas: strs(t.dashboard?.areas) ?? ALL_AREAS,
    interviewer: typeof t.learn?.interviewer === 'string' ? t.learn.interviewer : '',
    liveSources: strs(t.search?.live_sources),
    liveLanes: strs(t.prospect?.live_lanes),
    parts,
  }
}

export const profileConfig: ProfileConfig = read()
export const areaOn = (key: string): boolean => !(ALL_AREAS as readonly string[]).includes(key) || profileConfig.areas.includes(key)
