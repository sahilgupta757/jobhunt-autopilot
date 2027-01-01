<!-- Runner for source and lane country_boards. Read by the matcher and applier agents. The harvest is an engine command, so no sweep agent reads it. -->
# Country portals

## What it is

Job portals of one country or region, read for `/hunt --abroad` after LinkedIn and Naukri. `stated` 2026-12-28 `node process/engine.ts country-boards list` prints
each portal the engine can read, with its countries and whether it is tech only or covers all fields. `country_boards.portals` in `inputs.toml` names the ones this
candidate uses. The countries are those of `[abroad]`. Two entries are not portals but one employer's own job list, Agoda and LINE MAN Wongnai, because no Thai portal allows
automated reading and covers the field as well. `stated` 2027-01-01 Another employer on Greenhouse or Breezy is one line in `PORTALS`.

## Access

Public pages and feeds, with no account and no login. The engine waits two seconds between requests and never opens a browser. The applier opens the apply link
in the pinned Chrome. Arbeitnow asks for light use and a link back. This tool is private to one candidate and republishes nothing. `artefact` 2026-12-28

Never add a portal whose robots.txt or terms forbid automated reading, that blocks scripts, or that needs a login. Checked on 2026-12-28 and left out for that:
TokyoDev, Daijob, CareerCross, GaijinPot, Bayt, GulfTalent, Seek, StepStone, IrishJobs, Wellfound and the Getro boards. MyCareersFuture in Singapore is readable,
but only citizens and permanent residents may apply on it. `artefact` 2026-12-28

## Harvest

`node process/engine.ts --session <S> country-boards sweep`, run by the parent in step 2. It keeps a job when all of this holds: its country is in `[abroad]`; its title
matches `country_boards.terms`; it was posted or changed within `country_boards.posted_within_days`; the portal does not say that it refuses applicants from abroad or a
visa; and the language it needs, or is written in, is within `[languages]`. The two sponsorship rules are skipped for a country in `abroad.work_rights` and for work that is
remote from anywhere. It stages each JD at `my-sessions/ledger/roles/cboard-<hash>.jd.md`. A `PORTAL FAILED` line stops that portal alone. A judged job is not read again
until it changes or a setting does. `ours` 2026-12-28

## JD reading

`process/tools/li-score.ts` scores the row from the saved JD, as it does LinkedIn rows, and the matcher agent takes a row it hands back. The head of the JD holds
what the portal says as fields: visa sponsorship, applicants from abroad, language levels and the apply link. The advert's own words win over a field when they disagree.

## Money rule

The LinkedIn runner's money rule. Only a yearly band in US dollars is compared. A band in another currency goes in the role file and never drops the row.

## Apply

The applier follows `external-ats.md` from the `apply link:` in the row's notes, which is usually the employer's own form. Check the company and the title on that form first.

1. `no apply link on the portal`: open the posting and use what it offers, in this order. A form on the page that needs no account is filled like any form. An address to write to is an
   email ask, held with an `email` finding as R6 says. When Apply needs an account and the pinned Chrome is already signed in to the portal, apply there. `stated` 2026-12-28
2. When it is not signed in, look for the same opening on the employer's own careers page and apply there. If it is not there, hold the row with the reason `ACCOUNT: <portal> asks for an
   account to apply`, which the candidate settles by signing up once.
3. The candidate makes the accounts. Never make one, and never sign in to one.
4. "How did you hear about this job?" gets the portal's name from the row's `batch`. A `batch` that ends in `careers` is the employer's own list, so the answer is the company's website.
5. A language question gets the words in `languages.<name>.say`, and the answer bank's rows on languages.

## Known quirks

- Japan Dev keeps each job's fields in a flat list inside `__NUXT_DATA__`, where a field holds the index of its value. `sponsors_visas` and `candidate_location` are filled on every job seen. `artefact` 2026-12-28
- Japan Dev lists jobs posted up to two years ago. The change date in its sitemap is the one that says a job is still looked after. `artefact` 2026-12-28
- Relocate.me sends some Apply buttons to its own `/user/apply/<job number>`, and others straight to the employer. A signed-in page that says `Fill out 60% of your profile to apply` cannot be applied to yet: hold the row with the reason `ACCOUNT: Relocate.me profile is under 60 per cent`. `artefact` 2026-12-28
- A Japan Dev job with no apply link is applied to on Japan Dev, signed in. APPLY NOW opens a form at `<job url>/apply` and sends nothing. Name, email, the profile's resume, country, Japanese level and experience are filled in. Leave the job alerts box unticked. The message to the Company is not marked required, but Submit Application with it empty shows "Please enter a message" and sends nothing, so write one by R5, up to 1200 characters. The form has no terms box, no CAPTCHA and no requisition id. Steps: run `dedupe check`, open the form with APPLY NOW, write the message, reserve the row in the ledger before Submit Application, then submit. It is sent when the page returns to the job with "Thanks for applying" and "You applied to this job on <date> (JST)", and the job shows under Applied Jobs at `/user/profile?tab=applied`. `artefact` 2026-12-28 (F-215)
- Japan Dev shows "1 requirement not met" when the job asks for more Japanese than the profile states. It does not stop the application. Say the level truthfully in the message. `artefact` 2026-12-28
- One employer on Japan Dev starts with its own coding challenge, and takes the resume only after it is solved. That is the candidate's own work: hold the row as a candidate step with the link. `artefact` 2026-12-28
- Arbeitnow's `visa_sponsorship` flag is unreliable, so the engine reads the advert: it needs words that offer a visa or a move, and none that refuse. `artefact` 2026-12-28
- Arbeitnow gives a city and often no country. `process/lib/places.ts` holds the large cities. A place it does not know is left out and counted as `place unknown`. `artefact` 2026-12-28

- Agoda's list is its Greenhouse feed, read in one request with every advert in it. Its `Visa sponsored` field is filled on every job. `updated_at` moves for all jobs at once, so a job passes `posted_within_days` for as long as it is listed, and some were first posted over a year ago. `first_published` goes in `posted_at`. `artefact` 2027-01-01
- LINE MAN Wongnai's list is its Breezy feed, which has no advert text, so each job that fits costs one page. It gives a first posting date only, and a job older than `posted_within_days` is left out. Many jobs in it are for China or Korea. Apply is the same address with `/apply`. No form on it has been filled yet. `artefact` 2027-01-01
- JobsDB and WorkVenture in Thailand forbid automated reading, and thailand-dev.com blocks it. `artefact` 2026-12-31

## Open findings

None yet.
