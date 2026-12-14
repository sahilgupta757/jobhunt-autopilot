# Hunt throughput Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every role a hunt keeps is scored in that hunt; auto-apply goes through a posting-age cutoff, then the score rule.

**Architecture:** Two optional budget keys in `process/constants.ts`; `li-harvest.ts` caps the rows it keeps to what the run can read; `ingest age` retires open rows past the posting cutoff. The candidate's numbers and `prospect.linkedin_run_times` go in `my-profile/inputs.toml`, and the scheduled task prompts change.

**Tech Stack:** Node 25 TypeScript (type-stripping), no dependencies.

**Spec:** `docs/superpowers/specs/2026-12-14-hunt-throughput-design.md`

## Global Constraints

- No tests of any kind (CLAUDE.md). `npm run typecheck` is the check.
- The engine names nobody. Profile values live only in `my-profile/inputs.toml`.
- Numbers: `extract = 80`, `triage = 80`, `apply = 20`, `find = 80`, `apply_posted_within_days = 7`.
- New keys are optional with those defaults (`find` 80, `apply_posted_within_days` 7), so an older profile loads.
- Every added doc line carries an authority tag; the candidate's numbers are `stated 2026-12-14`.

## Review Focus

1. A row with an empty or unparsable `posted_at` is never aged out by the posting cutoff.
2. An invite row (`C.INVITE_SOURCE`), an `override=yes` row and a held row are never touched by the posting cutoff.
3. The harvest cap is shared fairly: one query with many hits cannot take every slot from the queries after it.
4. A query whose rows have no `posted_at` still gets its turn in the cap.
5. `validate` accepts a skipped scored row carrying the posting-cutoff note even if `match_floor` is later raised.

---

### Task 1: Budget keys

**Files:** Modify `process/constants.ts`, `my-profile.example/inputs.toml`

- [ ] Add `['budgets', 'find', 'int']` and `['budgets', 'apply_posted_within_days', 'int']` to SCHEMA; in `load()` default them to 80 and 7 when missing, as `junior_max_years` is defaulted.
- [ ] Add `readonly find: number` and `readonly apply_posted_within_days: number` to the cfg type and fill them from `b`.
- [ ] Add `export const POSTED_AGED_NOTE = 'posting older than the apply cutoff'` beside `AGED_NOTE`.
- [ ] Example inputs: set `extract`/`triage` 80, `apply` 20, add `find` and `apply_posted_within_days` with comments, and set the `linkedin_run_times` comment to say it must list the scheduled LinkedIn runs.

### Task 2: Harvest keeps only what the run can read

**Files:** Modify `process/tools/li-harvest.ts`

- [ ] After the `known` drop, cap the non-dropped `keep` rows to `cfg.find` (Ruling: this branch has no view share): take rows round-robin across `_q` in query order, each query's rows newest `posted_at` first; remove the rest from `keep` and count them in a new `over_cap` field of the lane summary.
- [ ] Print `over cap <n>` on the `LH-SWEEP` line when non-zero.

### Task 3: Posting cutoff in `ingest age`

**Files:** Modify `process/tools/ingest.ts`, `process/tools/validate.ts`

- [ ] In `age()`, for a row at `new`, `extracted`, `scored` or `ready`, not an invite, not override: when `posted_at` parses and is more than `cfg.apply_posted_within_days` days old, set `skipped` with note `${C.POSTED_AGED_NOTE}, <n> days` (count it as `posted`). Runs before the `stale_days` rule.
- [ ] Print `age: <n> open row(s) posted more than <d> days ago set to skipped`; list ids under `--dry-run`.
- [ ] `validate`: accept `C.POSTED_AGED_NOTE` beside `posting closed` in the skipped-at-floor check.

### Task 4: Docs

**Files:** Modify `process/instructions.md`, `process/runners/linkedin.md`, `process/contracts.md` if it lists `age` notes

- [ ] 3a-1 budget paragraph: budgets are 80/80/20 by default in the example; every kept row is meant to be scored in its hunt.
- [ ] R9 share paragraph and runner: the harvest keeps at most min(`budgets.find`, the view share), split across queries; `linkedin_run_times` must list the scheduled LinkedIn runs.
- [ ] Stale paragraph: the posting cutoff.

### Task 5: Candidate's settings and schedules (not committed)

- [ ] `my-profile/inputs.toml` in the main checkout: the five numbers, tagged `stated 2026-12-14`.
- [ ] Scheduled tasks: the three hunt prompts wait up to an hour (check every 10 minutes) when a session is open; the Easy Apply runs add `--remote-boards` (Ruling: Naukri 40 + boards 60 would overflow 80).

### Task 6: Verify and commit

- [ ] `npm run typecheck` passes; `node process/engine.ts ingest age --dry-run` in the main checkout prints the new line; `node process/engine.ts preflight` exits 0.
- [ ] Commit with a before/after note.
