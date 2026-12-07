// Chrome tab ownership. Every agent of one session shares one Claude in Chrome tab group, so an agent
// could close or drive a tab that a sibling agent opened. This hook records which agent opened each
// tab and refuses any call that names a tab another agent owns, or names no tab at all.
// MODE=post records a tab on tabs_create_mcp and forgets it on tabs_close_mcp.
// MODE=pre denies a page call with no tabId, and a call on a tab another agent owns.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type HookInput = {
  session_id?: unknown
  agent_id?: unknown
  tool_name?: string
  tool_input?: Record<string, unknown>
  tool_response?: unknown
}

function deny(reason: string): never {
  console.log(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  }))
  process.exit(0)
}

let d: HookInput = {}
try { d = JSON.parse(process.env.HOOK_INPUT || '{}') } catch { process.exit(0) }
const clean = (v: unknown) => String(v).replace(/[^A-Za-z0-9_-]/gu, '_')
const sid = clean(d.session_id || 'nosession')
const me = d.agent_id ? clean(d.agent_id) : 'main'
const dir = join(process.env.TMPDIR || '/tmp', `jobhunt-chrome-tabs-${sid}`)
const short = (n: string) => (n.split('__').pop() || n)
const tool = short(d.tool_name || '')

// Tools that act on no tab.
const NO_TAB = new Set(['select_browser', 'list_connected_browsers', 'switch_browser', 'tabs_context_mcp', 'tabs_create_mcp'])

function owner(tab: string): string {
  try { return readFileSync(join(dir, tab), 'utf8').trim() } catch { return '' }
}

function record(tab: string, who: string, exclusive: boolean): boolean {
  try { mkdirSync(dir, { recursive: true }) } catch { /* best effort */ }
  try { writeFileSync(join(dir, tab), who, { flag: exclusive ? 'wx' : 'w' }); return true } catch { return false }
}

const text = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))

if (process.env.MODE === 'post') {
  const out = text(d.tool_response)
  if (tool === 'tabs_create_mcp') {
    const m = /Created new tab\. Tab ID: (\d+)/u.exec(out)
    if (m) record(m[1], me, false)
  } else if (tool === 'tabs_close_mcp') {
    const m = /Closed tab (\d+)/u.exec(out)
    if (m) { try { rmSync(join(dir, m[1]), { force: true }) } catch { /* best effort */ } }
  } else if (tool === 'tabs_context_mcp' && d.tool_input?.createIfEmpty) {
    // A group made by createIfEmpty starts with one tab, and it is the caller's.
    const ids = [...out.matchAll(/\\?"tabId\\?":\s*(\d+)/gu)].map((m) => m[1])
    const uniq = [...new Set(ids)]
    if (uniq.length === 1 && !owner(uniq[0])) record(uniq[0], me, true)
  }
  process.exit(0)
}

// MODE=pre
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
  if (c.name === 'tabs_create_mcp' && tool === 'browser_batch') {
    deny('Call tabs_create_mcp on its own, outside browser_batch, so the new tab is recorded as yours. ' + OWN)
  }
  if (NO_TAB.has(c.name)) continue
  const raw = c.input.tabId
  if (raw === undefined || raw === null || raw === '') {
    deny(`${c.name} was called with no tabId. Without one it acts on the first tab of the shared group, which may be another agent's. ` + OWN)
  }
  const tab = clean(raw)
  const who = owner(tab)
  if (who && who !== me) {
    deny(`Tab ${tab} belongs to another agent running beside you. Leave it alone. Create your own tab with tabs_create_mcp and work there. ` + OWN)
  }
  if (!who && !record(tab, me, true) && owner(tab) !== me) {
    deny(`Tab ${tab} was just claimed by another agent. Create your own tab with tabs_create_mcp and work there. ` + OWN)
  }
}
process.exit(0)
