# Abroad hunt: country portals and a sponsor check

Asked for by the candidate in chat on 2026-12-28. They picked "Portals plus sponsors" from three options the same day.
Status: waiting for the candidate's approval.

## Why

`/hunt --abroad` searches LinkedIn and Naukri. Most of what it finds does not say whether the employer sponsors a visa, and
Naukri has almost no roles abroad. The aim is more roles where an employer will really sponsor someone hired from India.
The repo serves more than one candidate, so nothing about a person, a profession, a country or a language may sit in the engine.

## Goals

1. The abroad hunt also reads country job portals that a script may read with no browser and no login.
2. Every role abroad shows whether its employer is on an official sponsor list, where a country publishes one.
3. A role that asks for a language is judged against the level the candidate has, not against a list of names.
4. A candidate in another field gets their own countries, titles, portals and languages by editing their profile only.

Non-goals: working out visa eligibility; portals that need an account, block scripts or forbid reading; following chosen employers'
job boards (a later project, seeded from what this one finds); MyCareersFuture in the first version, because its own
FAQ says applying needs Singpass and is open to Singapore citizens and permanent residents only; a new source for the United Arab Emirates, because none was found.

Anti-goals: reading a site whose rules say no; treating "not on the list" as "will not sponsor"; claiming a language level
or a study plan the candidate has not stated.

## Approaches considered

- A. Sponsor check only. Small, but finds no new role and does nothing for Japan.
- **B. Country portals plus the sponsor check (picked).** New roles with a sponsorship signal. Three new readers to maintain.
- C. Follow chosen employers' own job boards. Freshest, but someone must build and keep the company list. Later, seeded from B.

## Facts checked on 2026-12-28

| Portal | Countries | Fields | How it is read | Applying | Bot rules |
|---|---|---|---|---|---|
| Japan Dev | Japan | tech | sitemap (285 jobs, each with a last-changed date), then each job page's `__NUXT_DATA__` | `application_url`, usually the employer's own form; sometimes empty | open |
| Relocate.me | 117 jobs: UK, Germany, Netherlands, Japan 17+, UAE 6+ and others | tech | `sitemap-jobs.xml` with last-changed dates, then each page's `JobPosting` JSON | outward link on some pages, a sign-in on others | job pages allowed, for Claude's bots by name too |
| Arbeitnow | mostly Germany and the Netherlands | all | JSON, `job-board-api?visa_sponsorship=true&page=N`, about 250 rows a page | redirects to the employer's form | open; asks for a link back and light use |
| MyCareersFuture | Singapore | all | JSON API with category and salary | needs Singpass, and only citizens and permanent residents may apply (its FAQ, read in search 2026-12-28) | website open; API rules not read |

Japan Dev marks each job with `candidate_location` (anywhere, or Japan only), `sponsors_visas` (yes or no) and
`japanese_level_enum` (not required, conversational, business, fluent). 149 of 285 take applicants from anywhere, and 14 of those ask
for conversational Japanese. 38 jobs changed in the last 7 days and 108 in the last 30.
Arbeitnow's visa flag is unreliable: most flagged jobs never mention a visa, and some refuse one.

Sponsor lists: the UK publishes a CSV (142,521 rows; its address changes, so it is read from the publication page), and the
Netherlands an HTML table (about 13,000 organisations). Ireland, Germany, Japan and the UAE have no list we found. New Zealand and
Australia have no download we could confirm.

## Design

### 1. A new lane, `country_boards`

- Source and lane `country_boards`, id prefix `CB`, channel `external_ats`, runner `process/runners/country-boards.md`. It is live when
  it is in `search.live_sources`, like every lane. It works only in an `--abroad` run.
- `engine.ts country-boards sweep [--dry-run]` reads the portals the profile names, filters, and stages one sweep file plus one JD per
  kept row. It opens no browser. `engine.ts country-boards list` prints each portal the engine can read, with its countries and
  whether it is tech only or covers all fields.
- Each portal is one small reader in the engine that returns the same job shape: company, role, link, apply link, country, location,
  posted date, description, language needs, sponsors (yes, no or unknown), pay band. The shared text, date, duplicate and pacing code of
  the remote boards lane is reused, not copied.
- The first version reads Japan Dev, Relocate.me and Arbeitnow. MyCareersFuture can be added as a fourth reader later.
- Order in an abroad run: LinkedIn, then Naukri, then the portals. Each search waits for the one before it, so a role found twice keeps its
  LinkedIn copy. Scoring of the rows already found goes on meanwhile.
- A portal that fails prints one line, is noted in the run and never stops the others. A job page is read once and its result is
  remembered, so a daily run reads only new or changed jobs.

### 2. What is kept

Filters use only structured fields and the title. Everything else is the scorer's to judge from the JD.

1. The country is one the profile's `[abroad]` table names.
2. The title matches a search term from the profile.
3. The posting is new or changed within `country_boards.posted_within_days` (30). These portals keep roles open for months, so the
   7-day rule that skips old open rows counts from the day the hunt found the row for this lane. So a role has two cutoffs: at most 30 days since
   it was posted or changed when first found, then at most 7 days waiting to be applied to.
4. The portal says applicants from abroad are accepted, where it has that field.
5. The portal says it does not sponsor: dropped, unless the role is remote from anywhere.
   Rules 4 and 5, and the sponsor check in part 4, are skipped for a country in `abroad.work_rights`, a new list of the countries where the
   candidate may work without sponsorship. It is empty by default.
