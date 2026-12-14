# Account holds implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An account wall puts a row at a new open status, `account`, which `/retro` lists as its own table and the dashboard shows as its own column. The candidate makes the account, says so, and the row goes back to apply once.

**Architecture:** The engine gains one ledger status, `account`, and one set, `WAITING_STATUSES`, which is `HELD_STATUSES` plus `account`. Ingest writes `account` where it writes `skipped` today. `ingest release` accepts it and marks the release `account created`, and a second wall after that note becomes a plain `held` row. `ledger migrate` moves the old skipped account rows across. `engine.ts retro` prints an Accounts to create table. The dashboard reuses its existing account hold kind, Rerun route and pinned-Chrome open route, with new labels and a sixth column.

**Tech stack:** TypeScript on Node 25 (the engine under `process/`), the dashboard server under `server/`, React and Vite under `src/`, and Markdown contracts.

**Design:** approved by the candidate on 26 November 2026, in the brief that asked for this plan. Expiry for account rows is left out on purpose.

## Global constraints

- This repo has no tests and none may be added. Each task's check is `npm run typecheck`, plus a read-only engine command or a write command against a throwaway copy of the ledger.
- Never write the real ledger at `<repo>/my-sessions/ledger`. An open `/retro` sitting owns it. Task 7 is the one exception, and it runs only in the `/retro` session or after the sitting closes.
- Never read `my-profile/profile.md`.
- Every Agent call names its model (haiku, sonnet or opus) and never Fable. Each subagent passes the same rule on.
- Nothing in `process/`, `.claude/`, `src/`, `server/` or `CLAUDE.md` may name the candidate, an employer of theirs or an account they hold. Row ids in this plan are fine, because the plan is not engine code.
- New text in `process/instructions.md` and `process/contracts.md` carries the tag `stated` 2026-11-26.
- Docs use British spelling and plain full sentences.
- Don't drive the dashboard preview. After the typecheck, ask the candidate to check the board once.
- Commit only when the candidate asks. Several sessions share master, so stage only this plan's hunks with `git add -p`.
- Line numbers below are from commit `bf0c88d`. Find each edit by the quoted code, not by the number.

### Throwaway setup, once per working session

The worktree has no `my-profile/`, `my-sessions/` or `node_modules/`, so the engine exits 2 and the typecheck cannot run there. Link the first and third from the main checkout, and never stage the links.

```bash
cd <repo>/.claude/worktrees/nifty-goodall-8f3b35
[ -e my-profile ] || ln -s <repo>/my-profile my-profile
[ -e node_modules ] || ln -s <repo>/node_modules node_modules
S=$(mktemp -d)/scratch && mkdir -p "$S"
cp -r <repo>/my-sessions/ledger "$S/ledger" && rm -rf "$S/ledger/.ingest.lock.d"
node process/engine.ts --ledger "$S/ledger" validate 2>&1 | tail -3
```

`--ledger` also sets the sessions root to `$S`, so a session made in a check lands in the scratch folder. Copy a fresh ledger whenever a check needs the 10 skipped rows again.

---

### Task 1: The `account` status in the engine's vocabulary

**Files:**
- Modify: `process/lib/vocab.ts:3-8`
- Modify: `process/constants.ts:12-16`, `:425-427`, `:530-533`
- Modify: `process/tools/validate.ts:342`
- Modify: `process/tools/outreach.ts:329`
- Modify: `process/tools/session.ts:1250`
- Modify: `process/contracts.md:372-373`

**Interfaces:**
- Exports `WAITING_STATUSES: ReadonlySet<string>` from `process/lib/vocab.ts`, re-exported by `process/constants.ts`. Tasks 2 and 3 use it.
- `HELD_STATUSES`, `CLOSED` and `SPENT` keep their members, so `ingest age`, the retro held list and the question list leave `account` out.

- [ ] **Step 1: Add the status and the set.** In `process/lib/vocab.ts`, add `'account'` to `STATUSES` and add the set under `HELD_STATUSES`.

