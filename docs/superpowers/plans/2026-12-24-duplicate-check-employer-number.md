# Duplicate Check by Employer Number: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the employer's own job number decide whether a same-title job is a new opening, and stop generic company-site links from all looking like one job.

**Architecture:** `dedupe.ts` stays the only place that answers "already applied?". It gains a better key for generic links and a saved employer number. The search asks it with a company-site flag, and the applier asks again with the number it reads on the page.

**Tech Stack:** Node 25 running TypeScript directly, CSV ledger files, no new packages.

**Spec:** `docs/superpowers/specs/2026-12-24-duplicate-check-employer-number-design.md`

## Global Constraints

- No tests of any kind are added to the repo. Checks run from throwaway scripts in the scratchpad, never in the repo.
- Build in a copy of the repo with a copy of `my-sessions/ledger`. The live files change only in Task 4.
- Nothing in `process/` or `.claude/` names the candidate or an account they hold.
- Easy Apply, Naukri, Hirist and Uplers behave exactly as today.
- A missing number is never read as a different number.
- Commit nothing unless the candidate asks. New rules carry the tag `stated` 2026-12-24.

## Review Focus

1. The same job opened again with a new tracking number in its link: blocked, because company and title match.
2. A page that writes one number two ways (`R-116490`, `r116490`): read as the same number.
3. One of two earlier same-title applications has no saved number: blocked.
4. A second same-title application that was sent: it gets its own ledger row and is not lost as "already present".
5. A link that is not a web address, such as `gmail:1a2b`: works as today, with no crash.

---

### Task 1: The check itself

**Files:** Modify `process/tools/dedupe.ts`, `process/constants.ts` (`APPLIED_COLS`, `RESERVED_COLS`), `process/contracts.md` (applied.csv, reserved.csv, the check).

**Interfaces, produced:**
- `APPLIED_COLS` and `RESERVED_COLS` each end with two new columns: `employer_no`, `full_link`.
- `normaliseEmployerNo(s: string | null | undefined): string`: letters and digits only, upper case. Returns `''` when it holds fewer than 3 digits.
- `type CheckOpts = { employerNo?: string; companySite?: boolean }`, a new last parameter of `check(...)` and of the reserved lookup.
- `sameTitleOpen(company: string, role: string): boolean`: true when at least one applied or reserved row has this company and title, and every such row has an `employer_no`.
- Command options: `check` takes `--employer-no N` and `--company-site`. `reserve` and `record` take `--employer-no N`.
- `dedupe set-number --key K --employer-no N [--link L]`: fills a blank number on one applied row, and re-keys the row when `--link` is given. Exits 2 on an unknown key, a key already in use or a number already set.

- [ ] **Step 1: Link key.** In the unknown-host branch of `identify`: when the path holds a run of 3 or more digits, or the link does not parse as http(s), keep today's result. Otherwise append the query values that hold 3 or more digits, as `name=value` sorted by name. With none, today's result stands.
- [ ] **Step 2: Order of checks.** Blocked company, then link, then source and job id, then same company with the same `employer_no` (`via: 'employer number'`), then company and title.
- [ ] **Step 3: Company and title.** This check does not block in two cases, both only when `sameTitleOpen` is true: `employerNo` is given and differs from every such row, or `companySite` is set with no number. In the second case `check` prints `SAME TITLE  the employer number decides` and exits 0.
- [ ] **Step 4: Save.** `reserve` and `record` store the normalised number and the link as given. `record` takes the number from the reservation when the caller gives none.
- [ ] **Step 5: Contracts.** Document the columns, the options, the order and the new command.
- [ ] **Step 6: Exercise on a scratch ledger**, after `ledger migrate`. Expected results:

| Earlier application | Asked | Exit |
|---|---|---|
| `site.com/job?jobid=8934` | same link | 2, link |
| the same | `?jobid=1111`, other title | 0 |
| the same | `?jobid=8934&utm_id=555`, same title | 2, company and title |
| number `R-116490` | `--employer-no r116490`, other title and link | 2, employer number |
| number `116490` | `--employer-no 220011`, same title | 0 |
| number `116490` | same title, no options | 2 |
| number `116490` | same title, `--company-site` | 0, prints SAME TITLE |
| one row with a number, one without | `--employer-no 220011`, same title | 2 |
| key `gmail:1a2b` | `gmail:1a2b` | 2, link |

- [ ] **Step 7: Typecheck.** `npm run typecheck` ends with no error.

### Task 2: The search

**Files:** Modify `process/constants.ts`, `process/tools/li-harvest.ts` (the `spent` lookup), `process/tools/boards.ts` (the duplicate filter), `.claude/agents/sweep-source.md` item 5, `process/instructions.md` (the harvest dedupe steps).

**Interfaces:**
- Consumes: `check` with `--company-site`, and `sameTitleOpen`.
- Produces: `SAME_TITLE_NOTE = 'same title as an earlier application, the employer number decides'` in `constants.ts`. A kept row carries it in `notes`.

- [ ] **Step 1: LinkedIn.** Only a `linkedin-ex` card is asked with `--company-site`. When the reply is SAME TITLE, keep the card and add the note. The Easy Apply lane is unchanged.
- [ ] **Step 2: Remote boards.** Do the same. The filter on titles already in the queue must not drop the row when the matching queue row is `applied`. It still drops one that matches an open row.
- [ ] **Step 3: Count what is left out.** Both sweeps add `same title left out N` to their summary line, for jobs blocked by company and title alone.
- [ ] **Step 4: Agent sweeps and instructions.** State the same rule for company-site rows.
- [ ] **Step 5: Exercise.** Feed both filters a made-up list against the scratch ledger, with no network: one same-title external job is kept with the note, the same job in the Easy Apply lane is left out, and the count reads 1. Then typecheck.

### Task 3: The applier and the records

**Files:** Modify `process/instructions.md` (`### One pass` steps 1 and 2), `.claude/agents/applier.md`, `process/contracts.md` (apply JSON), `process/tools/ingest.ts` (the apply stage and `sent`).

**Interfaces:**
- Consumes: `check`, `reserve` and `record` with `--employer-no`, and `SAME_TITLE_NOTE`.
- Produces: an optional `employer_no` string in the apply JSON, and `ingest sent <id> --employer-no N`.

- [ ] **Step 1: One pass.** On a company-site row, step 1 adds `--company-site`. Step 2 becomes: read the number on the employer's page, run `check` with `--employer-no`, and stop as `already_applied` on exit 2. The search through old application folders stays, because most older rows have no number. A row with the note and no number on the page is `already_applied`.
- [ ] **Step 2: Reserve and record** pass the number, and the apply JSON carries it.
- [ ] **Step 3: Ingest.** When the only hit is company and title and the row carries the note, ingest records the opening with its `employer_no`. Without a number it reports a problem for that row and leaves it unchanged. `sent` does the same.
- [ ] **Step 4: Exercise** on the scratch ledger: an applied stage file with a new number adds a second ledger row, one without a number is reported, and an ordinary row behaves as today. Then typecheck.

### Task 4: Compare, then go live

**Files:** The live copies of every file above, and `my-sessions/ledger/applied.csv` through the engine only.

- [ ] **Step 1: Compare.** On copies of the ledger, ask the old and new check about each past application against all the others, and about each row in `prospects.csv`. List every answer that differs, with the reason.
- [ ] **Step 2: Find old numbers.** Read `my-applications/*/notes.md` and keep a number only where the folder clearly records it as its own. List the rest as blank. Find the numbers for the five cut links the same way.
- [ ] **Step 3: Show the candidate** both lists and wait for a yes.
- [ ] **Step 4: Go live** only when no hunt, applier or site script is running. Back up the ledger, apply the patch, run `ledger migrate`, then `dedupe set-number` for each approved number.
- [ ] **Step 5: Verify.** Typecheck, `validate`, and the first Task 1 case again on the live ledger with `check` only, which writes nothing.
