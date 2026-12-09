# Field-neutral engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every field-specific and candidate-specific rule out of the engine into profile settings, so a profile for another field (a CA) runs with no engine edits and the owner's behaviour is unchanged.

**Architecture:** `process/constants.ts` gains one optional-key reader and a typed block per new `inputs.toml` table. Engine code, engine documents and prompts read those keys. Engine defaults are neutral. The owner's values move into `my-profile/` in the last task. The dashboard gets an allowlisted slice of the profile through the existing Vite plugin.

**Tech Stack:** Node 25 running TypeScript directly, `smol-toml`, Vite and React. `npm run typecheck` is the only automated check.

**Spec:** `docs/superpowers/specs/2026-12-09-field-neutral-engine-design.md` (approved). Background: `docs/non-tech-candidate-audit.md`.

## Global Constraints

- No tests of any kind may be added. Verification is `npm run typecheck` and the engine commands named in each task (`CLAUDE.md`, "No tests").
- The engine names nobody. Nothing in `process/`, `.claude/` or `CLAUDE.md` may carry one candidate's wording. The owner's values go only into `my-profile/` (gitignored).
- The ledger column names `fd_30`, `ai_25`, `reach_20`, `level_15`, `stack_10` stay. Their maxima stay 30, 25, 20, 15 and 10.
- The resume stays LaTeX on Overleaf at exactly two pages. Do not touch R11 or the profile skill's resume steps.
- Every new `inputs.toml` key is optional with a neutral default, so an older profile still loads. A key is read through the one reader in Task 1.
- Private pay figures never reach the browser bundle. The Vite plugin emits an allowlist and nothing else.
- Commit once per task, message ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Do not push. `personal/sahil` stays local.
- Edits to `my-profile/` happen only in Task 7, after the owner has seen the diff.

## Review Focus

1. **An old profile with none of the new tables.** It must load, `engine.ts config` must print neutral defaults, and nothing may throw. Pinned in Task 1 step 4.
2. **`pay_below_floor = "hold"` versus `"drop"`.** Hold must write `skipped` with a `HELD:` reason that ingest accepts. Drop must write `dropped`. Pinned in Task 2 step 4.
3. **`hirist.script = false` and `hirist.ts hunt` called anyway.** It must print `HR-OFF` and a fallback result and press nothing. Pinned in Task 3 step 3.
4. **Empty `[prelim]` and `[scores.parts]`.** Prelim must fall back to the target titles, and a title with regex characters (such as `C++` or `Ind AS (India)`) must not break the pattern. Pinned in Task 4 step 4.
5. **Pay in the browser bundle.** The Vite allowlist must not emit any `[pay]` key. Pinned in Task 6 step 4.

---

### Task 1: Config plumbing and example tables

**Files:**
- Modify: `process/constants.ts` (SCHEMA area near line 180, `Config` interface near line 340, `cfg()` near line 395, the config printout near line 655)
- Modify: `my-profile.example/inputs.toml`

**Interfaces:**
- Produces: `export function optional<T>(path: string, key: string, kind: Kind, fallback: T): T`. `path` is a dotted table path such as `hard_filters` or `scores.parts.fd_30`. It reads `load()`'s parsed data, returns `fallback` when the table or key is missing, and fails with the same message format as `load()` when the value has the wrong kind.
- Produces on `Config` (all readonly):
  - `discipline: string`
  - `hard_filters: { avoid_in_jd: readonly string[]; reject_gig_work: boolean; reject_drives: boolean; reject_relocation: boolean; languages_ok: readonly string[]; reject_part_time: boolean; junior_title_words: readonly string[]; pay_below_floor: 'drop' | 'hold' }`
  - `hirist: { script: boolean }`
  - `score_parts: Record<'fd_30' | 'ai_25' | 'reach_20' | 'level_15' | 'stack_10', { label: string; rubric: string }>`
  - `prelim: { core_strong: readonly string[]; core_medium: readonly string[]; core_weak: readonly string[]; domain_strong: readonly string[]; domain_weak: readonly string[]; senior_words: readonly string[]; manager_words: readonly string[]; aggregators: readonly string[]; penalty_words: readonly string[] }`
  - `search_extra: { generic_title_words: readonly string[]; adjacent_terms: readonly string[]; adjacent_roles: readonly string[]; company_noise_words: readonly string[]; title_aliases: Record<string, string>; on_phrase: Record<string, string>; waas_extra_lanes: readonly string[] }`
  - `dashboard: { areas: readonly string[] }` and `learn: { interviewer: string }`
