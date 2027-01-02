# Outreach to people who can hire: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A `people` lane that finds people who can hire by search, a setting that leaves peers out, and no written message before /retro.

**Architecture:** A pure module picks the day's searches from profile settings and a small log. `outreach.ts` gains the lane, the settings and the gate,
and `connections.ts` gains the pick order with peers off. The reader agent, R14, the dashboard and the profile follow.

**Spec:** `docs/superpowers/specs/2027-01-02-outreach-people-who-hire-design.md`

## Global constraints

- No tests in this repo. Verify with `npm run typecheck` and read-only commands on a copy of the ledger.
- Nothing in `process/`, `.claude/`, `src/` or `CLAUDE.md` names a candidate or an employer.
- A missing new key keeps today's behaviour. No LinkedIn cap goes up.
- Other sessions share this checkout and its uncommitted changes: build on them, commit nothing, open no run, use no Chrome.

## Review focus

- A profile with none of the new keys: same picks and same sends as before.
- `location_order` with one entry, or fewer than four: every slot still gets a place.
- Every mix used: the page goes up, and after page 5 it starts again at 1.
- A people row has no post and no role: list, approve, carry, drafted and send still treat it as a first contact.
- A headline such as "Ex-Director" or "Founder's Office" is not a senior person.

### Task 1: the searches

**Files:** create `process/tools/people.ts`; modify `process/tools/outreach.ts`, `process/constants.ts`.
**Produces:** `peopleQueries(p: { people_titles: string[]; people_fields: string[]; location_order: string[]; people_queries_per_run: number }, past: string[]): PeopleQuery[]`
with `PeopleQuery = { key: string; title: string; field: string; place: string; page: number; url: string }` and `key` as `title|field|place|page`.

- [ ] Places by slot: entry 1, 2, 1, 3, then the least recently used of the rest. Within an entry, the least recently used word.
- [ ] `outreach people` prints the searches. `outreach search-tick --kind people --key K` logs K to `ledger/people-searches.csv` after `ok`.

### Task 2: the lane, the settings and the gate

**Files:** modify `process/constants.ts`, `process/lib/lane.ts`, `process/tools/outreach.ts`, `process/tools/li-msg.ts`, `server/held.ts`.
**Produces:** `foundBy(r: CsvRow): OutreachLane | ''`; the `found_by` column; `contact_peers`, `messages_wait`, `field_terms` on `ProspectInputs`.

- [ ] A draft or item is a prospect one when it names a post, a role or `lane: people`.
- [ ] `approve` holds a prospect item with text in any run but /retro when `messages_wait` is true. Bare items go by rank, posts by senior authors first, people last.
- [ ] `pickup` takes accepted people first.

### Task 3: connection picks with peers off

**Files:** modify `process/tools/connections.ts`.

- [ ] `contact_peers = false`: accepted, then `senior` in the field, then `recruiter`. `true`: as before `senior_terms`.

### Task 4: instructions, agents, skill, contracts, dashboard

- [ ] R14, contracts, runner, post-reader, skill, `CLAUDE.md`, example profile; `server/runs.ts`, `src/data/*`, `Campaigns.tsx`.

### Task 5: this profile and the schedules

- [ ] `inputs.toml`, `reply-rules.md`, both scheduled task prompts.

### Task 6: verify

- [ ] `npm run typecheck`; then `people`, `lanes`, `connections`, `prospect-inputs`, `list` and `approve` against a scratch ledger, and once with the example profile's keys.
