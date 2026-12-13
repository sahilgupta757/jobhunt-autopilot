# /outreach: connect-only requests, acceptance checks and a connections lane

Date: 2026-12-11. Status: draft for the candidate's approval.

## Intent

When the candidate's LinkedIn account is on the free tier, it gets only a few personalised
connection notes a month, and Message or InMail to anyone who is not a connection opens a Premium
upsell. On 2026-12-09 and 2026-12-10 two full `/outreach` runs drafted 11 first contacts, and only 3
went out. Every later connect note was refused. `stated` 2026-12-10

The candidate wants outreach that works within those limits, in two parts.

1. **New people.** Recruiters, hiring managers and post authors who are not yet connections get a
   bare connection request with no note and no draft. Once one of them accepts, they are a connection,
   and part 2 covers them.
2. **Existing connections.** The candidate has many connections and wants to turn them into leads and
   referrals. A new lane picks the useful ones and drafts one message each. The candidate reads and
   sends those in `/retro`. `/outreach` never sends them.

Both are new parameters of the `/outreach` skill. `stated` 2026-12-10

## Goals

- `/outreach --connect-only` sends bare connection requests to the people the `roles` and `posts`
  lanes find. Requests go out in the candidate's location order, at most 100 a week, and stop at the
  first LinkedIn limit notice or error. `stated` 2026-12-10
- Every `/outreach` run starts by checking which sent connection requests were accepted, and records
  them. That covers runs with or without the new flags.
- `/outreach --connections` runs a new `connections` lane. It reads `Connections.csv`, a list read from the Connections page (see the note under the connections lane), plus the people who accepted, and drafts at most 50 messages a week for `/retro`.
  `stated` 2026-12-10
- `/retro` lists those drafts, the candidate says send for each one, and they go out through the
  existing reply loop.
- Fix `li-msg.ts send`. It returns `fallback ... profile name not found` on every profile (12 of 12),
  so every connect falls back to the slower messenger agent.

## Non-goals

- Email-finder extensions or any tool that scrapes LinkedIn for contact data. LinkedIn's user
  agreement bans them, and the account carries the whole hunt. `ours` 2026-12-10
- Premium detection or any Premium purchase.
- A dashboard Send button for connection drafts. The dashboard only shows the new campaign (see
  Dashboard).
- Changing how the `roles` and `posts` lanes judge or find people. The new flag changes only what
  happens after a person is found.
- Merging the `field-neutral-engine` branch. This work stays on the current branch, from the tag
  `pre-outreach-connect-2026-12-10`. `stated` 2026-12-10

## Anti-goals

- A message to an existing connection that goes out without the candidate seeing it. Their
  connections know them personally. `stated` 2026-12-10
- Tripping a LinkedIn restriction. On any limit or security notice the run stops sending, and it
  never retries in the same run.
- Asking several people at one company for the same referral at once.

## Constraints

- Standing rules 1 to 10 of `CLAUDE.md` still hold. Rules 4 and 9 change as below and keep their tags.
- The engine names nobody. `Connections.csv` lives under `my-profile/`, which is gitignored. No
  person's name goes into `process/`, `.claude/` or this document.
- No tests (`CLAUDE.md`). `npm run typecheck` and `/outreach --dry-run` are the checks.
- `li-msg.ts` drives its own Chrome profile at `.playwright/linkedin` (rule 7 exception). It keeps
  using that profile.
- A hook or classifier denial is an answer, never routed around (How every run works, rule 1).

## Approaches considered (for reading the connections)

1. **LinkedIn's data export (picked).** The candidate downloads `Connections.csv` from Settings, Data
   privacy, Get a copy of your data. The engine reads it. That gives name, profile URL, company,
   position and the date connected, with no scraping and no search budget. Company matching is exact.
   It has no location column and goes stale, so the candidate re-exports about monthly. People who
   accept new requests come in through the acceptance check. Picked by the candidate on 2026-12-10.
2. **People search per company,** filtered to 1st-degree. It is fresh and shows location, but it spends
   the people-search budget of about 10 a day.
3. **Scrolling the Connections page.** It reads everything but is slow and fragile with a large
   network, and the most likely to trip bot detection.

## Design

