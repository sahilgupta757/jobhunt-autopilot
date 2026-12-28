# Abroad country portals and sponsor check: implementation plan

> **For agentic workers:** built natively with superpowers:executing-plans. The candidate said "Yes, build it" on 2026-12-28, so no second approval is asked.

**Goal:** `/hunt --abroad` also reads Japan Dev, Relocate.me and Arbeitnow, checks employers against the UK and Dutch sponsor lists, and judges language needs by level.

**Architecture:** One new lane, `country_boards`, harvested by an engine command with no browser. Each portal is a reader returning one shape. Languages and sponsor
lookup are small modules that the LinkedIn harvest, the text scorer and the agents all use. Everything about a person is in `my-profile/`.

**Spec:** `docs/superpowers/specs/2026-12-28-abroad-country-portals-design.md`

## Global constraints

- No tests, by `CLAUDE.md`. Each task is checked with `npm run typecheck`, `node process/engine.ts validate` and a dry run.
- One request every 2 seconds, the boards lane's user agent, no login, no browser.
- The engine names no person, employer of theirs or account.
- `not found` on a sponsor list never lowers a score.

## Review focus

1. A portal changes its page: one `PORTAL FAILED` line, the other portals still stage their rows.
2. A profile with no `[languages]`, `[country_boards]` or `work_rights`: every existing command still loads.
3. A company whose name is part of a listed name ("Tailor" and "Tailor Made Ltd"): `not found`.
4. A sponsor list that will not download: the old copy is used and its date is printed; with no copy the answer is `no list`.
5. The same role on two portals, or already found on LinkedIn: one row.

## Tasks

### 1. Settings and shared facts
Files: `process/lib/languages.ts` (new), `process/lib/places.ts` (new), `process/constants.ts`, `my-profile.example/inputs.toml`.
- `languages.ts`: `LEVELS = ['basic','conversational','business','fluent']`; `parseLanguages(t: unknown): Languages`; `allows(langs, name, level): boolean`;
  `mainLanguage(text): string` (English, Japanese, Chinese, Korean, German, Dutch, French or Spanish); `titleBlocked(title, langs): boolean`.
- `places.ts`: `countryOf(location): string` and `inCountry(location, country): boolean`, with the city words now in `naukri.ts`.
- `constants.ts`: source `country_boards`, prefix `CB`, runner file, `scores.cb_match_floor` (optional, 0), `CB_FLOOR_REASON`, `cfg().languages`,
  `cfg().country_boards`, `abroad.adjacent_titles` and `abroad.work_rights` (both optional). `config` prints the languages.

### 2. Sponsor lists
File: `process/tools/sponsors.ts` (new), `process/engine.ts`.
- `refresh(force, out)`, `lookup(country, company): { state: 'listed' | 'not found' | 'no list'; name?: string }`, commands `sponsors refresh [--force]` and `sponsors check --country C --company N`.
- Copies in `L/sponsors/<country>.tsv`, refreshed after 7 days. UK: the CSV named by the publication page's content API, Skilled Worker rows only, "T/A" names indexed too.

### 3. The portals
Files: `process/tools/country-boards.ts` (new), `process/tools/boards.ts` (export the shared helpers), `process/engine.ts`, `process/runners/country-boards.md` (new).
- `country-boards sweep [--dry-run]` and `country-boards list`. Judged pages are remembered in `L/country-boards-seen.json` by link, change date and a hash of the settings.
- Arbeitnow keeps a role only when its text offers a visa or relocation, and drops one that refuses.

### 4. Wiring
Files: `li-harvest.ts`, `li-score.ts`, `ingest.ts`, `findings.ts`, `outreach.ts`, `session.ts` where a lane is listed, `server/lanes.ts`, `server/held.ts`, `src/data/campaigns.ts`,
`src/components/format.ts`, `src/components/Campaigns.tsx`, `instructions.md`, `contracts.md`, `CLAUDE.md`, the hunt, setup and profile skills, `matcher.md`.
- `li-score.ts` takes `country_boards` rows and puts the sponsor line in the prompt and the role file for every abroad row.
- `ingest age` counts the 7-day wait of a `country_boards` row from `date_found`.

### 5. This candidate, then live
`my-profile/`: `[languages]`, `[country_boards]`, `live_sources`, `cb_match_floor = 60`, the rubric's `## Roles abroad`, `visa-routes.md`. Dry run, real sweep into a scratch ledger, review by a fresh agent, push.