```ts
export const STATUSES: ReadonlySet<string> = new Set([
  'new', 'extracted', 'ready', 'scored', 'queued', 'applied', 'skipped', 'wrong_job',
  'held', 'blocked_info', 'account', 'dropped',
])
// `blocked_info` is the older name for `held`. One row may still carry it; nothing new writes it.
export const HELD_STATUSES: ReadonlySet<string> = new Set(['held', 'blocked_info'])
// Rows that wait on the candidate. `account` waits for an account only he can make, so it stays out of
// HELD_STATUSES: the retro question list and `ingest age` never see it. stated 2026-11-26
export const WAITING_STATUSES: ReadonlySet<string> = new Set([...HELD_STATUSES, 'account'])
```

- [ ] **Step 2: Re-export it and give it a board lane.** In `process/constants.ts`, add `WAITING_STATUSES` to the import and the `export { ... }` line. Add one comment line after the `blocked_info` comment above `SPENT`: `// \`account\` is a row stopped at an account wall. It is open and waits for the candidate to make the account.` In `LANE_FOR_STATUS`, add `account: 'held'`, so a session board puts the row in its held lane.

```ts
  applied: 'sent', held: 'held', blocked_info: 'held', account: 'held',
```

- [ ] **Step 3: Require a reason on the row.** In `process/tools/validate.ts`, the notes check becomes:

```ts
    if (['dropped', 'skipped', 'wrong_job', 'held', 'blocked_info', 'account'].includes(st) && !notes) {
```

- [ ] **Step 4: Treat it like held in outreach and in reclaim.** In `process/tools/outreach.ts` `dueRoles`, replace `C.HELD_STATUSES.has(status)` with `C.WAITING_STATUSES.has(status)`. In `process/tools/session.ts` `syncStatus`, replace `C.HELD_STATUSES.has(st) || C.CLOSED.has(st)` with `C.WAITING_STATUSES.has(st) || C.CLOSED.has(st)`.

- [ ] **Step 5: Document it.** In the vocabulary table of `process/contracts.md`, add `account` to the Statuses row after `blocked_info`, and add a row under Held statuses:

```markdown
| Waiting statuses | `WAITING_STATUSES` | `held`, `blocked_info` and `account`. `account` is a row stopped at an account wall. It is open, `ingest release` and `ingest skip` take it, and it never ages out. `/retro` lists it under Accounts to create, never as a question. `stated` 2026-11-26 |
```

- [ ] **Step 6: Check.** Run `npm run typecheck` and expect no errors. Run `node process/engine.ts --ledger "$S/ledger" validate 2>&1 | tail -3` and expect the same result as before the change.

- [ ] **Step 7: Commit only when the candidate asks; stage only this plan's hunks.**

---

### Task 2: Ingest sets, releases and migrates `account` rows

**Files:**
- Modify: `process/tools/ingest.ts:88-112` (`ledgerMigrate`), `:518-520` (`applyApply`), `:747` (`OPEN_STATUSES`), `:788-799` (`release`), `:967-969` (help text)
- Modify: `process/contracts.md:76-77` (notes fragments)

**Interfaces:**
- An apply file with outcome `held` and an `ACCOUNT:` reason sets the row to `account` with the notes `account: <reasons>` and `held_on <date>`. If the notes already hold `released <date>, account created`, it sets `held` instead, with `held: <reasons>, again after the account was created on <date>`.
- `release(ids, retailor, session, out)` keeps its signature. It accepts `WAITING_STATUSES` and writes `released <date>, account created` for an `account` row. The `released <date>` start keeps `server/history.ts` reading it as an unblock.
- `engine.ts ledger migrate` also moves each skipped account-wall row to `account` and prints `migrated <id>: skipped -> account` for each one.

- [ ] **Step 1: Set `account`, or `held` on a second wall.** Add the regex beside the other module constants near `applyApply`, then replace the account branch.

```ts
// The note `release` writes for an account row. A second wall after it is a question, so the row never loops.
const ACCOUNT_MADE = /released (\d{4}-\d{2}-\d{2}), account created/gu
```

```ts
    } else if (C.HELD_OUTCOMES.has(out) && /(^|;\s*)ACCOUNT:/u.test(session_.heldReasons(d))) {
      const why = session_.heldReasons(d)
      const made = [...(r['notes'] || '').matchAll(ACCOUNT_MADE)].pop()?.[1]
      if (made) {                                           // the candidate made the account and the wall came back: ask him
        r['status'] = 'held'
        note(r, `held: ${why}, again after the account was created on ${made}`)
      } else {                                              // account wall: the candidate makes the account (R6, stated 2026-11-26)
        r['status'] = 'account'
        note(r, `account: ${why}`)
      }
      note(r, `held_on ${today()}`)
```