### Parameters

`/outreach` takes `status`, `--dry-run`, `--roles`, `--posts`, `--connect-only` and `--connections`.
`stated` 2026-12-10

- `--connect-only` changes the `roles` and `posts` lanes. It combines with `--roles`, `--posts` and
  `--dry-run`. With no lane flag it runs both lanes.
- `--connections` runs the `connections` lane alone and combines with `--dry-run`.
- A bare `/outreach` runs the lanes in `prospect.live_lanes`, in the order `roles`, `posts`,
  `connections`. `connections` joins `constants.OUTREACH_LANES`.
- Argument handling stays in the skill text and R14, as today. There is no engine parser.

### O0b: the acceptance check (every run, after O0)

A new subcommand, `li-msg.ts accepted --run <R>`, runs in the background:

1. It opens My Network, Connections, sorted by Recently added, and reads cards until it reaches a
   connection older than the oldest `connect` row at `sent`, or 10 scroll rounds.
2. For each card whose vanity matches a `connect` row at `sent`, it runs
   `outreach record --vanity <v> --status accepted`.
3. It prints `LM-RESULT accepted <n>` and exits 0. On a security wall it runs `outreach stop` and
   exits 4, as `send` does today.

This is one page load per run, not one per pending request. The withdraw pass under
`### Withdrawing invitations` still runs as today, and keeps its profile-badge check. A due row that
O0b did not mark accepted is checked on its profile before it is withdrawn, so a scan that stopped
early never withdraws an accepted person. `ours` 2026-12-11 In a dry run, `accepted` reads the page and writes
to the scratch ledger only.

### Connect-only mode (O1a and O1b with `--connect-only`)

- The post-reader finds people exactly as today. For each person who is not a 1st-degree connection
  and is clear on `outreach check`, it writes a **bare item**: a draft file whose front-matter has
  `channel: connect` and `note: none`, with no `## Claims` and an empty `## Reply`. It records the row
  `drafted` with `--channel connect`, as today.
- A person the reader finds who is already 1st-degree gets no connect item and no `contacted.csv`
  row. The reader appends them to `R/.stage/connections-queue.json` (vanity, name, company, and
  `about_role` or `about_post`). `outreach connections` reads the queue files of the outreach runs of
  the last 7 days, as selection group 1. The contact state machine does not change. `ours` 2026-12-11
- `readDraft` accepts an empty `## Reply` and no claim line when `note: none` is set. `PROSPECT_LINT`
  skips bare items. `outreach list` prints them as one line each, `connect (no note) to <name> at
  <company>, <location>`.
- **Approval.** Bare items go through `outreach approve` in O1c with no candidate approval, under
  rule 9 as it stands: a connection request to a prospect is sent by `/outreach` in the same run.
  `stated` 2026-12-10, "just send a connection request".
- **Order.** `outreach approve` sorts approved bare items by location before numbering them. The rank
  is the first token of a new key, `[prospect] location_order`, that the role's location contains: a
  role's `location` and `work_mode` from `prospects.csv`, or a post card's location. On a tie, hybrid
  comes before on-site. Anything unmatched goes last. The candidate's value is written from the order
  their `profile.md` states under Location. `remote` also matches a `work_mode` of remote, so remote
  ranks first. Hybrid beating on-site in the same city comes from the tie rule. The other cities of
  the metro area named first rank right after it and before the remaining cities. `ours` 2026-12-11 `ours` 2026-12-11, the key is the builder's call and the order is `stated`.
- **Caps.**
  - Bare items count against `invites_per_day` and `invites_per_week` through the existing `budget()`.
    Noted and bare requests share the one pool, because LinkedIn's own limit is shared.
    The candidate's values change to 20 and 100. `stated` 2026-12-10 for 100 a week; 20 a day is
    `ours`.
  - `max_pending_invites` rises to 150, because 100 a week withdrawn after 7 days would otherwise hit
    100 pending. `ours`
  - Bare items do not count against `max_sends_per_run`. They have their own
    `[prospect] connect_only_per_run`, 20 for the candidate and 10 in the example. `ours`
  - In connect-only mode the post-reader's "Sends left" is `connect_only_per_run` minus the items
    already written.
