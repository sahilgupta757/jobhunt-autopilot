# Runner: Naukri search

<!-- Runner for source and lane `naukri_search`. Read by the sweep-source, matcher and applier agents. -->

## What it is

The `naukri_search` lane finds roles by searching Naukri's job listings with the `[search]` terms and applies with Naukri's own Apply on the job page. Its rows carry `source` `naukri_search`, id prefix `NS` and `channel` `direct`. It is not the recruiter invite lane. The invites lane `naukri` runs first, and this lane follows it. `/hunt --naukri` runs both. `stated` 2026-12-02, `/hunt --naukri` `ours` 2026-12-13

A search row has no score exemption. It meets the R1 decision table and the same floors as any other role, and it is never declined with Not interested, which is an invite's answer. The LinkedIn security cooldown does not touch this lane. `stated` 2026-12-02

Like Easy Apply, a search row needs match at or above `scores.ns_match_floor` to be `scored`. Under it, the matcher writes `skipped` with the reason `HELD: naukri search floor, outreach works it`, and ingest refuses a `scored` decision. /retro does not list these rows, and `/outreach --roles` may take them. `stated` 2026-12-13

The lane is live when `naukri_search` is in `search.live_sources`. Its caps are in the optional `[naukri_search]` table of `inputs.toml`, and a key left out takes the default below. `ours` 2026-12-13

| Key | Default | What it caps |
|---|---|---|
| `max_rows_per_run` | 40 | rows the sweep keeps in one run, newest first |
| `min_rows_per_run` | 5 | the rotation also runs when the primaries return fewer than twice this many jobs, because about half survive the filters |
| `max_queries_per_run` | 8 | searches in one run: the primaries first, then the rotation when fewer than 10, or twice `min_rows_per_run`, fresh jobs came back, then page 2 of each term while still short. GUESS: page 2 is `<words>-jobs-2` `ours` 2026-12-13 |
| `posted_within_days` | 3 | the freshness cut. The search asks Naukri for the nearest age it offers (1, 3, 7, 15 or 30, rounded up), and the sweep then drops every job whose `createdDate` is older, before any other check or page read |
| `locations` | `[]` | city names for the location filter. Empty means all of India. |

A job whose title names a `skip_title_words` entry and no `skip_title_unless` entry, both in `[naukri_search]`, is dropped before its job page is read and counted as `title_skipped`, and the filter is off when `skip_title_words` is absent or empty. `stated` 2026-12-28

## Access

The lane shares the candidate's Naukri sign-in in `.playwright/naukri`, the same profile `naukri.ts` uses for invites. `node process/tools/naukri.ts login` signs the candidate in once, by hand. A login page, an OTP or a CAPTCHA ends the lane with a `blocked` finding, records `session sweep naukri_search status=failed reason="login wall"`, and the other lanes carry on. Never enter a password or an OTP. `stated` 2026-12-02

An applier that meets the same wall presses nothing and types nothing. It writes outcome `held` with the first reason `ACCOUNT: Naukri session lapsed` and files one `blocked` finding, as `process/runners/naukri.md` says under Access. `ours` 2026-12-13

## Harvest

In a hunt, `node process/tools/naukri.ts search-sweep --session <S>` works this lane, and the agent steps below are the fallback when it prints `NS-SWEEP fallback`. `ours` 2026-12-13

1. For each query, open `https://www.naukri.com/<term as a slug>-jobs?k=<term>&jobAge=<days>`. With `locations` set, the path ends `-jobs-in-<first city>` and `&l=<cities, comma separated>` is added. GUESS: the location form is the site's usual one and is unconfirmed. `ours` 2026-12-13
2. The Next.js results page shows cards with no links in the markup. Read the `/jobapi/v3/search` responses instead, and build each row's link and job id from them: `jobId`, `jdURL`, `title`, `companyName`, `placeholders` (experience, salary, location), `createdDate`, `companyApplyJob` and `footerPlaceholderLabel`. `artefact` 2026-12-02
3. The `link` is `https://www.naukri.com/job-listings-<slug>-<job id>` with the query string stripped, because the search adds tracking parameters that differ on every search. `dedupe` keys the opening by the job id. `ours` 2026-12-13
4. Skip a job whose `companyApplyJob` is true: it applies on the company site, and the sweep counts it as `offsite`. Skip a job whose link is already in the ledger. `ours` 2026-12-13
5. Run `node process/engine.ts dedupe check "<company>" "<role>" "<link>"` on each job. Exit 2 means the opening is spent, so leave the row out. `stated` 2026-12-02
6. Open the job page and read the JD. A closed posting, an "Apply on company site" button or a page with no JD text leaves the row out of this sweep. `ours` 2026-12-13
7. Write the full JD, exactly as read, to `my-sessions/ledger/roles/naukri-search-<job id>.jd.md`, with `<!-- source: <link>, read <date> -->` on its first line. `ours` 2026-12-13
8. Write the sweep row with `source` `naukri_search`, `channel` `direct`, the company, the title, the location, the pay band as Naukri shows it (empty for "Not disclosed") and `salary_period` `year`. Put the experience band in `notes`, and `company may be a staffing firm` when the poster's name reads like one. Set `posted_at` from `createdDate`, or from the age label, as R2 says. Set `drop_reason` only for a hard filter in R1. When no company is shown, use `Client not named (Naukri)`. `ours` 2026-12-13