Orchestrator's ruling, 26 Nov: a `ACCOUNT: Naukri session lapsed` or `ACCOUNT: Hirist session lapsed` reason keeps today's `skipped` path. Those scripts drive their own Playwright profiles, so a sign-in in the candidate's Chrome would not fix them; their fix is `naukri.ts login` or `hirist.ts login`. Test that case first, before the account branch:

```ts
const SITE_LAPSED = /ACCOUNT: (Naukri|Hirist) session lapsed/u   // own Playwright profile: the login command fixes it, not an account
```

and keep the old `skipped` branch for `SITE_LAPSED.test(why)`. The migration in Step 4 skips such rows too.

- [ ] **Step 2: Let Drop take it.** `OPEN_STATUSES` becomes:

```ts
const OPEN_STATUSES: ReadonlySet<string> = new Set(['new', 'extracted', 'ready', 'scored', 'queued', ...C.WAITING_STATUSES])
```

- [ ] **Step 3: Let release take it and mark the account.**

```ts
// Set each named held or account row to ready, or to scored with PENDING_TAILOR so a tailor picks its resume variant again.
export function release(ids: string[], retailor = false, session: string | null = null, out?: Out): number {
  return setStatus('release', ids, C.WAITING_STATUSES, (r, day) => {
    const tag = r['status'] === 'account' ? `released ${day}, account created` : `released ${day}`   // applyApply reads ACCOUNT_MADE
    if (retailor) {
      r['status'] = 'scored'
      r['resume_variant'] = 'PENDING_TAILOR'
      note(r, `${tag}, retailor`)
    } else {
      r['status'] = 'ready'
      note(r, tag)
    }
  }, session, out)
}
```

- [ ] **Step 4: Move the old rows in `ledger migrate`.** Add this function above `ledgerMigrate`. Only `reopen` and an override re-entry take a row out of `skipped`, so a row whose last account skip has no `reopened`, `extract:` or `triage` fragment after it is still skipped by that wall.

```ts
// `ledger migrate`: each row the account wall skipped before 26 Nov 2026 moves to `account`, with its reason copied
// into an `account:` note and no `held_on`, so its held-on date is its date_found. Caller holds the lock. Returns the ids.
function accountMigrate(): string[] {
  if (!existsSync(C.PROSPECTS)) return []
  const [fields, rows] = loadLocked('ledger migrate')
  const moved: string[] = []
  for (const r of rows) {
    if (r['status'] !== 'skipped') continue
    const frags = (r['notes'] || '').split(' | ').map((f) => f.trim())
    const i = frags.findLastIndex((f) => f.startsWith('skipped: ') && /(^|;\s*)ACCOUNT:/u.test(f.slice('skipped: '.length)))
    if (i < 0 || frags.slice(i + 1).some((f) => /^(?:reopened |extract: |triage)/u.test(f))) continue
    r['status'] = 'account'
    note(r, `account: ${frags[i].slice('skipped: '.length)}`)
    moved.push(r['id'] as string)
  }
  if (moved.length) rewriteLocked(fields, rows, 'ledger migrate', false)
  return moved
}
```

In `ledgerMigrate`, after the loop that writes the column plans and before `if (!changed)`, add:

```ts
    let moved: string[]
    try { moved = accountMigrate() } catch (exc) {
      if (!(exc instanceof IngestError)) throw exc
      problems(exc)
      return 1
    }
    for (const id of moved) { out(`migrated ${id}: skipped -> account\n`); changed = true }
```

The column step runs first, so `loadLocked` sees the current header.

- [ ] **Step 5: Update the help text.** In `INGEST_HELP`, the `release` sentence becomes: "`release` sets each named `held`, `blocked_info` or `account` row to `ready`, or with --retailor to `scored` with the variant PENDING_TAILOR so a tailor picks the fixed resume variant again. On an `account` row the note reads `released <date>, account created`." The `skip` sentence's "open row" already covers `account`. In `LEDGER_HELP`, after "It refuses a file holding a column the engine does not know." add "It also moves each row the account wall skipped to `account`."

- [ ] **Step 6: Document the notes.** In `process/contracts.md`, replace the stale `unblocked <YYYY-MM-DD>` line, because the code writes `released`, and add the account note.