- **Sending.** O1c runs `li-msg.ts send` for each bare item in order. For `note: none` it clicks
  Connect, then "Send without a note", and confirms "Invitation sent" or Pending. If the dialog never
  opens and Pending shows, it counts as sent. Bare items never go to the messenger. A `fallback` is
  logged and the row is recorded `skipped` in step 5, as today.
- **Stopping.**
  - `li-msg.ts` gains a `limit` result, exit 6 (5 is taken by signed out). It returns that when the page shows a weekly
    invitation limit or "too many invitations" notice. The phrases go in `wall()`'s neighbour, not in
    the security list, so a limit notice does not start the 48-hour cooldown.
  - On `limit` or `security`, O1c sends nothing more this run. `limit` files no finding and starts no
    cooldown. The next run tries again. A limit run
    writes `invite_limit: <iso>` to the notes front-matter, and `outreach budget` prints it. `ours`
  - Three `fallback` results in a row also stop the bare sends for the run, and the parent files one
    finding. That catches a broken selector. `ours`
- `runners/linkedin.md` `### Sending a connection request` and `messenger.md` get one carve-out: a
  `note: none` item clicks "Send without a note". Every other connect item keeps its note.

### The connections lane (O1d, new)

**Input.** The candidate saves the export at `my-profile/linkedin/Connections.csv`. LinkedIn's file
starts with a few `Notes:` lines before the header. The parser skips lines until it finds the header
`First Name,Last Name,URL,Email Address,Company,Position,Connected On`. The vanity is the URL's
`/in/<vanity>` part. If the file is missing, the lane logs `connections: no export` with the
download steps and stops. If the file is more than 30 days old, it logs a `WARN:` line and goes on.

**Change, 2026-12-13.** From December 2026 LinkedIn's export carries no company or job title for connections, and
connections come only in the large archive. The candidate approved reading the Connections page instead
(`stated` 2026-12-13). `li-msg.ts connections` reads it read-only and writes `Connections.csv` with the same columns plus
`Headline`, taking Position and Company from the headline. O1d step 0 refreshes it when it is older than
`[prospect] connections_refresh_days`. The paragraph above describes the earlier export input. `ours` 2026-12-13

**Selection.** A new `outreach connections` command ranks candidates and prints the top
`[prospect] connections_per_run` (10). `ours`

1. **Accepted.** People at `accepted` with no message yet, from a bare or noted connect, and the
   people in the connections queue files (see Connect-only mode). Their role or post is known.
2. **Referral.** Connections whose `normaliseCompany(Company)` equals the company of an `applied` or
   `held` row in `prospects.csv` with `match` at or above `prospect.roles_match_min`. These are ranked
   by match, then by `location_order` on the role. The message asks for a referral or an introduction
   to the hiring team for that role.
3. **Recruiter.** Connections whose Position matches a word in a new key,
   `[prospect] recruiter_terms`. The example's list is recruiter, talent, acquisition, hiring and HR. The message asks whether their team hires for the
   candidate's target roles, read from `profile.md` Targets. These are ordered by `Connected On`,
   newest first.

Selection leaves out anyone `outreach check` says was sent to, drafted or declined on any channel,
except a group 1 `accepted` row, which may take its first message. It drafts at most one person per
company per run, and never more than 2 open drafts per company. A weekly cap, `[prospect]
connections_per_week` (50), counts this lane's rows by `first_date` over 7 days. `stated` 2026-12-10
for 50.

**Drafting.** One post-reader on Sonnet in a new `connections` mode, with no browser. It gets the
`outreach connections` output and writes one draft per person to `R/.stage/outreach/conn-<vanity>.md`:

- Front-matter: `lane: connections`, `channel: message`, `vanity`, `name`, `company`, `asked`,
  `group` (accepted, referral or recruiter), and `about_role: <id>` or `about_post: <url>` as context.
  These are deliberately not `role_id` or `post_url`, which would make the row a prospect row.
- The body follows `### Reply rules for prospect drafts` and the R5 register, with `## Claims` from
  `work-portfolio.md` and its caveats. It makes no pay mention and attaches no resume in the draft
  itself. The first message to a connection carries no resume, and a follow-up may.
