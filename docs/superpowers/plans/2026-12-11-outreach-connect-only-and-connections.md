# Outreach connect-only, acceptance check and connections lane: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/outreach --connect-only` sends bare connection requests in location order, every run records acceptances, and `/outreach --connections` drafts messages to existing connections that the candidate sends in `/retro`.

**Architecture:** The engine (`process/tools/outreach.ts`) gains a `lane` column, a bare-item draft shape, location ordering in `approve`, and four subcommands (`connections`, `pickup`, `limit`, `pending-connects`). Selection over LinkedIn's export lives in a new focused module, `process/tools/connections.ts`. The Playwright sender `process/tools/li-msg.ts` gains the name fix, the no-note click, a `limit` result, an `accepted` scan and a first-message branch. Prose in R14/R15/R10, the agents and the skill tells the runs how to use them. The dashboard counts runs by the new column.

**Tech Stack:** Node 25 TypeScript run directly (`node file.ts`), Playwright for `li-msg.ts`, React/Vite dashboard.

**Spec:** `docs/superpowers/specs/2026-12-11-outreach-connect-only-and-connections-design.md`

## Global Constraints

- **No tests.** `CLAUDE.md` forbids unit, integration, golden-file and browser tests and any test framework. Every "verify" step below is `npm run typecheck` or an engine command run by hand against a scratch ledger. Never create a test file.
- The engine names nobody. No person, employer, city list or account goes into `process/`, `.claude/`, `CLAUDE.md` or `docs/`. Candidate values go only into `my-profile/inputs.toml` (gitignored).
- Keep authority tags (`stated`, `artefact`, `ours`) on every rule line you add to `CLAUDE.md`, `process/*.md` and `inputs.toml`, dated 2026-12-11 unless the spec gives a date.
- Exit codes in `li-msg.ts`: 0 result line, 2 usage, 3 timeout, 4 security or cooldown, 5 signed out, **6 limit** (new).
- A security notice still runs `outreach stop` and starts the cooldown. A limit notice never does.
- Bare items count against `invites_per_day`, `invites_per_week` and `max_pending_invites` (one shared pool), and against `connect_only_per_run`, never against `max_sends_per_run`.
- Connection-lane messages are sent only in a retro run, after the candidate's logged "send". `/outreach` never sends or clears a `lane connections` row.
- Work on branch `fix/naukri-inbox-and-setup`. Do not merge `field-neutral-engine`. Commit at the end of each task with the attribution line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never stage `package-lock.json` or anything under `my-*`.
- Live LinkedIn probes run only in `.playwright/linkedin` through `li-msg.ts`, only read, and only when `node process/engine.ts --ledger my-sessions/ledger outreach cooldown` prints `clear` and no hunt, outreach or retro run is open. Never use the built-in browser.

### Scratch check setup (used by the verify steps)

```bash
D=my-sessions/dry-plancheck; rm -rf $D; mkdir -p $D && cp -R my-sessions/ledger $D/ledger
R=$(node process/engine.ts --ledger $D/ledger outreach open | tail -1)   # prints D/<stamp>-outreach
```

Every engine call in a check uses `--ledger $D/ledger` or `--session $R`, and every `node process/tools/*.ts` call is prefixed `JOBHUNT_SESSIONS_ROOT=$D`. Delete `$D` when the task is done. Never copy anything back.

## Review Focus

1. **An old `contacted.csv` with no `lane` column.** Every command must read it, infer the lane from `role_id`/`post_url`, and write the new header on the next save. Check in Task 1.
2. **A real LinkedIn export.** It has `Notes:` lines before the header, a BOM, quoted commas in Company (`"Acme, Inc."`), and rows with an empty URL or Company. They must parse without a crash, and rows with no `/in/` URL are skipped. Check in Task 5.
3. **A person the reader thought was 2nd-degree is already a connection.** The profile shows Message and no Connect. `li-msg` must return `fallback already a connection` and the parent must queue them for the connections lane instead of recording a plain skip. Check in Task 4.
4. **LinkedIn sends a bare invite with no dialog at all.** The Pending state counts as sent, and a missing "Send without a note" button with no Pending is a `fallback`. Check in Task 4.
5. **The week caps are already used up.** `outreach connections` prints `0 listed` with the reason and exits 0, and `approve` holds every bare item `over budget` instead of erroring. Check in Tasks 2 and 5.

---

### Task 0: Commit the design

**Files:** `docs/superpowers/specs/2026-12-11-outreach-connect-only-and-connections-design.md`, this plan.

- [ ] **Step 1: Commit**

