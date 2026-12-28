// Chrome tab ownership and tidiness. Every agent of one session shares one Claude in Chrome tab group.
// The group vanishes when its last tab closes, and the next createIfEmpty opens a new window with a new
// group, so a run spreads over windows. This hook keeps one run in one group and one window:
//   - it records which agent opened each tab, and denies any call on another agent's tab or with no tabId;
//   - it never lets an agent close the group's last tab: that tab becomes the group's keeper, and the
//     parent closes it when the run closes;
//   - it stops an agent from finishing while it still holds an open tab, unless the tab is held for the
//     candidate's input;
//   - it puts the run's tabs in a window of their own and keeps that window behind the candidate's work, through
//     chrome-focus.js. `stated` 2026-12-28
// Hook modes (stdin through chrome-tabs.sh): pre, post, stop.
// Commands (run from the project root):
//   node .claude/hooks/chrome-tabs.ts hold <tabId> <row id>   keep a tab open for the candidate
//   node .claude/hooks/chrome-tabs.ts gone <tabId>            forget a tab that no longer exists
//   node .claude/hooks/chrome-tabs.ts keepers                 list keeper tabs, for the parent to close
// A tab file holds "<owner> working", "<owner> held <row>" or "<owner> keeper".
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type HookInput = {
  session_id?: unknown
  agent_id?: unknown
  tool_name?: string
  tool_input?: Record<string, unknown>
  tool_response?: unknown
  stop_hook_active?: boolean
}

const clean = (v: unknown) => String(v).replace(/[^A-Za-z0-9_-]/gu, '_')
const proj = process.env.PROJ ?? process.cwd()
const root = join(proj, 'my-sessions', '.chrome-tabs')
const short = (n: string) => (n.split('__').pop() || n)
const text = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))

type Tab = { owner: string; state: 'working' | 'held' | 'keeper'; row: string }
function readTab(dir: string, tab: string): Tab | null {
  try {
    const [owner, state, ...row] = readFileSync(join(dir, tab), 'utf8').trim().split(' ')
    return { owner, state: (state as Tab['state']) || 'working', row: row.join(' ') }
  } catch { return null }
}
function writeTab(dir: string, tab: string, t: Tab, exclusive = false): boolean {
  try { mkdirSync(dir, { recursive: true }) } catch { /* best effort */ }
  try { writeFileSync(join(dir, tab), `${t.owner} ${t.state}${t.row ? ' ' + t.row : ''}`, { flag: exclusive ? 'wx' : 'w' }); return true } catch { return false }
}
const dropTab = (dir: string, tab: string) => { try { rmSync(join(dir, tab), { force: true }) } catch { /* best effort */ } }
const sessions = () => { try { return readdirSync(root).map((s) => join(root, s)) } catch { return [] } }

// ---- commands ----------------------------------------------------------------------------------------------------
const cmd = process.argv[2]
if (cmd === 'hold' || cmd === 'gone' || cmd === 'keepers') {
  if (cmd === 'keepers') {
    const now = Date.now()
    for (const dir of sessions()) {
      // A session folder untouched for 3 days belongs to a run long over.
      try { if (now - statSync(dir).mtimeMs > 3 * 86_400_000) { rmSync(dir, { recursive: true, force: true }); continue } } catch { continue }
      for (const f of readdirSync(dir)) if (/^\d+$/.test(f) && readTab(dir, f)?.state === 'keeper') console.log(f)
    }
    process.exit(0)
  }
  const tab = clean(process.argv[3] ?? '')
  const dir = sessions().find((d) => existsSync(join(d, tab)))
  if (!tab || !dir) { console.error(`no record of tab ${tab}`); process.exit(2) }
  if (cmd === 'gone') { dropTab(dir, tab); console.log(`forgot tab ${tab}`); process.exit(0) }
  const row = (process.argv[4] ?? '').trim()
  if (!row) { console.error('usage: chrome-tabs.ts hold <tabId> <row id>'); process.exit(2) }
  const t = readTab(dir, tab)!
  writeTab(dir, tab, { ...t, state: 'held', row: clean(row) })
  console.log(`tab ${tab} held open for the candidate: ${row}`)
  process.exit(0)
}