```markdown
- `account: <reasons>` when an apply file stops a row at an account wall, or `ledger migrate` moves an older skipped one. `stated` 2026-11-26
- `released <YYYY-MM-DD>` when `ingest release` moves a held row back to `ready`, and `released <YYYY-MM-DD>, account created` for an `account` row. A row with that note that meets a wall again is held, never set back to `account`. `stated` 2026-11-26
```

- [ ] **Step 7: Check the migration on the throwaway ledger.**

```bash
npm run typecheck
node process/engine.ts --ledger "$S/ledger" ledger migrate
node process/engine.ts --ledger "$S/ledger" ledger migrate
node process/engine.ts --ledger "$S/ledger" validate 2>&1 | tail -3
```

The first run prints exactly these 10 ids: 2026-11-22-CP-005, 2026-11-09-LI-013, 2026-11-09-LI-007, 2026-11-07-LI-043, 2026-11-07-LI-020, 2026-11-07-LI-017, 2026-11-03-LI-023, 2026-11-03-LI-022, 2026-11-03-LI-012 and 2026-10-16-LI-029. A different list means the selection rule is wrong, so stop and report it. The second run prints `ledger already up to date, nothing changed`. Validate shows no new error.

- [ ] **Step 8: Check release and both apply branches.** Pick any `held` row id from `node process/engine.ts --ledger "$S/ledger" retro` as `$H`, and use `A=2026-11-07-LI-043`.

```bash
node process/engine.ts --ledger "$S/ledger" ingest release "$A" "$H"
grep -E "^($A|$H)," "$S/ledger/prospects.csv" | grep -o 'released [^|]*'
node process/engine.ts --ledger "$S/ledger" session new --no-seed --go-ahead "plan check"
D=$(ls -d "$S"/*-hunt | tail -1); mkdir -p "$D/.stage/apply"
for id in "$A" "$H"; do printf '{"id":"%s","outcome":"held","reasons":["ACCOUNT: Workday at example.myworkdayjobs.com, sign up at https://example.myworkdayjobs.com/en-US/jobs/job/1/apply"]}\n' "$id" > "$D/.stage/apply/$id.json"; done
node process/engine.ts --ledger "$S/ledger" ingest apply --session "$D"
grep -E "^($A|$H)," "$S/ledger/prospects.csv" | cut -c1-40
```

`$A` shows `released <today>, account created` and `$H` shows `released <today>`. After the apply ingest, `$A` is `held` with a reason ending `again after the account was created on <today>`, and `$H` is `account` with an `account: ACCOUNT: Workday ...` note. The scratch sessions root holds no open sitting, so `session new` is allowed there. Then run `node process/engine.ts --ledger "$S/ledger" ingest skip "$H" --reason "plan check"` and expect it to pass, which proves Drop takes an `account` row.

- [ ] **Step 9: Commit only when the candidate asks; stage only this plan's hunks.**

---

### Task 3: `engine.ts retro` prints Accounts to create

**Files:**
- Modify: `process/tools/findings.ts:674-690` (beside `heldRows`), `:870-875` (the `pending` output)

**Interfaces:**
- Exports `accountRows(): Dict[]`, each with `id`, `link` and `on`, oldest first. `link` is the `sign up at` URL from the last `account:` note, else the row's `link`. `on` is the `held_on` date after that note, else `date_found`.
- Output lines look like `account   1  2026-11-03  2026-11-03-LI-012       https://...`, under a heading line `Accounts to create`. The id is there so the sitting can map a number back to a row. Task 4 names this format.

- [ ] **Step 1: Read the rows.** Add under `heldRows`:

```ts
// prospects.csv rows at `account`, oldest first: the apply page the applier saved, else the listing, and the day of the wall.
export function accountRows(): Dict[] {
  let buf: Buffer
  try { buf = readFileSync(C.PROSPECTS) } catch { return [] }
  const out: Dict[] = []
  for (const r of readDicts(decodeStrict(buf)).rows) {
    if (pyStrip(pyStr(orEmpty(rget(r, 'status')))) !== 'account') continue
    const frags = pyStr(orEmpty(rget(r, 'notes'))).split(' | ').map((f) => f.trim())
    const i = frags.findLastIndex((f) => f.startsWith('account:'))
    const url = i < 0 ? undefined : /sign up at (https?:\/\/\S+)/u.exec(frags[i])?.[1].replace(/[.,;)]+$/u, '')
    const on = frags.slice(i + 1).map((f) => /^held_on (\d{4}-\d{2}-\d{2})$/u.exec(f)?.[1]).find(Boolean)
    out.push({ id: rget(r, 'id', ''), link: url ?? rget(r, 'link', ''), on: on ?? pyStr(orEmpty(rget(r, 'date_found'))).slice(0, 10) })
  }
  return out.sort((a, b) => (a['on'] < b['on'] ? -1 : a['on'] > b['on'] ? 1 : 0))
}
```

- [ ] **Step 2: Print the table after the held rows.** In the `pending` branch of `main`, after the `held row(s)` line and before the `stuck` lines:

```ts
  const accounts = accountRows()
  if (accounts.length) out('Accounts to create\n')
  accounts.forEach((a, n) => out(`account  ${rjust(String(n + 1), 2)}  ${a['on']}  ${ljust(pyStr(a['id']), 22)} ${a['link']}\n`))
  out(`${accounts.length} account row(s): once the candidate makes the account, release and send by the submit path; drop with \`ingest skip\`\n`)
```

Add one line to `PENDING_HELP` after its first sentence: "Rows at `account` follow as Accounts to create."

- [ ] **Step 3: Check.** Run `npm run typecheck`. On a fresh throwaway copy, run `ledger migrate`, then `node process/engine.ts --ledger "$S/ledger" retro`. Expect the `Accounts to create` heading, 10 numbered lines dated by `date_found`, oldest first, each with the row's listing link, and `10 account row(s)`. The held rows above it must not include any of the 10.

- [ ] **Step 4: Commit only when the candidate asks; stage only this plan's hunks.**

---

### Task 4: The applier saves the apply URL, and R6, R8 and R10 follow the new status

**Files:**
- Modify: `.claude/agents/applier.md:59` (step 6)
- Modify: `process/runners/external-ats.md:88-92`
- Modify: `process/contracts.md:771-772` (the apply section)
- Modify: `process/instructions.md:398-400`, `:857-859`, `:914-921`, `:937-938`, `:949-951`, `:1170-1171`, and a new block after the held-row answers in R10 Phase 1

**Interfaces:**
- The reason shape becomes `ACCOUNT: <vendor or site> at <host>, sign up at <full apply page URL>`. This is the smallest change, because `src/data/holds.ts` `urlFor` and `plainLines` already read and hide `sign up at <url>`, and Task 3 reads the same words. `naukri.ts` and `hirist.ts` keep `ACCOUNT: <site> session lapsed` with no URL, and the table falls back to the listing link for them.

- [ ] **Step 1: Applier.** In step 6 of `.claude/agents/applier.md`, the account sentence becomes: "An account wall is still written as outcome `held` with the reason `ACCOUNT: <vendor or site> at <host>, sign up at <url>`, where `<url>` is the full address in the address bar when the wall showed. Ingest then sets the row to `account`, as the account wall rule in R6 of `process/instructions.md` says."

- [ ] **Step 2: External ATS runner.** In the `account_required` table, add `, sign up at <url>` to each of the three `ACCOUNT:` reasons. Under the table, replace the last sentence with: "An account wall is written and settled as the account wall rule in R6 of `process/instructions.md` says. `<url>` is the full address of the apply page when the wall showed, so the candidate can open the same page. `stated` 2026-11-26"

- [ ] **Step 3: Contracts.** In the apply section, the account sentences become: "A reason for an account wall has the shape `ACCOUNT: <vendor or site> at <host>, sign up at <full apply page URL>`. It is written with outcome `held`. Ingest sets the row to `account`, or to `held` when its notes already hold `released <date>, account created`, because `OUTCOMES` has no account outcome. `stated` 2026-11-26"

- [ ] **Step 4: R6, the account wall rule.** Replace the whole paragraph that starts "The account wall rule." with:

```markdown
The account wall rule. A form that cannot be reached without creating an account or signing in is not
a question for `/retro`. Ingest sets the row to `account`, and the reason `ACCOUNT: <ATS or site> at
<host>, sign up at <apply page URL>` stays in its notes. A session that lapsed on a site where the
candidate already has an account is the same case. An `account` row is open and never ages out.
`engine.ts retro` lists it under Accounts to create, and R10 Phase 1 says how the sitting settles it.
Its release writes `released <date>, account created`. If the row meets a wall again after that, ingest
holds it as `held`, with the reason ending `again after the account was created on <date>`, so it never
goes back to `account`. Nothing else about holds changes: `DOMAIN:`, `ANSWER GAP:`, `STOPPED:` and
the rest still hold. The apply JSON has no account outcome. The applier writes outcome `held` with
the `ACCOUNT:` reason, and ingest does the rest. `stated` 2026-11-26
```

- [ ] **Step 5: The other R6 and R8 lines.**
  1. Hunt summary item 3 ends: "A row with an `ACCOUNT:` reason is set to `account`, as the account wall rule in R6 says, and is only counted."
  2. Clean-form item 3 ends: "An account wall is not held. It sets the row to `account`, as the account wall rule in R6 says."
  3. R8's opening becomes: "A held row has status `held` and waits for `/retro`. Its notes name every reason. An `ACCOUNT:` reason is the exception: R6's account wall rule sets that row to `account`, which `/retro` lists apart, under Accounts to create."
  4. R8's `release` sentence becomes: "`release` sets a held or `account` row to `ready`, or with `--retailor` to `scored` with `PENDING_TAILOR`, so a tailor picks the resume variant again by the R4 rule."

- [ ] **Step 6: R10 Phase 1.** Replace the paragraph that starts "Agents never create accounts or sign in." with:

```markdown
Agents never create accounts or sign in. A row at `account` is not a question, and it goes in the
Accounts to create block below. A held row whose `ACCOUNT:` reason ends `again after the account was
created on <date>` is a normal held row, and the sitting asks about it like any other. A `DOMAIN:` hold
is grouped by domain and answered "granted" or "drop", after the candidate grants the domain in
Chrome's site permissions. On "granted" each row goes by the submit path. `ours` 2026-10-16,
account rows `stated` 2026-11-26
```

Then add this block straight after it, before `#### Before a row is sent again`:

```markdown
#### Accounts to create

The `Accounts to create` lines of `retro` go into the one question message as their own block, after
the numbered questions and apart from them. They don't count toward the <n> things held. Show each
line's number, full link and held-on date, under one sentence that asks the candidate to make each
account in the pinned Chrome profile, so the applier finds the site signed in. Keep the row ids out of
the message, and map numbers back to ids from the same `retro` output. `stated` 2026-11-26

The candidate answers in a few words, such as "1 to 5 created, drop 3". A row named as dropped goes by
`ingest skip <id> --reason "<their words>"`, even when a range also names it as created. Every other
row named as created goes by the submit path, in one background run, the same as an unblocked hold. Its
`ingest release` writes the `account created` note. A row the answer doesn't name stays `account` for
the next sitting. `stated` 2026-11-26
```

- [ ] **Step 7: Check.** Run `grep -n "ends as \`skipped\`\|never asked about\|row ends skipped\|then skipped" process/instructions.md process/contracts.md .claude/agents/applier.md process/runners/*.md` and expect no hits. Run `npm run typecheck`, which these files don't affect, to confirm nothing else moved.

- [ ] **Step 8: Commit only when the candidate asks; stage only this plan's hunks.**

---

### Task 5: The dashboard's Needs an account column and drawer

**Files:**
- Modify: `src/data/holds.ts:36-48`, `:68-72` (`holdReasons`)
- Modify: `src/data/board.ts:8`, `:16-24`, `:144`
- Modify: `src/components/format.ts:9-20`, `:33`
- Modify: `src/components/Chip.tsx:2`, `:39`
- Modify: `src/components/rows.ts:56-60` (`reasonOf`)
- Modify: `src/components/HeldActions.tsx:57-60`, `:89`
- Modify: `src/components/Drawer.tsx:118-128`
- Modify: `src/components/Retro.tsx:316-320` (`ended`)
- Modify: `server/held.ts:16`, `:121-122` (`holdsOf`), `:313` (`setup`), `:510` (`openFix`), `:603` (the `rerun` route)

