# Field-neutral engine: design

Status: awaiting approval. Branch: `funny-raman-6ded35`. Source: `docs/non-tech-candidate-audit.md`.

## Intent and why

The owner wants one engine they can reuse for candidates in other fields, a chartered accountant (CA) in India
being the example. Today the engine was tuned for one Python backend and AI engineer, and parts of that
candidate's taste sit in engine code and documents. The owner's own profile must keep behaving exactly as it
does now. The change is where the values live, not what they are.

## Goals

1. A candidate in another field gets meaningful scores, queue order, filters and lanes by editing only their
   profile (`my-profile/`).
2. The owner's current behaviour is kept, as values in their profile, and each piece stays swappable.
3. The engine and its documents name no field-specific wording. This includes the forward-deployed words, which
   the owner asked to move into the profile too.
4. Anything that is a stated preference of one candidate (not an engine rule) becomes a config key.

## Non-goals

- The resume stays LaTeX on Overleaf at exactly two pages. No `[resume]` table.
- The Learn course content stays tech. Only its grader prompt and its visibility become settings.
- No rename of the ledger columns (`fd_30`, `ai_25`, `reach_20`, `level_15`, `stack_10`), so existing ledgers keep
  validating. Only their labels and rubric text become settings. This is my call.
- No locale work (INR, USD, IST). A CA in India keeps those.
- No tests. Typecheck is the only check (`CLAUDE.md`, "No tests").

## Anti-goals

- The owner's scores, filters, lanes or dashboard changing silently after the migration.
- Any private value in a committed file. Migrated values go to `my-profile/`, which is gitignored.
- A neutral engine that only works once a profile is migrated by hand with no way to tell. `engine.ts preflight`
  must say which keys are unset.

## Approaches considered

- **A. Neutral engine, values in the profile (chosen).** Engine defaults derive from `targets` and
  `search.primary`, and field-specific filters default to off. The owner's values go into `my-profile/inputs.toml`,
  `profile.md` and a new notes file. Trade-off: the owner's profile must be migrated once.
- **B. Today's text as engine defaults.** No profile edit, but the engine keeps forward-deployed words and one
  candidate's filters. Rejected by the owner.
- **C. Rename the ledger columns to neutral names.** Cleaner, but breaks existing ledgers and the validator's
  header check. Deferred.

## The design

One branch, one commit per piece, in this order. Each piece keeps the engine's own documents pointing at config
keys, not wording.

1. **R1 filters and switches.** Add `[targets] discipline` and a `[hard_filters]` table: `avoid_in_jd`, `reject_gig_work`,
   `reject_drives`, `reject_relocation`, `languages_ok`, `reject_part_time`, `junior_title_words`, plus
   `pay_below_floor = "drop" | "hold"`. The engine default is the original behaviour (`hold`, filters off). The owner's profile
   sets `pay_below_floor = "drop"` and the SOC 2, fine-tuning, drive and relocation rules. `instructions.md` R1, `li-score.ts`,
   `ingest.ts` and `runners/*.md` read the key instead of fixed wording. The decision-row-2 text from the 12-09 merge becomes
   "per `hard_filters.pay_below_floor`".
2. **Hirist switch.** Add `[hirist] script = false`. Off means the 11-27 state: `hirist.ts` is not run, and the applier
   works the lane in the pinned Chrome. On means the script flow from the Naukri branch: `hunt-sweep`, `hunt <id>`, the
   `.playwright/hirist` profile, the `hirist.com` host handling, the screening-form hand-back, the exact-title check and the
   session-state save. `instructions.md`, `CLAUDE.md` rule 7 and `runners/hirist.md` describe both, keyed on the setting. The
   lane itself is still switched by `search.live_sources`. The owner's profile sets `script = false`.
3. **Scoring and ranking.** Add `[scores.parts]` (label, one-sentence rubric for each of the five slots; maxima stay
   30/25/20/15/10), `[prelim]` (title phrase lists for the core and domain parts, seniority and manager words, aggregators,
   penalty words) and `[search]` (`generic_title_words`, `adjacent_terms`, `adjacent_roles`, `company_noise_words`,
   `title_aliases`, `on_phrase` overrides). Empty lists fall back to "title contains a target title". `profile.md` gets a
   `## Scoring rubric` section that R1 and the matcher prompt read. `format.ts` and `board.ts` read the labels from config.
4. **Lane notes.** The keyword-specific quirks in `runners/linkedin.md` (AI Architect, Sales/Solutions/Customer Engineer, Member of
   Technical Staff, the prelim-gap list) move to `my-profile/lane-notes.md`. Runners keep site mechanics only and say "read
   `lane-notes.md` if present".
5. **Dashboard.** Add `[dashboard] areas` (Learn, Projects, Notebook on or off) and `[learn] interviewer` (the grader's one-line
   description, default neutral). The Rail and Today hide areas that are off. Campaigns shows only cards whose lane is in
   `search.live_sources` or `prospect.live_lanes`. `drops.ts` loses the three one-person terms.
6. **Example profile and docs.** `my-profile.example/` gets the new tables with neutral placeholders, and the doc-only wording
   fixes from the audit (items 12, 27–30, 33, 35). `engine.ts preflight` lists unset keys that the field needs.

## Migration of the owner's profile

The owner's `my-profile/` lives in the main checkout (`/Users/sahilgupta/work/jobhunt-autopilot/my-profile`), not in this
worktree. The migration writes the current values there: `inputs.toml` (new tables), `profile.md` (rubric), `lane-notes.md`.
I show the diff before saving, and the owner's behaviour is checked with `engine.ts config`, `preflight` and the typecheck.

## Left to the builder

Exact key names beyond those listed, the order of tables in `inputs.toml`, how `preflight` words its warnings, and the
small refactors needed to read the new keys in `li-score.ts`, `prelim.ts`, `li-harvest.ts` and the dashboard.

## Calls I made (check these)

- Column names stay (above).
- Engine default for `pay_below_floor` is `hold` (the original), and the owner's profile sets `drop`.
- `hirist.script` defaults to off in the example profile and is off for the owner.
- Any other stated preference found while doing piece 1 gets a key in the same table.
- The Naukri-branch merge (`dc8fdf1`) is already in. Its account-wall decision (held, shown as Pair applications) stands.
  Its leftover master code for the old `account` status stays for now and is not part of this work.