// ---- hooks -------------------------------------------------------------------------------------------------------
let d: HookInput = {}
try { d = JSON.parse(process.env.HOOK_INPUT || '{}') } catch { process.exit(0) }
const dir = join(root, clean(d.session_id || 'nosession'))
const me = d.agent_id ? clean(d.agent_id) : 'main'
const tool = short(d.tool_name || '')
const groupFile = join(dir, 'group.json')

// ---- focus: the run's own window, never in front of the candidate's work ------------------------------------------
const focusDir = join(proj, 'my-sessions', '.chrome-focus')
const focusScript = join(proj, '.claude', 'hooks', 'chrome-focus.js')
const wait = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const guardPid = () => { try { return Number(readFileSync(join(focusDir, 'guard'), 'utf8')) } catch { return 0 } }
const alive = (pid: number) => { try { return pid > 0 && (process.kill(pid, 0), true) } catch { return false } }
// Runs before each Chrome call. A focus fault never blocks the call.
function guardFocus(newGroup: boolean) {
  if (process.platform !== 'darwin') return
  try {
    mkdirSync(focusDir, { recursive: true })
    writeFileSync(join(focusDir, 'beat'), '')
    mkdirSync(join(focusDir, 'busy'), { recursive: true })
    writeFileSync(join(focusDir, 'busy', me), '')
    if (!alive(guardPid())) {
      spawn('osascript', ['-l', 'JavaScript', focusScript, 'guard', focusDir], { detached: true, stdio: 'ignore' }).unref()
      for (let i = 0; i < 20 && !alive(guardPid()); i++) wait(100)
      wait(300) // its first look must show the candidate's window
    }
    if (newGroup) {
      writeFileSync(join(focusDir, 'making'), '')
      execFileSync('osascript', ['-l', 'JavaScript', focusScript, 'window', focusDir], { timeout: 10_000, stdio: 'ignore' })
    }
  } catch { try { rmSync(join(focusDir, 'making'), { force: true }) } catch { /* best effort */ } }
}

function deny(reason: string): never {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }))
  process.exit(0)
}

if (process.env.MODE === 'stop') {
  if (d.stop_hook_active || me === 'main') process.exit(0)
  let open: string[] = []
  try { open = readdirSync(dir).filter((f) => /^\d+$/.test(f) && (() => { const t = readTab(dir, f); return t?.owner === me && t.state === 'working' })()) } catch { process.exit(0) }
  if (!open.length) process.exit(0)
  console.log(JSON.stringify({
    decision: 'block',
    reason: `You still hold open Chrome tab(s) ${open.join(', ')}. Close each with tabs_close_mcp before you finish. ` +
      'If the row is held for the candidate\'s input and the page should stay open for them, run ' +
      '`node .claude/hooks/chrome-tabs.ts hold <tabId> <row id>` instead and name the tab in your report. ' +
      'If a tab no longer exists, run `node .claude/hooks/chrome-tabs.ts gone <tabId>`.',
  }))
  process.exit(0)
}