**Interfaces:**
- `src/data/holds.ts` exports `WAITING: ReadonlySet<string>`, the dashboard's copy of `WAITING_STATUSES`. It stays import-free, as its header says.
- No new server route. Open link is the existing `POST /api/held/:id/open`, which opens a new tab in the pinned Chrome profile. Account created is the existing `POST /api/held/:id/rerun`. Its `setup` already runs `ingest release` before the run, and for an `account` row it now passes the settled kinds `account` and `signin`, so the go-ahead says "I created the account it needs." Drop is unchanged, because `OPEN` is built from `RERUNNABLE`.

- [ ] **Step 1: Holds.** In `src/data/holds.ts`:

```ts
export const RERUNNABLE: ReadonlySet<string> = new Set(['new', 'extracted', 'held', 'blocked_info', 'account', 'ready', 'scored'])
```

```ts
export const HELD: ReadonlySet<string> = new Set(['held', 'blocked_info'])
// Rows whose notes carry hold reasons: held ones, and `account` rows that wait for the candidate to make an account.
export const WAITING: ReadonlySet<string> = new Set([...HELD, 'account'])
```

In `holdReasons`, read an `account:` fragment the same way as a `held:` one:

```ts
const HOLD_NOTE = /^(?:held|account):/u
```

```ts
  // The last `held:` or `account:` fragment is the current hold: an earlier one was released and held again.
  const held = [ledgerNotes, boardNote].map((n) => fragments(n).filter((f) => HOLD_NOTE.test(f)).pop()).find(Boolean)
  // An older held row has no `held:` fragment, so its reasons are the fragments after its last `resume:` one.
  const parts = held ? held.replace(HOLD_NOTE, '').split(SPLIT).map((r) => r.trim()).filter(Boolean) : ledgerHeld ? untagged(fragments(ledgerNotes)) : []
```

- [ ] **Step 2: Board.** In `src/data/board.ts`, import `WAITING` in place of `HELD`, and update the column comment to say six columns.

```ts
const COLUMNS: readonly string[] = ['new', 'processing', 'held', 'account', 'applied', 'dropped']
```

Add `account: 'account',` to `COLUMN_OF` after the `held` line. The `holdReasons` line in `buildCard` becomes:

```ts
    holdReasons: holdReasons(WAITING.has(led?.status ?? '') && !HOLD_LANES.has(key) ? 'held' : key, led?.notes ?? '', board?.note ?? '', WAITING.has(led?.status ?? '')),
```

- [ ] **Step 3: Label, tone and icon.** In `src/components/format.ts`, add `account: 'amber',` to `TONES` (amber is the wait tone in `docs/dashboard-design.md` rule 10), and add `account: 'Needs an account',` to `LABELS` after `held`. In `src/components/Chip.tsx`, import `UserPlus` from `lucide-react`, which `Retro.tsx` already uses for an account hold, and add `account: UserPlus` to `STATE_ICON`.

- [ ] **Step 4: Don't repeat the column on the card.** Design rule 5 says no row repeats its group heading. `reasonOf` becomes:

```ts
export function reasonOf(c: Card): string | null {
  const first = c.holdReasons?.[0]
  if (!first) return null
  const kind = classify(first, false).kind
  return c.column === 'account' && kind === 'account' ? null : INFO[kind].label   // the column already says it
}
```

- [ ] **Step 5: Drawer buttons.** In `src/components/HeldActions.tsx`, after `const status = ...`, add `const account = status === 'account'`. The run label becomes:

```ts
  const runLabel = account ? 'Account created' : status === 'new' ? 'Start now' : status === 'extracted' || (!c.holdReasons && RESUME.has(status)) ? 'Resume' : st?.opened.length ? 'Done, rerun' : 'Rerun'
```

The fix button's text becomes:

```tsx
{working === `${kind}-${fix.label}` ? 'Opening…' : account && fix.action === 'open' ? 'Open link' : fix.label}
```

- [ ] **Step 6: Drawer overview.** In `Overview` in `src/components/Drawer.tsx`:

```tsx
  const account = c.ledgerStatus === 'account'
  // One step for each kind, however many reasons share it. A row with no recorded reason gets the free-text step.
  const steps = account ? ['Click Open link and make the account yourself. Then click Account created, and Claude sends the form.'] : [...new Set(holds.map((h) => INFO[h.kind].step))]
```

The heading becomes `<h3>{account ? 'Why it needs an account' : 'Why it was held'}</h3>`. The existing line about buttons opening the site in the pinned Chrome profile stays, because Open link does exactly that.