6. The language level is above the candidate's `apply_up_to`: dropped.
7. Already in the ledger, or already found by LinkedIn or Naukri: the first copy stays.

### 3. Languages, for every lane

The profile gets one entry per language:

```toml
[languages.English]
level = "fluent"
apply_up_to = "fluent"

[languages.Japanese]
level = "basic"            # what the candidate has
apply_up_to = "conversational"   # the highest a role may ask for
say = "<the exact words a form gets>"
```

One scale serves every language: `basic` (JLPT N5, N4; CEFR A1, A2), `conversational` (N3; B1), `business` (N2; B2, C1),
`fluent` (N1; C2, native). A role that needs a language not listed, or a level above `apply_up_to`, is dropped. A level at or below
`level` passes and raises nothing by itself. A level between the two passes, and the role file names the gap.
Two readings are fixed, because adverts are often vague. "Japanese required" with no level means `business`, unless the advert offers
language lessons or learning support. With that support it means `conversational`, so the candidate applies. `stated` 2026-12-28 An advert that
names business level or above is still skipped, with or without lessons. A JD written mainly in another
language means `business` in that language.

`[languages]` replaces the line "makes another language a hard requirement" in R1 for every lane. Naukri invites stay exempt, as they are from the
other hard filters. No code reads `hard_filters.languages_ok` today, so the key is removed and a profile without `[languages]` is told to add it.

The LinkedIn harvest keeps a title check, because it saves a job view, but it reads `[languages]`: it skips a title in the script of a language, or
naming a level such as N2, only when that is above `apply_up_to`. A title that names N3 would now pass for a candidate who takes N3. The software-only title pattern there moves to
`abroad.adjacent_titles` in the profile.

### 4. The sponsor check, for every abroad row

- `engine.ts sponsors refresh` downloads the UK and Dutch lists into the ledger folder when the copy is older than 7 days. An abroad run
  calls it once. A failed download keeps the old copy and says so.
- `engine.ts sponsors check --country <name> --company <name>` prints `listed as <name on the list>`, `not found` or `no list`.
  It compares whole names after removing legal endings such as Ltd and B.V., and never guesses from part of a name. The UK check counts
  only the Skilled Worker route.
- Scoring reach for a role abroad becomes: 20 when the JD or portal says it sponsors or helps with relocation; 17 when it is silent and
  the employer is `listed`; 14 when it is silent otherwise, as today. `not found` never lowers a score, because a firm may be listed under
  another legal name. A JD that refuses sponsorship is still dropped, even when the employer is listed.
- The role file and the dashboard's role view show the result in one line.

### 5. Scoring and applying

- The text scorer that handles LinkedIn rows also takes `country_boards` rows, because each has a saved JD.
- A new `scores.cb_match_floor`, 60 here, skips a row under it with a `HELD:` reason, as the Naukri search floor does.
- Money works as it does for LinkedIn rows today: only a yearly band in US dollars is compared with the floor. A band in another currency is shown
  in the role file and never drops the role.
- The applier follows `external-ats.md` from the apply link. A row whose portal gives no apply link, or wants an account, is held with
  that reason. Nothing signs up to a portal.

### 6. Settings and other candidates

```toml
[country_boards]
portals = []               # from `engine.ts country-boards list`
terms = []                 # title words, such as "backend" or "accountant"
max_rows_per_run = 40
max_requests_per_run = 80
posted_within_days = 30
```

- `my-profile.example/` carries every new table empty or commented, with one line on each key. An empty `portals` turns the lane off.
- `/profile` build mode gains one area, asked only when the candidate wants roles abroad: countries in order, languages and levels with
  the certificate as it may be written, and portals, offered from the list that fits their countries and field.
- The build also fills in the current candidate's live profile from what they have stated, and adds the lane to `search.live_sources`. Words the
  candidate has not said are asked for and never made up.
- `validate` rejects an unknown portal, an unknown level and an `apply_up_to` below `level`.

### 7. Visa routes, as a note and not as logic

`my-profile/visa-routes.md` (optional) holds the routes found for this candidate, each with its official link, the date it was read and
what is still unconfirmed. Nothing in the engine reads it. It is there for the candidate and for `/retro`.

### 8. Where it shows

A tenth campaign, Country portals, in the Applications group. `CLAUDE.md`, `process/instructions.md`, `process/contracts.md`, the hunt
skill and the `daily-abroad-hunt` task's description are brought in line.

## Constraints

No tests are added, as `CLAUDE.md` says. Each part is checked with `npm run typecheck`, `validate` and a `--dry-run` against the live
portals, then one real abroad run. At most one request every 2 seconds to a portal, with the private reader's user agent.

## Calls made while writing this, for the candidate to check

1. MyCareersFuture is left out, because the candidate cannot apply on it.
2. "Japanese required" with no level is skipped unless the employer supports learning Japanese. Settled with the candidate 2026-12-28.
3. A role on the sponsor list gets 17 of 20 for reach, between "says it sponsors" (20) and "says nothing" (14).
4. Portal roles need a match of 60 or more, and may be up to 30 days old when first found.

## Found while planning

Relocate.me asks for an account to apply on some jobs, so those rows are held with that reason. Arbeitnow gives a city and no country, so the engine keeps a
list of large cities by country, and a role whose place it cannot tell is left out and counted.

## Left to the builder

File layout, how page results are remembered, and the exact normalising of company names.