if (process.env.MODE === 'post') {
  const out = text(d.tool_response)
  try { rmSync(join(focusDir, 'making'), { force: true }); rmSync(join(focusDir, 'busy', me), { force: true }); writeFileSync(join(focusDir, 'ended'), ''); writeFileSync(join(focusDir, 'beat'), '') } catch { /* no focus folder yet */ }
  // Every Chrome reply ends with the group's tab list. Keep the newest one, to know the group's last tab.
  const at = Math.max(out.indexOf('availableTabs'), out.indexOf('Available tabs'))
  if (at >= 0) {
    const ids = [...new Set([...out.slice(at).matchAll(/tabId\\?"?:?\s*(\d+)/gu)].map((m) => m[1]))]
    try { mkdirSync(dir, { recursive: true }); writeFileSync(groupFile, JSON.stringify(ids)) } catch { /* best effort */ }
  } else if (/tab group no longer exists|has no tab group/i.test(out)) {
    try { mkdirSync(dir, { recursive: true }); writeFileSync(groupFile, '[]') } catch { /* best effort */ }
  }
  if (tool === 'tabs_create_mcp') {
    const m = /Created new tab\. Tab ID: (\d+)/u.exec(out)
    if (m) writeTab(dir, m[1], { owner: me, state: 'working', row: '' })
  } else if (tool === 'tabs_close_mcp') {
    const m = /Closed tab (\d+)/u.exec(out)
    if (m) {
      dropTab(dir, m[1])
      // The close reply may carry no tab list, so take the closed tab out of the last one seen.
      if (at < 0) {
        try { writeFileSync(groupFile, JSON.stringify((JSON.parse(readFileSync(groupFile, 'utf8')) as string[]).filter((x) => x !== m[1]))) } catch { /* no list yet */ }
      }
    }
  } else if (tool === 'tabs_context_mcp' && d.tool_input?.createIfEmpty) {
    // A group made by createIfEmpty starts with one tab, and it is the caller's.
    const ids = [...new Set([...out.matchAll(/tabId\\?"?:?\s*(\d+)/gu)].map((m) => m[1]))]
    if (ids.length === 1 && !readTab(dir, ids[0])) writeTab(dir, ids[0], { owner: me, state: 'working', row: '' }, true)
  }
  process.exit(0)
}

// MODE=pre
const NO_TAB = new Set(['select_browser', 'list_connected_browsers', 'switch_browser', 'tabs_context_mcp', 'tabs_create_mcp'])
type Call = { name: string; input: Record<string, unknown> }
const calls: Call[] = []
if (tool === 'browser_batch') {
  const actions = Array.isArray(d.tool_input?.actions) ? d.tool_input.actions as Array<Record<string, unknown>> : []
  for (const a of actions) calls.push({ name: short(String(a.name || '')), input: (a.input || {}) as Record<string, unknown> })
} else {
  calls.push({ name: tool, input: d.tool_input || {} })
}

const OWN = 'Keep the tabId that tabs_create_mcp gave you and pass it on every page call. ' +
  'Never use, navigate or close a tab you did not create, even when tabs_context_mcp lists it, ' +
  'because sibling agents share this tab group. The hook .claude/hooks/chrome-tabs.ts enforces this.'

for (const c of calls) {
  if (c.name === 'tabs_create_mcp' && tool === 'browser_batch') deny('Call tabs_create_mcp on its own, outside browser_batch, so the new tab is recorded as yours. ' + OWN)
  if (c.name === 'tabs_close_mcp' && tool === 'browser_batch') deny('Call tabs_close_mcp on its own, outside browser_batch, so the hook can keep the group alive. ' + OWN)
  if (NO_TAB.has(c.name)) continue
  const raw = c.input.tabId
  if (raw === undefined || raw === null || raw === '') deny(`${c.name} was called with no tabId. Without one it acts on the first tab of the shared group, which may be another agent's. ` + OWN)
  const tab = clean(raw)
  const t = readTab(dir, tab)
  // The parent may close a keeper tab, or a tab held for the candidate once they are done with it, when the run closes.
  const parentClose = me === 'main' && c.name === 'tabs_close_mcp' && t && t.state !== 'working'
  if (t && t.owner !== me && !parentClose) deny(`Tab ${tab} belongs to another agent running beside you. Leave it alone. Create your own tab with tabs_create_mcp and work there. ` + OWN)
  if (!t && !writeTab(dir, tab, { owner: me, state: 'working', row: '' }, true) && readTab(dir, tab)?.owner !== me) {
    deny(`Tab ${tab} was just claimed by another agent. Create your own tab with tabs_create_mcp and work there. ` + OWN)
  }
  if (c.name === 'tabs_close_mcp' && me !== 'main') {
    let group: string[] = []
    try { group = JSON.parse(readFileSync(groupFile, 'utf8')) } catch { /* no list yet */ }
    if (group.includes(tab) && group.every((x) => x === tab)) {
      writeTab(dir, tab, { owner: me, state: 'keeper', row: '' })
      deny(`Tab ${tab} is the last tab in the group. Closing it would remove the group, and the next agent would open a new Chrome window. ` +
        'Leave it open as the group\'s keeper: navigate it to about:blank, then finish. You are done with it, and the parent closes it when the run closes.')
    }
  }
}
if (!['select_browser', 'list_connected_browsers', 'switch_browser'].includes(tool)) {
  let group: string[] = []
  try { group = JSON.parse(readFileSync(groupFile, 'utf8')) } catch { /* no list yet */ }
  guardFocus(tool === 'tabs_context_mcp' && d.tool_input?.createIfEmpty === true && !group.length)
}
process.exit(0)