- [ ] **Step 7: Retro's ended line.** In `ended` in `src/components/Retro.tsx`, add before the last return:

```ts
  if (c.column === 'account') return 'Needs an account'
```

- [ ] **Step 8: Server guards.** In `server/held.ts`, import `WAITING` from `../src/data/holds.ts`.
  1. `holdsOf` becomes `WAITING.has(row['status']) ? (holdReasons('held', row['notes'] ?? '', '', true) ?? []).map((r) => classify(r, false)) : []`.
  2. In `setup`, the release step becomes `...(WAITING.has(row['status']) ? [['--ledger', 'my-sessions/ledger', 'ingest', 'release', job.id]] : []),`.
  3. In `openFix`, the guard becomes `if (!row || !WAITING.has(row['status'])) throw new HttpError(409, 'not_held', ...)` with its message unchanged.
  4. The `rerun` case becomes:

```ts
    case 'rerun': {
      // Account created is a rerun of an `account` row, and the click says the candidate made the account or signed in.
      const settled: HoldKind[] = ledgerRow(id)?.['status'] === 'account' ? ['account', 'signin'] : []
      return sendJson(res, 200, { job: await enqueue(id, settled) })
    }
```

  Leave `HELD` on the answer routes and in `settle`. A run on an `account` row ends `applied` or `held`, never `account`, because the release wrote the `account created` note.

- [ ] **Step 9: Check.** Run `npm run typecheck` and expect no errors. Restart `npm run dev` so the server loads the change. Then ask the candidate to check the board once: the Needs an account column sits between Held and Applied, and an account row's drawer shows Open link, Account created and Drop. Don't click Account created against the real ledger while the sitting is open, because the server refuses it then anyway.

- [ ] **Step 10: Commit only when the candidate asks; stage only this plan's hunks.**

---

### Task 6: Record the exception to one status per outcome

**Files:**
- Modify: `CLAUDE.md:83-88`
- Modify: the project memory file `one-status-many-reasons.md` (outside the repo, never committed)

- [ ] **Step 1: CLAUDE.md.** In the paragraph that starts "Two rules shape anything added to the dashboard.", after "The engine may keep finer statuses underneath.", add: "The one exception is Needs an account, a column of its own between Held and Applied for rows at `account`. Most holds are account walls, and they need the candidate rather than Claude, so he keeps them apart from the questions. `stated` 2026-11-26"

- [ ] **Step 2: The memory file.** Append this paragraph:

```markdown
**The one exception (26 November 2026):** `account` rows get their own board column, Needs an account, between Held and Applied. The candidate's reason is that most holds are account walls, and those need him, not Claude, so he wants them apart from the questions. Don't use this as a precedent for any other status.
```

- [ ] **Step 3: Check.** Read both edits back once. No typecheck is needed.

- [ ] **Step 4: Commit only when the candidate asks; stage only this plan's hunks.** The memory file is never staged.

---

### Task 7: Migrate the real ledger

Run this only in the `/retro` session, or after the open sitting closes, and only after Tasks 1 to 3 are merged to master. It is the one step in this plan that writes `my-sessions/ledger`.

**Files:**
- Writes: `<repo>/my-sessions/ledger/prospects.csv`, through the engine only

- [ ] **Step 1: Migrate.** From the repo root, run `node process/engine.ts profile` and stop if it exits 2. Then run `node process/engine.ts --ledger my-sessions/ledger ledger migrate`. Expect `migrated <id>: skipped -> account` for the same 10 ids as Task 2 Step 7, and for no other id. A row that went to an account wall after the throwaway copy was taken would already be written as `account` by the new ingest, so it won't appear here.

- [ ] **Step 2: Check.** Run `node process/engine.ts --ledger my-sessions/ledger validate 2>&1 | tail -3` and `node process/engine.ts --ledger my-sessions/ledger retro`. Expect no new validate error and an Accounts to create table of 10 rows.

- [ ] **Step 3: Clean up the worktree links.** In the worktree, run `rm my-profile node_modules` only if both are symlinks (`[ -L my-profile ] && [ -L node_modules ]`). Delete the scratch folder.

- [ ] **Step 4: Commit only when the candidate asks; stage only this plan's hunks.** The ledger is gitignored, so this task commits nothing.