- Defaults: `discipline ''`; `reject_gig_work`, `reject_drives`, `reject_relocation` false; `languages_ok []` (empty turns the filter off); `reject_part_time` true; `junior_title_words ['intern','trainee','fresher']`; `pay_below_floor 'hold'`; `hirist.script false`; part labels `Core fit`, `Domain fit`, `Reach`, `Level`, `Tools` with rubric `''`; all prelim, search_extra lists empty and maps `{}`; `dashboard.areas ['learn','projects','notebook']`; `learn.interviewer 'a senior interviewer for the role the candidate is targeting'`.

- [ ] **Step 1:** Implement `optional` in `process/constants.ts`, reusing `kindOk`, `KIND_NAME` and `fail`. Add a `'strmap'` kind (table of strings) for `title_aliases` and `on_phrase`.
- [ ] **Step 2:** Extend `Config` and `cfg()` with the fields above, built only through `optional`. `pay_below_floor` outside `drop`/`hold` fails with `key hard_filters.pay_below_floor must be "drop" or "hold"`.
- [ ] **Step 3:** Add the new tables to `my-profile.example/inputs.toml` with the neutral defaults above and one comment line per key saying what it does. Mark the lists `# set me` where an empty list is not useful.
- [ ] **Step 4:** Make `engine.ts config` print the new blocks (the matcher prompt copies this output). Run `npm run typecheck` (expect no errors). Create a throwaway `my-profile/` in the worktree by copying `my-profile.example/` and setting the required keys to any valid values, run `node process/engine.ts config` (expect the neutral defaults in the output and exit 0), then delete the folder. Repeat with every new table deleted from the copied `inputs.toml` (expect the same output, exit 0).
- [ ] **Step 5:** Commit: `Config: optional field and filter tables with neutral defaults`.

### Task 2: R1 hard filters and `pay_below_floor`

**Files:**
- Modify: `process/instructions.md` (R1 Hard filters near line 556, decision table row 2, "Naukri invites" list near line 631), `process/tools/li-score.ts:215`, `process/tools/li-harvest.ts:190` and `:459`, `src/data/drops.ts:34`
- Modify: `process/runners/hirist.md:49-50`, `linkedin.md:192-195`, `remote-boards.md:26-31`, `workatastartup.md:124-126` (the money-rule wording only)

**Interfaces:**
- Consumes: `cfg().discipline`, `cfg().hard_filters` from Task 1.
- Produces: R1 text that names each key. Decision row 2 reads "`dropped` when `hard_filters.pay_below_floor` is `drop`, otherwise `skipped` with the reason `HELD: pay band below floor`".

- [ ] **Step 1:** Rewrite the R1 Hard filters list so each candidate-specific bullet becomes one conditional line keyed on its setting: discipline (`targets.discipline`), gig work, drives, relocation, languages, part-time, `avoid_in_jd` phrases (quoted JD line required, same as a deal-breaker), junior words. Remove every wording that names SOC 2, ISO 27001, fine-tuning, LLMs, India relocation, walk-in drives or "contract work is wanted". Keep the generic ones (closed posting, staffing pipeline advert, hidden client).
- [ ] **Step 2:** In `li-score.ts` replace the fixed row-2 branch with `cfg().hard_filters.pay_below_floor`: `drop` keeps today's `dropped` and reason `pay band below floor, band …`; `hold` sets `decision = 'skipped'` and reason `HELD: pay band below floor, band …`. Replace the module's `JUNIOR` constant in `li-harvest.ts` with a regex built from `cfg().hard_filters.junior_title_words` (escape each word). In `drops.ts` replace `not engineer` with `not .* role`. Update the four runners' money-rule wording to "row 2, per `hard_filters.pay_below_floor`".
- [ ] **Step 3:** Run `npm run typecheck` (expect no errors). Run `grep -rniE "SOC 2|ISO 27001|small language|walk-in|outside India" process .claude CLAUDE.md` (expect no matches outside quoted examples you deliberately keep, and none in rules).
- [ ] **Step 4:** With the throwaway profile from Task 1, run `node process/engine.ts ingest --dry-run` on a hand-written triage stage file for one row twice: once with `pay_below_floor = "hold"` and decision `skipped`, reason `HELD: pay band below floor, band USD 10-20`; once with `"drop"` and decision `dropped`, reason `pay band below floor, band USD 10-20`. Expect both to ingest without a validation error. Delete the stage files and the throwaway profile.
- [ ] **Step 5:** Commit: `R1: candidate rules and pay-below-floor become hard_filters settings`.

