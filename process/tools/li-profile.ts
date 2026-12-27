// The one signed-in LinkedIn Chrome profile that the harvest, Easy Apply and messaging scripts share, and the wait for it. Only one Chrome
// can hold it. A caller waits here, inside the script. A shell loop on `pgrep -f` matches its own command line and those of other loops, so
// two such loops wait on each other for ever. `ours` 2026-12-27
import { readlinkSync } from 'node:fs'
import { join } from 'node:path'
import * as C from '../constants.ts'

export const PROFILE = join(C.REPO, '.playwright/linkedin')
export const PROFILE_POLL_MS = 5_000

// Chrome keeps SingletonLock in the profile folder as a link to `<host>-<pid>`. A live pid means another script holds the profile.
export function profileBusy(profile = PROFILE): boolean {
  try {
    const pid = Number(/-(\d+)$/u.exec(readlinkSync(join(profile, 'SingletonLock')))?.[1])
    if (!pid) return false
    process.kill(pid, 0)
    return true
  } catch { return false }
}

// Waits up to maxMs for the profile. True when it is free, false when another script still holds it at the end.
export async function profileFree(maxMs: number, say: (s: string) => void = () => {}, profile = PROFILE): Promise<boolean> {
  const end = Date.now() + maxMs
  for (let said = false; profileBusy(profile); said = true) {
    const left = end - Date.now()
    if (left <= 0) return false
    if (!said) say(`waiting up to ${Math.ceil(maxMs / 1000)} s: another script holds the .playwright/linkedin profile`)
    await new Promise((r) => setTimeout(r, Math.min(left, PROFILE_POLL_MS)))
  }
  return true
}