- It records with `outreach record --vanity <v> --name ... --company ... --channel message --status
  drafted --lane connections`. For an `accepted` row that sets `pending`, and the row keeps channel
  `connect`. The draft file's `channel: message` is what the send uses.

**Lane marker.** `contacted.csv` gains a last column, `lane`: roles, posts, connections or empty.
There is one row per person, as today. `lane` names the lane that last wrote the row, as `session`
names the run. So a bare connect is `posts`, and when the connections lane drafts that person's first
message the same row becomes `connections`. An accepted row takes the draft as its `pending`, as
`record()` allows today. An empty value on an old row is read as roles when `role_id` is set and posts
when `post_url` is set. A row with neither, such as an inbound `/retro` thread, stays in no lane.
`ours` 2026-12-11
`outreach drafted` prints `lane <x>`. O1c step 5 and O0 step 6 skip `lane connections` rows, so
`/outreach` never sends or clears them. `outreach approve` refuses a connections item outside a retro
run.

### `/retro` pickup (R10, Phase 3)

- Phase 3 runs `outreach drafted --lane connections`, copies each listed draft from its outreach run
  into the retro run's `.stage/outreach/`, and adds the items to `outreach list`. A cap,
  `connections_per_retro` (10), keeps them apart from `max_replies_per_run`. The rest wait for the
  next sitting.
- The candidate sees each final text and says send, as for any reply. The word is logged verbatim with
  the time.
- Sending: `li-msg.ts send` gains a first-message branch for an item with `lane: connections`, a
  vanity and no thread. It opens the profile, confirms the name and 1st-degree, clicks Message, types
  the text, sends, reads the thread id from the URL, and records `--status sent --thread <id>`. On
  `fallback` the messenger uses `### Sending a first message`, as today.
- A connection the candidate declines to message is recorded `skipped` with their reason, and selection
  never lists them again.

### `li-msg.ts` profile-name fix

`sendConnect` reads `main h1` and finds nothing on today's profile page. The fix reads the name from
the first of these that has text: `main h1`, any `h1`, then `document.title` up to ` | LinkedIn`. The
builder confirms the right selector first with a read-only probe on one profile in `.playwright/linkedin`.
The miss sample goes into the `LM-RESULT` line, so the next break is diagnosable.

### Rules and docs that change

- `CLAUDE.md`:
  - The `/outreach` paragraph lists the new parameters and the connections lane.
  - Rule 4 adds `connections_per_week`.
  - Rule 9 adds: "A message to an existing connection, drafted by the `connections` lane, is sent only
    in a /retro sitting after the candidate has seen its final text and said send."
  - The lanes list names `connections`.
- `process/instructions.md` R14: the parameters, O0b, connect-only notes in O1a, O1b and O1c, the new
  O1d step, and O3's report line for the lane (`connections: <n> drafted, <n> accepted`). R15 covers
  the dry run. R10 Phase 3 covers the pickup.
- `process/contracts.md`: the `lane` column, the `note: none` draft shape, the connections draft
  front-matter and the new `[prospect]` keys.
- `runners/linkedin.md`: `### Checking acceptances`, the bare-connect carve-out, the limit phrases and
  `### Sending a first message to a connection`.
- `.claude/agents/post-reader.md`, `messenger.md` and the outreach `SKILL.md` follow.
- `my-profile.example/inputs.toml` gets the new keys with neutral defaults. The candidate's
  `inputs.toml` gets the values above.

### Dashboard

`server/runs.ts` splits outreach counts by the new `lane` column instead of `Boolean(role_id)`.
`src/data/campaigns.ts` gains a ninth campaign, Connections, for the `connections` lane, and
`Campaigns.tsx` labels it. Nothing else changes. `ours` 2026-12-11, because without it a connections
run disappears from Campaigns and posts counts are inflated.

## Left to the builder

- The exact LinkedIn selectors and phrases: "Send without a note", the limit notice and the
  Connections page cards. Confirm each with a read-only probe before the code relies on it.
- How `outreach approve` stores the location rank, whether as a field in `approved.json` or only as
  the order.
- The `limit` exit code number, if 5 is taken.
- The wording of log lines and the `outreach list` line for bare items.