```bash
git add docs/superpowers/specs/2026-12-11-outreach-connect-only-and-connections-design.md docs/superpowers/plans/2026-12-11-outreach-connect-only-and-connections.md
git commit -m "Design and plan: outreach connect-only and connections lane"
```

### Task 1: The `lane` column and the new `[prospect]` keys

**Files:**
- Create: `process/lib/lane.ts`
- Modify: `process/constants.ts:86` (`OUTREACH_LANES`), `process/constants.ts:557` (`CONTACTED_COLS`)
- Modify: `process/tools/outreach.ts` (`record` at 160, new-row literal 209-212, `ProspectInputs` 269, `PROSPECT_COUNTS` 278, `prospectInputs` 284, `SUBS` `record` and `drafted` entries, CLI `record` 1136 and `drafted` 1163)
- Modify: `my-profile.example/inputs.toml` `[prospect]`, `process/contracts.md` `### contacted.csv` (193) and the `[prospect]` key block (293-296)

**Interfaces:**
- Produces: `OUTREACH_LANES = ['roles', 'posts', 'connections'] as const`; `type OutreachLane = typeof OUTREACH_LANES[number]` in `constants.ts`.
- Produces: `laneOf(r: CsvRow): OutreachLane | ''` in `process/lib/lane.ts`. Returns `r.lane` when set, else `'roles'` when `role_id` is set, else `'posts'` when `post_url` is set, else `''`.
- Produces: `record(who: Who, status: string, date: string, notes: string, channel = '', lane = ''): Recorded`. A non-empty `lane` is written on a new row and on every update of an existing row. An empty `lane` leaves the cell as it is.
- Produces: `ProspectInputs` gains `location_order: string[]`, `recruiter_terms: string[]`, `connect_only_per_run: number`, `connections_per_run: number`, `connections_per_week: number`, `connections_per_retro: number`. The four counts join `PROSPECT_COUNTS` and must be integers ≥ 1. The two lists must be arrays of non-empty strings. A `location_order` entry may hold alternatives split by `|`, which share one rank.

- [ ] **Step 1: Add the lane to constants, `lane.ts`, and `lane` to `CONTACTED_COLS` as the last column.**
- [ ] **Step 2: Thread `lane` through `record`.** Add `--lane` to the `record` `SUBS` opts and usage (`[--lane {roles,posts,connections}]`), validate it against `OUTREACH_LANES` with `fail()`, and pass it as the sixth argument.
- [ ] **Step 3: `drafted` prints the lane and filters.** Each line gains `  lane <laneOf(r) || ->`. A new opt `--lane L` prints only rows whose `laneOf` is L.
- [ ] **Step 4: Add the six keys to `prospectInputs`** and to `my-profile.example/inputs.toml` with a comment line above each:

```toml
location_order = ["remote"]
recruiter_terms = ["recruiter", "talent", "acquisition", "hiring", "hr"]
connect_only_per_run = 10
connections_per_run = 10
connections_per_week = 50
connections_per_retro = 10
```

  Leave `live_lanes = ["roles", "posts"]` in the example: the connections lane needs an export, so it is off by default.
- [ ] **Step 5: Add the same keys to `my-profile/inputs.toml`** with the candidate's values, each tagged: `location_order` from `profile.md` Location (remote, then the first-named city with its alias, then the rest of that metro area as one entry, then the other cities in order), `connect_only_per_run = 20`, `invites_per_day = 20`, `invites_per_week = 100`, `max_pending_invites = 150`. Do not add `connections` to `live_lanes` yet.
- [ ] **Step 6: Document** the `lane` column (values, inference for old rows, "the lane that last wrote the row") in `contracts.md` `### contacted.csv`, and the six keys in the `[prospect]` block.
- [ ] **Step 7: Verify.** Run `npm run typecheck` → no errors. Then, with the scratch setup:

```bash
node process/engine.ts --ledger $D/ledger outreach prospect-inputs      # prints the six new keys
node process/engine.ts --ledger $D/ledger outreach drafted --lane posts # old rows show "lane posts", no crash
node process/engine.ts --session $R outreach record --vanity plancheck-x --name "Plan Check" --company Example --channel connect --status drafted --lane posts
head -1 $D/ledger/contacted.csv                                         # header ends with ",lane"
node process/engine.ts --ledger $D/ledger ledger migrate                # exits 0
```

  Review Focus 1: the old file had no `lane`; the drafted listing must already work before the record call rewrote the header.
