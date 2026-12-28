// Keeps a run's Chrome work in its own window and behind whatever the candidate is doing. chrome-tabs.ts starts it. `stated` 2026-12-28
//   osascript -l JavaScript chrome-focus.js window <dir>   open a window for the run in Chrome, so the new tab group lands in it
//   osascript -l JavaScript chrome-focus.js guard <dir>    watch while Chrome calls are being made, and undo any focus a page or tool took
// <dir> is my-sessions/.chrome-focus. `beat` is touched before and after every Chrome call. `making` exists while a tab group is being made, and holds
// the tab count of the run's window before it, so focus goes back the moment the new tab is there.
// `window` holds the id of the run's window, `guard` the pid of the one guard and `log` each focus it gave back.
// A change the candidate made is left alone: a mouse press, a swipe between desktops, or the cmd, ctrl or option key, just before it. So is any
// change with no Chrome call in progress, and one that comes back within seconds of being undone, because then the candidate means it. `stated` 2026-12-28
// `busy/<agent>` exists while that agent's Chrome call runs, and `ended` is touched when one ends.
ObjC.import('AppKit'); ObjC.import('CoreGraphics')
const fm = $.NSFileManager.defaultManager
const read = (p) => { const s = $.NSString.stringWithContentsOfFileEncodingError(p, 4, null); return s.isNil() ? '' : ObjC.unwrap(s).trim() }
const write = (p, s) => $(s).writeToFileAtomicallyEncodingError(p, true, 4, null)
const age = (p) => { const a = fm.attributesOfItemAtPathError(p, null); return a.isNil() ? Infinity : -a.objectForKey('NSFileModificationDate').timeIntervalSinceNow }
const spin = (s) => $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(s))
const frontPid = () => Number($.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier)

// The candidate's own Chrome, never one a Playwright script started: those carry --user-data-dir.
function chromePid() {
  const app = Application.currentApplication(); app.includeStandardAdditions = true
  const l = app.doShellScript("ps -axo pid=,command= | grep '/MacOS/Google Chrome' | grep -v -e Helper -e user-data-dir -e grep || true").split('\r').filter(Boolean)
  return l.length ? parseInt(l[0].trim(), 10) : 0
}

function openWindow(dir) {
  const pid = chromePid()
  if (!pid) return 'chrome is not running'
  const c = Application(pid), id = read(`${dir}/window`)
  const old = id && c.windows().find((w) => String(w.id()) === id)
  // The extension opens its tab in the window Chrome had active last, and a window that is only raised again does not count (seen 28 Dec
  // 2026: the tab landed among the candidate's own). A new window does, so each tab group gets one, and the last one goes if it is blank.
  const w = c.Window().make()
  write(`${dir}/window`, String(w.id()))
  write(`${dir}/making`, String(w.tabs.length))
  if (old && old.tabs.length === 1 && /^(chrome:\/\/new-?tab|about:blank)/.test(old.tabs[0].url())) old.close()
  return `made ${w.id()}`
}

// 1, 3 and 25 are mouse presses. 30 is the dock's swipe between desktops, seen on macOS 27.
const byUser = () => [1, 3, 25].some((t) => $.CGEventSourceSecondsSinceLastEventType(1, t) < 1.2) || $.CGEventSourceSecondsSinceLastEventType(1, 30) < 2.5 || (Number($.CGEventSourceFlagsState(1)) & 0x1c0000) !== 0

function guard(dir) {
  const me = String($.NSProcessInfo.processInfo.processIdentifier), beat = `${dir}/beat`
  const pid = chromePid()
  if (!pid) return
  write(`${dir}/guard`, me)
  const c = Application(pid)
  const look = () => { const w = c.windows[0]; return { pid: frontPid(), win: String(w.id()), tab: String(w.activeTab.id()) } }
  const working = () => { // a call is running, or ended a moment ago, since a pop-up may open late
    const l = fm.contentsOfDirectoryAtPathError(`${dir}/busy`, null)
    const names = l.isNil() ? [] : ObjC.deepUnwrap(l)
    return age(`${dir}/ended`) < 1.5 || names.some((n) => age(`${dir}/busy/${n}`) < 40)
  }
  let was = null, moved = 0, undone = 0
  while (age(beat) < 120 && read(`${dir}/guard`) === me) {
    spin(age(`${dir}/making`) < 15 ? 0.03 : 0.1)
    let now
    try { now = look() } catch (e) { continue }
    const same = was && now.pid === was.pid && (now.pid !== pid || (now.win === was.win && now.tab === was.tab))
    if (!was || same) { if (!was || now.pid !== pid) was = was && now.pid !== pid ? { ...now, win: was.win, tab: was.tab } : now; continue }
    if (byUser()) { was = now; continue }
    if (age(`${dir}/making`) < 15) { // the new tab group must land in the run's window first
      const n = Number(read(`${dir}/making`)), id = read(`${dir}/window`)
      try { if (!n || c.windows().find((w) => String(w.id()) === id).tabs.length <= n) continue } catch (e) { continue }
    }
    const took = now.pid === pid && working() && was.win !== read(`${dir}/window`) && !(Date.now() - undone < 6000 && Date.now() - undone > 700)
    if (!took) { was = now; continue }
    if (++moved > 5) { was = now; moved = 0; continue } // it will not go back, so do not fight over it
    try {
      if (was.pid !== pid) {
        const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(was.pid)
        a.activateWithOptions(2)
        spin(0.15)
        if (frontPid() === pid) { const app = Application.currentApplication(); app.includeStandardAdditions = true; app.doShellScript(`open -b '${ObjC.unwrap(a.bundleIdentifier)}'`) }
      }
      const w = c.windows().find((x) => String(x.id()) === was.win)
      if (w) {
        const at = w.tabs.id().map(String).indexOf(was.tab)
        if (at >= 0 && w.activeTabIndex() !== at + 1) w.activeTabIndex = at + 1
        if (now.win !== was.win) w.index = 1
      }
      undone = Date.now()
      const h = $.NSFileHandle.fileHandleForWritingAtPath(`${dir}/log`)
      const line = `${new Date().toISOString()} gave focus back: ${JSON.stringify(now)} -> ${JSON.stringify(was)}\n`
      if (h.isNil()) write(`${dir}/log`, line)
      else { h.seekToEndOfFile; h.writeData($(line).dataUsingEncoding(4)); h.closeFile }
    } catch (e) { was = now }
    spin(0.2)
    try { const n = look(); if (n.pid === was.pid && (n.pid !== pid || n.win === was.win)) moved = 0 } catch (e) { /* next look */ }
  }
}

function run(argv) { return argv[0] === 'window' ? openWindow(argv[1]) : guard(argv[1]) }