The script prints one line, `NS-SWEEP ok <kept>`, `NS-SWEEP security`, `NS-SWEEP signed-out` or `NS-SWEEP fallback <reason>`, and writes its counts to `<S>/.nk/search-sweep/naukri-search-sweep-summary.json`. `node process/tools/naukri.ts search-sweep --out <dir>` runs the same read with no session, for a check. `ours` 2026-12-13

## JD reading

The matcher reads the JD from `my-sessions/ledger/roles/naukri-search-<job id>.jd.md`, where the job id is the trailing number of the row's link, and copies it to the row's own JD file. If the file is missing, it opens the row's link in the pinned Chrome and reads the page text. The JD sits in an element whose class contains `_jd__`. `artefact` 2026-12-02 A poster's name on a Naukri job page may be a staffing firm rather than the employer. When the JD names the employer, use that and say so in `notes`. `ours` 2026-12-13

## Money rule

This is the money rule that rows 2 and 5 of the R1 decision table cite for a `naukri_search` row. It is the Hirist money rule, word for word, with the same floor `pay.naukri_invite_floor_inr_lakh`: compare the top of the band with `node process/engine.ts pay below invite <top>`, drop on `below` with the reason `pay band below floor`, and score normally when no band is shown. Read `## Money rule` in `process/runners/hirist.md`. The matcher never prints the floor. `ours` 2026-12-13

## Apply

In a hunt, `node process/tools/naukri.ts search <id> --session <S> --go-ahead "<go_ahead, verbatim>"` presses Apply first, and the agent steps below are the fallback when it prints `NK-RESULT fallback`. `search` is the same command as `hunt`, which reads the row's source. It presses only a row whose triage decision is `scored` and whose status is `scored` or `ready`. It prints the same `NK-RESULT` and `NK-OFF` tokens as the invites, and only one Naukri script runs at a time, across both Naukri lanes. `ours` 2026-12-13

1. Run `node process/engine.ts dedupe check "<company>" "<role>" "<link>"`. Exit 2 means outcome `already_applied`, and you click nothing. A `RESERVED` line means outcome `held` with a first reason that starts `STOPPED:`.
2. Open the row's link. A closed posting is outcome `failed` with `closed: true` and the notes `posting no longer on Naukri`. A page that already shows Applied is outcome `already_applied`.
3. The Apply control is a sticky bottom `<button>` reading "Quick apply", or "Apply" on the classic page, and it renders only after a scroll. Its text runs into a hidden "Applied" span, so its name is not exactly "Quick apply", and a plain-text match hits a non-clickable label by the title. `artefact` 2026-12-02
4. Read the JD for an email ask, as `## Email asks` in `process/runners/naukri.md` says.
5. Reserve the opening with `dedupe reserve ... --channel direct --source naukri_search` and press Apply. Success shows as the Applied span moving to `translate-y-0`, since Quick apply gives no toast the script can rely on. `artefact` 2026-12-02 Straight after it, run `dedupe record ... --channel direct --source naukri_search --role-file <role_file>` and write outcome `applied`.
6. A questions panel is a form. Fill it only when every answer comes from `faq.md` or `profile.md`, as the invite lane does. A pay question takes its figure only through `engine.ts pay value`. Otherwise close it without submitting, run `dedupe unreserve`, and hold the row with every question quoted verbatim.
7. "Apply on company site", or a redirect to another host, makes the row an external application. The applier opens that link and applies in the same hunt, as R6 says for any external form, and holds it only for an account wall, a CAPTCHA or a question it cannot answer. `stated` 2026-12-02

Naukri sends the resume stored on the candidate's Naukri profile, as it does for an invite. The applier says so in the outcome notes: `Naukri sent its stored resume, not <resume_file>`. `ours` 2026-12-13

## Known quirks

- The cards have no links, so read the search responses and not the page markup. `artefact` 2026-12-02
- Quick apply gives no toast the script can rely on. Read the Applied span's `translate-y-0` class. `artefact` 2026-12-02
- A role whose JD or apply chat asks the candidate to attend a walk-in or in-person drive is never applied to. The matcher drops it with a reason starting `DROP: in-person drive`. An applier that meets the ask after the press, in the JD or a chat panel, answers No or Skip, files no email, and reports it. `stated` 2026-12-02
- GUESS: the freshness filter is the `jobAge` query parameter with the values 1, 3, 7, 15 and 30. `ours` 2026-12-13
- The apply chat can ask `Please upload your resume`. Press `I will do it later`, since the Naukri profile already holds a resume. On one form two uploads failed and this button completed the application. `artefact` 2026-12-24, F-83
- Some postings hold only the section headings (`Role & responsibilities`, `Preferred candidate profile`, `Perks and benefits`) with no body text, in the staged JD and on the live page. `search-sweep` counts such a page as without JD and leaves it out, and a matcher that still meets one skips the row as having no JD. `artefact` 2026-12-29, F-95

## Open findings

None yet.