- [ ] **Step 8: Commit** (`process/constants.ts process/lib/lane.ts process/tools/outreach.ts process/contracts.md my-profile.example/inputs.toml`): "Outreach: lane column and connect/connections keys".

### Task 2: Bare connect items, location order and the connections-draft class in the engine

**Files:**
- Modify: `process/tools/outreach.ts`: `readDraft` 577-614, `lintDraft` 561, `Item` 644, `itemText` 649, `listRun` 682, `Sent` 803, `approveRun` 817-918, `finalText` 783, `budget` CLI 1210, `SUBS`
- Modify: `process/contracts.md` `#### Prospect drafts` (874) and the approved.json lines (561, 855)

**Interfaces:**
- Consumes: `ProspectInputs.location_order`, `connect_only_per_run`, `connections_per_retro` (Task 1).
- Produces: draft front-matter keys `note` (`none` or absent), `location`, `work_mode`, `lane`, `vanity`, `group`, `about_role`, `about_post`.
- Produces: `Item` and `Sent` gain `note: string`, `lane: string`, `rank: number`.
- Produces: `isBare(x: {channel: string; note: string}): boolean` = `channel === 'connect' && note === 'none'`; `isConnection(x: {lane: string}): boolean` = `lane === 'connections'`.
- Produces: `locationRank(location: string, workMode: string, order: string[]): number`, exported.
- Produces: subcommand `outreach limit --reason TEXT` (run kinds outreach and retro): writes `invite_limit: <ISO now>` to the front-matter via `editNotes` and logs `invite limit: <reason>` under `## Log`.

- [ ] **Step 1: `readDraft` shapes.**
  - Bare (`channel: connect`, `note: none`, with `post_url` or `role_id`): an empty `## Reply` and no `## Claims` are allowed, `PROSPECT_LINT` and the `note_max_chars` check are skipped, and `vanity` is required.
  - Connections draft (`lane: connections`): required keys `channel, name, company, asked, vanity`, no `thread_id`; `## Reply` and a claim line required; it gets the prospect lint, because it is outward copy under R5. `post_url`/`role_id` must be absent (the spec uses `about_role`/`about_post`).
- [ ] **Step 2: `itemText` and `listRun`.**
  - A bare item prints one line: `<n>. connect (no note) to <name> at <company>, <location || work_mode || location unknown>`.
  - In a run that is not a retro run (folder name does not end with `C.RETRO_SUFFIX`), `listRun` leaves out `lane: connections` drafts and prints one line `connections drafts: <k> wait for /retro`. In a retro run it lists them, at most `connections_per_retro`, and counts them apart from `max_replies_per_run`.
- [ ] **Step 3: `locationRank`.** Lowercase `location + ' ' + workMode`. For entry index `i`, split on `|`, trim; the first entry with any alternative contained in the text gives `base = i`; none gives `base = order.length`. Return `base * 2 + (text includes 'hybrid' ? 0 : 1)`. So `remote` matches a work_mode of remote, and hybrid beats on-site in the same city.
- [ ] **Step 4: `approveRun`.**
  - Bare items are capped by `connect_only_per_run` (prior bare sends in this run plus this one), not `max_sends_per_run`. They still go through `overBudget('connect', ...)`. When the budget is used up, each is held `over budget: ...` and the command exits 0.
  - A `lane: connections` item outside a retro run is held with `missing: ['connections drafts are sent only in /retro']`.
  - `Sent` carries `note`, `lane`, `rank` (`locationRank` for bare items, 0 for others). The new `send` entries are sorted by `rank`, stable on `n`. Earlier entries keep their place. `finalText` writes an empty text file for a bare item.
- [ ] **Step 5: `limit` subcommand and `budget` line.** `budget` prints one more line, `invite limit       <iso>` from the newest outreach run notes in the sessions root that carry `invite_limit` within the last 7 days, else `invite limit       none`.
- [ ] **Step 6: Document** the bare shape, the connections draft front-matter, the `rank` field and the send order in `contracts.md`.
- [ ] **Step 7: Verify.** `npm run typecheck` → clean. In the scratch run `$R`, write three drafts into `$R/.stage/outreach/`: bare `a.md` (`role_id: x1`, `location: Bangalore`, `work_mode: on-site`), bare `b.md` (`post_url: https://www.linkedin.com/posts/x`, `work_mode: remote`), and `c.md` with `lane: connections`. Then:

```bash
node process/engine.ts --session $R outreach list                       # a and b on one line each; "connections drafts: 1 wait for /retro"
echo "send all" | node process/engine.ts --session $R outreach approve --body-file -
jq '.send[] | {n, rank, note}' $R/.stage/outreach/approved.json         # b (remote) before a
node process/engine.ts --session $R outreach limit --reason "plan check"
node process/engine.ts --ledger $D/ledger outreach budget               # last line "invite limit  <iso>"
```

  Review Focus 5: record enough scratch `connect` rows at `sent` dated today to reach `invites_per_day`, rerun `approve` on a fresh scratch run, and expect every bare item held `over budget` with exit 0.
- [ ] **Step 8: Commit** (`process/tools/outreach.ts process/contracts.md`): "Outreach: bare connect items, location order, invite limit".

### Task 3: Probe LinkedIn's live pages (read-only)

No code is committed in this task. It fixes the selectors Tasks 4, 6 and 8 rely on.

**Files:**
- Create (scratch only, not committed): `/private/tmp/claude-501/s/206134630167/scratchpad/li-probe.ts`, which imports Playwright the way `li-msg.ts` does and launches `.playwright/linkedin` headless.

- [ ] **Step 1: Check the guards.** `outreach cooldown` prints `clear`, and `node process/engine.ts --ledger my-sessions/ledger session find` reports no open run. Otherwise stop.
- [ ] **Step 2: Profile name.** Open one 2nd-degree profile from `contacted.csv` and print, for each of `main h1`, `h1`, `document.title`, the first 60 characters. Record which one names the person.
- [ ] **Step 3: Connect control.** On the same profile, print the names of the top-card buttons and of the More menu's items, then close the menu with Escape. **Never click Connect**: on some profiles it sends the request at once, with no dialog. The "Send without a note" label stays a `GUESS` in Task 4, taken from the dialog the 2026-12-09 runs saw, and the first live bare send confirms it.
- [ ] **Step 4: Connections page.** Open `https://www.linkedin.com/mynetwork/invite-connect/connections/` and print, for the first 5 cards, the `/in/<vanity>` href and the "Connected on" text. Record the card selector, the date format and how one scroll loads more.
- [ ] **Step 5: 1st-degree profile.** Open one profile from the export or the Connections page and record the Message button's role and name, and the message box selector after clicking it, then close the box with Escape without typing.
- [ ] **Step 6: Write the findings** (selectors and phrases only, no names) into `process/runners/linkedin.md` under `## Known quirks` as `artefact 2026-12-11` lines, and commit that file: "LinkedIn runner: profile name, bare connect and connections page selectors".

### Task 4: `li-msg.ts send`: name fix, bare connect, `limit` result

**Files:**
- Modify: `process/tools/li-msg.ts`: `Kind` and `Stop` (48), `wall`/`checkWall` (60-80), `send` 148-255, `after()` 178, `sendConnect` 329-386, usage 544
- Modify: `process/runners/linkedin.md` `### Sending a connection request` (398), `process/instructions.md` `### When a step stops` (1802)

**Interfaces:**
- Consumes: `Sent.note`, `Sent.rank` (Task 2); selectors from Task 3; `outreach limit --reason` (Task 2).
- Produces: `Kind` gains `'limit'`. `LM-RESULT limit <n> <reason>` with exit 6. `LM-RESULT fallback <n> already a connection` when the profile shows Message and no Connect.
- Produces: `profileName(page): Promise<{name: string; tried: string}>`, trying `main h1`, `h1`, then `document.title` cut before ` | LinkedIn`.

- [ ] **Step 1: Name fix.** `sendConnect` uses `profileName`. On a miss, the Stop reason is `profile name not found (tried: <tried>)`, where `tried` holds each selector and its first 30 characters.
- [ ] **Step 2: Bare branch.** For `it.note === 'none'`: skip the `note_max_chars` read and the empty-text check, click Connect, then the button named `/send without a note/i` (marked `// GUESS: confirmed at the first live send`); confirm "Invitation sent" or a Pending control. If no dialog opens but Pending shows, it is sent. If neither, `fallback 'no-note send not confirmed'`. Mark each line that rests on a Task 3 probe `// artefact 2026-12-11`.
- [ ] **Step 3: Already connected.** Before looking for Connect, if a Message button shows and no Connect control exists anywhere (direct or under More), return `fallback 'already a connection'`.
- [ ] **Step 4: Limit.** A new `limitWall(page): Promise<boolean>` beside `wall()` with `/weekly invitation limit|reached the weekly limit|too many invitations|invitation limit/i` on dialogs, title and h1 (mark it `// GUESS: not seen live`). It is checked after the click. On a hit: throw `Stop(..., 'limit')`; `fin()` prints `LM-RESULT limit`; `after()` runs `outreach limit --reason` and files no finding and no stop; exit 6.
- [ ] **Step 5: Document** in `runners/linkedin.md` the limit phrases and the carve-out ("a `note: none` item clicks Send without a note; every other connect keeps its note"), and in R14 `### When a step stops` that `limit` ends sending for the run, files nothing and starts no cooldown, and that three `fallback` results in a row on bare items end the bare sends and file one finding.
- [ ] **Step 6: Verify.** `npm run typecheck` → clean. On the scratch run from Task 2's check (copy it into a fresh `$D` if deleted), with the guards from Task 3 Step 1:

```bash
JOBHUNT_SESSIONS_ROOT=$D node process/tools/li-msg.ts send 1 --run $R   # no --press: "LM-RESULT dry 1 ..." and the name it read
```

  Use a real 2nd-degree vanity in the bare item for this, and a real 1st-degree vanity in a second bare item: expect `LM-RESULT fallback 2 already a connection` (Review Focus 3). Review Focus 4 (no dialog, Pending shows) can't be forced; check by reading that the code path exists.
- [ ] **Step 7: Commit** (`process/tools/li-msg.ts process/runners/linkedin.md process/instructions.md`): "li-msg: profile name fix, no-note connect, limit result".

### Task 5: Selection over the export: `process/tools/connections.ts` and `outreach connections`

**Files:**
- Create: `process/tools/connections.ts`
- Modify: `process/tools/outreach.ts` (`SUBS` entry and CLI block for `connections`, which needs `--ledger` only), `process/engine.ts:75` help line

**Interfaces:**
- Consumes: `laneOf` (Task 1), `locationRank` and `prospectInputs`, `laneInputs`, `load` from outreach.ts, `normaliseCompany` from `process/tools/dedupe.ts`, `readDicts`/`decodeStrict` from `process/lib/csv.ts`, `C.profileDir()`, `C.PROSPECTS`.
- Produces:
  - `type Conn = { first: string; last: string; vanity: string; company: string; position: string; connected: string }`
  - `exportPath(): string` = `join(C.profileDir(), 'linkedin', 'Connections.csv')`
  - `readExport(path: string): Conn[]`: strip a BOM, drop lines before the one starting `First Name,Last Name,URL`, parse with `readDicts`, take the vanity from `/in/<vanity>` in URL through `normaliseVanity`, skip rows without one.
  - `type Pick = { group: 'accepted' | 'referral' | 'recruiter'; vanity: string; name: string; company: string; position: string; connected: string; about_role?: string; about_post?: string; role_title?: string; match?: number; location?: string }`
  - `selectConnections(conns: Conn[], contacted: CsvRow[], prospects: CsvRow[], queue: Pick[], p: ProspectInputs, li: LaneInputs, weekUsed: number): { picks: Pick[]; reason: string }`
  - `weekUsed(sessionsRoot: string): number`: counts `conn-*.md` files under `*-outreach/.stage/outreach/` in run folders whose stamp is within 7 days. (The spec said `first_date`; an accepted row keeps its old dates, so the draft files are the reliable count. `ours` 2026-12-11.)
  - `readQueues(sessionsRoot: string): Pick[]`: reads `*-outreach/.stage/connections-queue.json` from runs within 7 days, as `group: 'accepted'`.