### Task 3: Hirist script switch

**Files:**
- Modify: `process/tools/hirist.ts` (the `hunt`, `hunt-sweep` and `login` entry points near lines 590-620), `process/instructions.md` (step 2 near line 153, step 3c-3 near line 398), `process/runners/hirist.md` (line 34), `CLAUDE.md` (standing rule 7, the lanes line)

**Interfaces:**
- Consumes: `cfg().hirist.script`.
- Produces: with `hirist.script = false`, `hirist.ts hunt-sweep` and `hirist.ts hunt <id>` print `HR-OFF hirist.script is off in inputs.toml` plus, for `hunt`, `HR-RESULT fallback <id> hirist.script is off`, write nothing and press nothing, and exit 0. `login` still works.

- [ ] **Step 1:** Add the guard at the top of the `hunt` and `hunt-sweep` handlers in `hirist.ts`, before the `OFF` file check.
- [ ] **Step 2:** Document both states. `instructions.md` step 2 and step 3c-3 and `runners/hirist.md` say: script off means the sweep agent and applier work Hirist in the pinned Chrome; script on means the parent runs `hirist.ts hunt-sweep` and `hirist.ts hunt` (restore those two steps from commit `2768c4c:process/instructions.md`, lines 153, 365-369, then apply the Naukri branch's host and screening-form notes). `CLAUDE.md` rule 7 says `hirist.ts` drives `.playwright/hirist` only when `hirist.script` is true.
- [ ] **Step 3:** Run `npm run typecheck`. With the throwaway profile and `hirist.script = false`, run `node process/tools/hirist.ts hunt-sweep --session /nonexistent` (expect `HR-OFF hirist.script is off in inputs.toml`, exit 0, no Chrome launched).
- [ ] **Step 4:** Commit: `Hirist: the script is a setting, off by default`.

### Task 4: Scoring, ranking and search words

**Files:**
- Modify: `process/tools/prelim.ts:51-65` and `:96-119`, `process/tools/li-harvest.ts:173-188`, `process/tools/dedupe.ts:26-28` and `:67`, `process/tools/li-score.ts:18-19`, `:56-61`, `process/instructions.md` (Prelim and Match tables near lines 463-493), `src/components/format.ts:39`, `src/data/board.ts:14`
- Modify: `my-profile.example/profile.md` (new `## Scoring rubric` section)

**Interfaces:**
- Consumes: `cfg().prelim`, `cfg().search_extra`, `cfg().score_parts`.
- Produces: `prelim.ts` builds its patterns from the lists with the existing `matcher(tokens)` helper (word-bounded, escaped). When all five core and domain lists are empty, the core part scores `PRELIM_WEIGHTS.fd` for a title containing any of `targets_primary`, `targets_secondary` or `equivalent_titles`, and the domain part scores 0. Seniority and manager patterns come from `senior_words` and `manager_words`, falling back to the current word lists when empty (they are field-neutral). `li-harvest.ts` reads `generic_title_words` (falling back to today's set), `adjacent_terms` and `adjacent_roles` (empty disables the adjacent tranche) and `on_phrase[keyword]` (a regex source, compiled case-insensitively, failing with `search.on_phrase "<keyword>" is not a valid regular expression`). `dedupe.ts` appends `company_noise_words` to its noise pattern and applies `title_aliases`. The two prompt and dashboard sites read labels and rubric text from `score_parts`.

- [ ] **Step 1:** Rewrite `prelim.ts` per the interface. Remove the `FD_*`, `AI_*`, `AGGREGATOR` and `PRESALES` literals. Keep the point values (`40/16/10/6`, `30/18`, `-8`, `-10`) as the weights of the strong, medium, weak and penalty tiers.
- [ ] **Step 2:** Apply the same config reads in `li-harvest.ts` and `dedupe.ts`. Delete the special case for a named keyword in `onPhrase`.
- [ ] **Step 3:** In `li-score.ts` build `PARTS` from the five fixed keys and maxima, and build the `OUTSPEC` and `why` text from `score_parts` labels. In `instructions.md` R1 replace the five part descriptions with "score each part against its paragraph under `## Scoring rubric` in `P/profile.md`, labelled by `scores.parts.<key>.label`". Add the `## Scoring rubric` section to the example profile, one placeholder paragraph per part. Make `format.ts` and `board.ts` read the labels and maxima from the profile config added in Task 6 (use the neutral defaults until then, and wire them in Task 6 step 3).
- [ ] **Step 4:** Run `npm run typecheck`. With the throwaway profile (all new lists empty, `targets.primary = ["Chartered Accountant"]`), run `node process/engine.ts prelim '{"role":"Senior Chartered Accountant","company":"Acme","location":"Mumbai"}'` (expect `fd_40` equal to 40 and no crash). Set `core_strong = ["C++", "Ind AS (India)"]` and run it with role `Ind AS (India) Lead` (expect `fd_40` 40, no regex error).
- [ ] **Step 5:** Commit: `Scoring and ranking read their words and labels from the profile`.

### Task 5: Lane notes and wording

**Files:**
- Modify: `process/runners/linkedin.md` (lines 79-81, 448-453, 467, 494, 508-517), `process/runners/workatastartup.md:38`, `my-profile.example/profile.md:11`, `my-profile.example/work-portfolio.md:19`, `my-profile.example/reply-rules.md:15-17`, `process/tools/ea-apply.ts:758-763`, `process/instructions.md:2011`, `.claude/skills/setup/SKILL.md` (areas 5c and 6 only to say they apply when that lane or Overleaf is in use)
- Create: `my-profile.example/lane-notes.md`

**Interfaces:**
- Produces: `lane-notes.md`, an optional profile file with one `## <lane>` section per lane. Runners say "read the lane's section of `P/lane-notes.md` if the file exists" in their Known quirks. The engine reads nothing from it.

- [ ] **Step 1:** Move the keyword-specific quirks and the prelim-gap list out of `linkedin.md` into the example `lane-notes.md` as generic placeholders (the owner's real text is moved in Task 7). Leave site mechanics in the runner.
- [ ] **Step 2:** Reword the examples named in the files list to neutral ones: `<role> hiring`, `Links: <LinkedIn and any other profile>`, `Tools and standards`, "Leave out tools and process steps", and a non-code sample question in the `ea-apply.ts` self-test. In `workatastartup.md:38` change the two always-added lane phrases to `search.waas_extra_lanes` (add that key in Task 1's `search_extra` block as `waas_extra_lanes: readonly string[]`, default empty).
- [ ] **Step 3:** Run `npm run typecheck`. Run `grep -rniE "forward.?deploy|\bFDE\b|AI Architect|Member of Technical Staff" process .claude CLAUDE.md my-profile.example` (expect no matches except the dated quirk lines now in `lane-notes.md`).
- [ ] **Step 4:** Commit: `Lane quirks move to the profile and examples go neutral`.

### Task 6: Dashboard follows the profile

**Files:**
- Modify: `vite.config.ts` (the `stripPrivatePay` plugin), `src/components/Rail.tsx` (lines 14-46), `src/components/Today.tsx`, `src/App.tsx` (lines 29-30, 299-305), `src/data/campaigns.ts`, `src/components/Campaigns.tsx:157`, `src/components/format.ts:39`, `src/data/board.ts:14`, `server/learn/grade.ts:30`
- Create: `src/data/profileConfig.ts`

**Interfaces:**
- Produces: `export interface ProfileConfig { areas: readonly string[]; interviewer: string; liveSources: readonly string[]; liveLanes: readonly string[]; parts: Record<string, { label: string; max: number }> }` and `export const profileConfig: ProfileConfig` in `src/data/profileConfig.ts`, parsed with `smol-toml` from the plugin's output text, with the same neutral defaults as Task 1 when keys are missing.
- The Vite plugin keeps its current first line (`invites_per_week = N`) and appends only the lines of: `[dashboard] areas`, `[learn] interviewer`, `[scores.parts.*] label`, `search.live_sources`, `prospect.live_lanes`, re-serialised from the parsed TOML. It never emits any other key, and never any `[pay]` key.
- `grade.ts` builds its first sentence from `C.cfg().learn.interviewer` instead of the literal.

- [ ] **Step 1:** Extend the plugin and write `profileConfig.ts`.
- [ ] **Step 2:** Rail: hide `learn`, `projects`, `notebook` items whose key is not in `profileConfig.areas`; App: do not mount a hidden area's route and send a bare `/` to Today; Today: hide the Learn row when `learn` is off.
- [ ] **Step 3:** Campaigns: filter the eight cards to those whose lane is in `liveSources` or `liveLanes` (map lane ids to card keys with the existing `LANE` table at `Campaigns.tsx:157`). Wire `format.ts` `SCORE_LABELS` and `board.ts` `COMPONENTS` to `profileConfig.parts` (maxima stay 30/25/20/15/10).
- [ ] **Step 4:** Run `npm run typecheck`. Run `npx vite build` and `grep -c "inr_lakh\|usd_year\|usd_hour" dist/assets/*.js` (expect 0 for each file, or `my-phone`/`dist` removed afterwards). Delete the build output.
- [ ] **Step 5:** Commit: `Dashboard follows the profile's areas, lanes and part labels`.

### Task 7: Owner's profile migration and final checks

**Files:**
- Modify (outside the worktree, after the owner has seen the diff): `/Users/sahilgupta/work/jobhunt-autopilot/my-profile/inputs.toml`, `profile.md`
- Create: `/Users/sahilgupta/work/jobhunt-autopilot/my-profile/lane-notes.md`
- Modify: `process/tools/status.ts` (preflight)

**Interfaces:**
- Consumes: everything above. `engine.ts preflight` prints one `Unset:` line listing field keys still at their empty default (`targets.discipline`, `prelim.core_strong`, `scores.parts.*.rubric`, `hard_filters.avoid_in_jd`).

- [ ] **Step 1:** Add the `Unset:` line to preflight in `status.ts`.
- [ ] **Step 2:** Prepare, without saving, the owner's values: the five part labels and rubric paragraphs, the prelim lists (forward-deployed, customer, solutions, delivery, implementation, field and professional-services engineer or architect, member of technical staff, AI words), `search_extra` lists, `discipline = "engineering"`, `hard_filters` (the SOC 2, ISO 27001, threat-modelling, fine-tuning, open-source-LLM and small-language-model phrases; `reject_gig_work`, `reject_drives`, `reject_relocation` true; `languages_ok = ["english"]`; `pay_below_floor = "drop"`), `hirist.script = false`, `dashboard.areas`, `learn.interviewer`, and the keyword quirks now removed from `linkedin.md` for `lane-notes.md`. Read the values from the pre-change text with `git show d1a2f65:process/instructions.md`, `git show d1a2f65:process/tools/prelim.ts`, `git show d1a2f65:process/tools/li-harvest.ts` and `git show d1a2f65:process/runners/linkedin.md`, so nothing is retyped from memory.
- [ ] **Step 3:** Show the owner the diff of `my-profile/` and wait for a yes. Then save.
- [ ] **Step 4:** Run `npm run typecheck`, `node process/engine.ts config` and `node process/engine.ts preflight` against the real profile (symlink `my-profile` into the worktree for the run and remove the link afterwards). Expect: exit 0, `Unset:` empty, and the owner's lane line unchanged. Run `node process/engine.ts prelim '{"role":"Forward Deployed Engineer","company":"Acme","location":"Remote, India"}'` on this branch and on `d1a2f65` (expect the same `fd_40`, `ai_30`, `reach_20`, `level_10` values).
- [ ] **Step 5:** Commit the preflight change: `Preflight lists unset field settings`. Report the branch state to the owner, with the open item that the old `account` status code from master is still in the tree.