- [ ] **Step 1: `readExport` and `exportPath`.**
- [ ] **Step 2: `selectConnections`**, in this order:
  - Exclude any vanity whose contacted row exists, unless it is `status accepted` with `laneOf(r) !== 'connections'` (accepted, not yet messaged by this lane).
  - Group 1: those accepted rows (role/post from the row's `role_id`/`post_url` as `about_role`/`about_post`), then queue entries.
  - Group 2: export rows whose `normaliseCompany(company)` equals that of a `prospects.csv` row at `applied` or `held` with `match >= li.roles_match_min`; sort by match descending, then `locationRank(role location, work_mode, p.location_order)`.
  - Group 3: export rows whose position contains any `recruiter_terms` entry as a whole word, case-insensitive; sort by `Date.parse(connected)` descending.
  - Then: at most one pick per normalised company; skip a company with 2 rows at `laneOf = connections` and status or pending `drafted`; cap at `min(p.connections_per_run, p.connections_per_week - weekUsed)`. When the cap is 0, `reason` says which cap.
- [ ] **Step 3: CLI `outreach connections`.** First line: `connections: <k> listed, week <used>/<cap>, export <mtime date> (<age> days)<, reason>`. A missing file prints `STOP: no export at my-profile/linkedin/Connections.csv. Download it from LinkedIn Settings, Data privacy, Get a copy of your data, Connections, and save it there.` and exits 2. An export older than 30 days adds a `WARN: export is <age> days old` line. Then one block per pick: `<i>. group <g>  vanity <v>  name <n>  company <c>  position <p>  connected <d>` and, when set, `   role <id> <title> match <m> location <l>` or `   post <url>`.
- [ ] **Step 4: Verify.** `npm run typecheck` → clean. Make a scratch export at `$D/Connections.csv` with: two `Notes:` lines and a blank line first, a BOM, a header, one row with `"Acme, Inc."` as Company, one with an empty URL, one recruiter, and one at a company that has an `applied` row in the scratch `prospects.csv`. Point the command at it with a temporary `JOBHUNT_CONNECTIONS_EXPORT` override that `exportPath()` honours (keep it; R15 uses it too):

```bash
JOBHUNT_CONNECTIONS_EXPORT=$D/Connections.csv node process/engine.ts --ledger $D/ledger outreach connections
```

  Expect the referral first, then the recruiter, no row for the empty URL, and the Acme row parsed with its comma (Review Focus 2). Then drop 50 empty `conn-x<i>.md` files into `$R/.stage/outreach/` and expect `0 listed, week 50/50` and exit 0 (Review Focus 5).
- [ ] **Step 5: Commit** (`process/tools/connections.ts process/tools/outreach.ts process/engine.ts`): "Outreach: connections selection over the LinkedIn export".

### Task 6: The acceptance check: `li-msg.ts accepted` and `outreach pending-connects`

**Files:**
- Modify: `process/tools/outreach.ts` (`SUBS` + CLI `pending-connects`), `process/tools/li-msg.ts` (`main` 538, new `accepted(R)`), `process/runners/linkedin.md` (new `### Checking acceptances` after `### Withdrawing invitations` 271)

**Interfaces:**
- Consumes: Task 3's Connections-page selectors.
- Produces: `outreach pending-connects` prints `<vanity> <last_date>` per connect row at `sent`, oldest first, or `none`.
- Produces: `li-msg.ts accepted --run R` prints `LM-RESULT accepted <n>` and exits 0; a security wall runs `outreach stop` and exits 4; signed out exits 5; cooldown running exits 4 without a page load; no pending rows prints `LM-RESULT accepted 0 nothing pending` without a page load.

- [ ] **Step 1: `pending-connects`.**
- [ ] **Step 2: `accepted(R)`.** Load the Connections page, read cards, scroll up to 10 rounds, stop at the first card whose Connected date is older than the oldest pending `last_date`. For each card vanity in the pending set run `engine('--session', R, 'outreach', 'record', '--vanity', v, '--status', 'accepted', '--notes', 'accepted (connections page)')`. Count successes.
- [ ] **Step 3: Document** `### Checking acceptances` (page, stop rule, that the withdraw pass still checks the profile badge before withdrawing).
- [ ] **Step 4: Verify.** `npm run typecheck` → clean. With the guards, on a scratch run: `JOBHUNT_SESSIONS_ROOT=$D node process/tools/li-msg.ts accepted --run $R` → one `LM-RESULT accepted <n>` line; `outreach drafted`/`check` on the scratch ledger shows any matched vanity at `accepted`; the real ledger is unchanged (`md5 my-sessions/ledger/contacted.csv` before and after).
- [ ] **Step 5: Commit** (`process/tools/outreach.ts process/tools/li-msg.ts process/runners/linkedin.md`): "Outreach: acceptance check from the connections page".

### Task 7: R14, R15, the post-reader, the messenger and the skill

**Files:**
- Modify: `process/instructions.md` R14 (1530-1903): parameters at the top, new `### O0b: acceptances` after O0 (1580), connect-only notes in O1a (1601) and O1b (1653), O1c (1721) steps 1-6, new `### O1d: draft for the connections lane, one post-reader on Sonnet in connections mode` before O3, O3 (1794) report line; R15 (1904): connect-only and connections notes, `JOBHUNT_CONNECTIONS_EXPORT` not needed (the real export is read-only)
- Modify: `.claude/agents/post-reader.md` (Inputs 17, Hard limits 27, a new `## Connect-only mode` and `## Connections mode`, Report back 89)
- Modify: `.claude/agents/messenger.md` (Prospect items 88, rule 7 at 117): bare items never reach it; rule 7 keeps "never Send without a note" for noted items only
- Modify: `.claude/skills/outreach/SKILL.md` (argument-hint line 5, `## /outreach`, `## /outreach --dry-run`, `## Arguments` 66-68)

**Interfaces:**
- Consumes: every engine and li-msg command from Tasks 1-6, by name.

- [ ] **Step 1: R14 parameters.** `--connect-only` (modifies roles and posts, combines with `--roles`, `--posts`, `--dry-run`), `--connections` (lane alone, combines with `--dry-run`); bare runs `live_lanes` in order roles, posts, connections.
- [ ] **Step 2: O0b.** Run `li-msg.ts accepted --run R` in the background after O0; log its line; exit 4 is filed as `### When a step stops` says and ends LinkedIn work for the run.
- [ ] **Step 3: Connect-only in O1a/O1b.** The brief says `mode: connect-only` and "Sends left: `connect_only_per_run` minus items written". The reader writes bare items (front-matter `channel: connect`, `note: none`, `vanity`, `name`, `company`, `asked`, `role_id` or `post_url`, `location`, `work_mode` copied from the `outreach roles` line or the post card) and records `--channel connect --status drafted --lane <roles|posts>`. A 1st-degree person goes to `R/.stage/connections-queue.json` (`[{vanity, name, company, about_role|about_post}]`) and gets no row.
- [ ] **Step 4: O1c.** Bare items are sent by the parent with `li-msg.ts send <n> --run R --press`, in `approved.json` `send` order, never via the messenger. Stop all sends on `limit` (exit 6) or `security` (exit 4). After three `fallback` results in a row on bare items, stop bare sends and file one finding. A `fallback already a connection` appends the person to `connections-queue.json` and records the row `skipped` with note `already a connection`. Step 5 and O0 step 6 skip rows where `drafted` prints `lane connections`.
- [ ] **Step 5: O1d.** Runs when the lane is live or `--connections` is given. Parent runs `outreach connections`; exit 2 is logged and the lane ends. Otherwise one post-reader on Sonnet, `mode: connections`, no browser, with the listing, writes `R/.stage/outreach/conn-<vanity>.md` per pick (front-matter `lane: connections`, `channel: message`, `vanity`, `name`, `company`, `asked`, `group`, `about_role` or `about_post`; body per `### Reply rules for prospect drafts` and R5; `## Claims` from `work-portfolio.md` with its caveats; no pay; no resume) and records `--channel message --status drafted --lane connections`. The brief lists: no credentials, never claim the candidate's caveated work, pay figures never leave `my-profile/`, one resume rule, a denial is an answer.
- [ ] **Step 6: O3 line** `connections: <n> drafted, <n> accepted` (accepted from O0b).
- [ ] **Step 7: R15.** `li-msg.ts accepted` runs as normal under `JOBHUNT_SESSIONS_ROOT=D` (it reads the page and writes only the copy). Bare sends run without `--press`. O1d runs as normal against the copy.
- [ ] **Step 8: Agents and skill** as listed under Files. The skill's Arguments line names six arguments.
- [ ] **Step 9: Verify.** `npm run typecheck` → clean. `grep -n "connect-only\|--connections\|O0b\|O1d" process/instructions.md .claude/skills/outreach/SKILL.md .claude/agents/post-reader.md` shows each new section. Read R14 top to bottom once and check every command it names exists in `node process/engine.ts outreach --help` or `li-msg.ts` usage.
- [ ] **Step 10: Commit**: "R14: connect-only, acceptances and the connections lane".

### Task 8: `/retro` pickup and the first-message send

**Files:**
- Modify: `process/tools/outreach.ts` (`SUBS` + CLI `pickup`, run kind retro only)
- Modify: `process/tools/li-msg.ts` `send` 205-206 (the `reply`/fallback split) and a new `sendFirst(page, it)`
- Modify: `process/instructions.md` R10 `### Phase 3: LinkedIn` (1295), `process/runners/linkedin.md` new `### Sending a first message to a connection` after 375, `.claude/agents/messenger.md` (Prospect items)

**Interfaces:**
- Consumes: `connections_per_retro`, `isConnection`, Task 3's Message selectors.
- Produces: `outreach pickup` (retro run only): for each row `drafted --lane connections` at `drafted`/pending `drafted`, oldest first, up to `connections_per_retro`, copy `<row.session>/.stage/outreach/conn-<vanity>.md` into this run's stage dir; print `pickup: <n> connections drafts, <m> wait`. A missing source file is printed `MISSING <vanity> <path>` and skipped.
- Produces: `li-msg.ts send` handles `it.lane === 'connections' && it.vanity && !it.thread_id`: needs `approvalLogged` like a reply; opens the profile; checks `profileName` against `it.name`; requires the Message control (no Connect); clicks it, types the text, sends; reads the thread id from the URL (`/messaging/thread/<id>/`); with `--press` records `--vanity --name --company --thread <id> --status sent --lane connections --notes 'first message sent'`. Anything unexpected is `fallback`, and the messenger then follows `### Sending a first message`.

- [ ] **Step 1: `pickup`.**
- [ ] **Step 2: `sendFirst` branch.**
- [ ] **Step 3: R10 Phase 3.** After the inbox reply loop: `outreach pickup`, `outreach list` shows the connections items, the candidate approves each with send (logged verbatim through `approve`), the parent sends each with `li-msg.ts send <n> --run R --press`, one at a time. A declined item is recorded `--status skipped --lane connections --notes "<their reason>"`, so selection never lists that person again.
- [ ] **Step 4: Document** the runner section and the messenger's fallback note.
- [ ] **Step 5: Verify.** `npm run typecheck` → clean. On the scratch ledger: open a retro run (`outreach open --kind retro`), record one scratch row `--status drafted --lane connections` with `--session` pointing at the scratch outreach run that holds `conn-<vanity>.md`, run `pickup` → `pickup: 1`, `list` shows it, `echo "send 1" | ... approve --body-file -` → item in `send` (and the same command in the outreach run holds it — check from Task 2). Then `li-msg.ts send 1 --run $RETRO` without `--press` on a real 1st-degree vanity → `LM-RESULT dry 1 ...` and the box was never typed into on a send (Task 3 guards apply).
- [ ] **Step 6: Commit**: "Retro: pick up connections drafts and send first messages".

### Task 9: Dashboard

**Files:**
- Modify: `server/runs.ts:85-92`, `src/data/campaigns.ts:12,24-33,38-43`, `src/components/Campaigns.tsx:154`

**Interfaces:**
- Consumes: `laneOf` from `process/lib/lane.ts` (server may import from `process/`, as it already imports `process/lib/csv.ts`).

- [ ] **Step 1: `runs.ts`.** `worked` also detects `connections` from a `/  connections: \d/` notes line. Per-lane counts use `laneOf(r) === lane` instead of `Boolean(r.role_id) === (lane === 'roles')`; `found` reads `connections: .*?(\d+) drafted` for that lane.
- [ ] **Step 2: Campaigns.** `CampaignKey` gains `'connections'`; `CAMPAIGNS` gains `{ key: 'connections', title: 'Connections', blurb: 'Messages to people already in your network, sent from /retro.', lanes: ['connections'], command: '/outreach --connections', caps: ['connections_per_run', 'connections_per_week'], linkedin: true, people: true }` (match the existing field shapes); `campaignOf` returns `connections` for that lane; `LANE.connections = 'Connections'`.
- [ ] **Step 3: Verify.** `npm run typecheck` → clean. `npm run dev`, open `http://localhost:7002` Campaigns in the pinned Chrome: nine campaigns, Connections empty, Role contacts and Hiring posts counts unchanged from before the change (note them first).
- [ ] **Step 4: Commit**: "Dashboard: Connections campaign, lane-based outreach counts".

### Task 10: CLAUDE.md and the end-to-end dry run

**Files:**
- Modify: `CLAUDE.md` (the `/outreach` paragraph, the lanes sentence, rule 4, rule 9), each new sentence tagged `stated 2026-12-10` or `ours 2026-12-11` as the spec tags it.

- [ ] **Step 1: CLAUDE.md.** Rule 4 adds `connections_per_week`. Rule 9 adds the spec's sentence verbatim: "A message to an existing connection, drafted by the `connections` lane, is sent only in a /retro sitting after the candidate has seen its final text and said send." The `/outreach` paragraph names `--connect-only`, `--connections` and the acceptance check.
- [ ] **Step 2: Commit**: "CLAUDE.md: connect-only, acceptances and the connections lane".
- [ ] **Step 3: Dry runs.** Ask the candidate to save the export at `my-profile/linkedin/Connections.csv` if it is not there. Then run `/outreach --dry-run --connect-only` and `/outreach --dry-run --connections` as the skill says. Expected: O0b prints an `accepted` line; bare items list one line each in location order and come back `dry`; the connections listing ranks referral before recruiter; drafts land in the dry run folder; nothing in `my-sessions/ledger` changes (compare `md5` before and after).
- [ ] **Step 4: Report** to the candidate as a short numbered list, and ask before adding `connections` to `live_lanes`.
