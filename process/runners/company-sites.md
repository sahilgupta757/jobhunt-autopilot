# Runner: Company sites

## What it is

This runner is a planned stub. It would sweep employers' own careers pages for roles that never reach a job board. It has never run. `my-sessions/ledger/company-careers.csv` seeds it, with one row per employer. Its columns are `COMPANY_CAREERS_COLS` in `process/constants.ts`. Every `career_page` finding adds a row through `/retro`, and a root already present is skipped.

## Access

Greenhouse, Lever and Ashby boards are public, so a sweep should need no login. This is untested.

## Harvest

Not built. The intended sweep takes the rows of `my-sessions/ledger/company-careers.csv` where `sweepable` is `yes`. It lists each root's open roles through its vendor's board, using the URL tells in `process/runners/external-ats.md`. After `node process/engine.ts dedupe check`, it writes each role to the session's `.stage/sweep/` with `source` `career_page` and `channel` `direct`.

## JD reading

It has no recipe of its own. The matcher reads the description on the employer's board page.

## Apply

A `direct` row is applied to on the employer's own site, using the mechanics in `process/runners/external-ats.md`.

## Known quirks

- Infor: careers root `https://careers.infor.com`. The hunts named its ATS three ways (unknown, Lever, then Infor's own in-house form), so read the apply page before choosing a recipe. `artefact` 2026-12-16 (2026-12-14-LI-108)
- Harvey: careers on Ashby at `https://jobs.ashbyhq.com/harvey`. Use the Ashby quirks in `process/runners/external-ats.md`. `artefact` 2026-12-16 (2026-12-14-LI-012)
- HighLevel: careers on Lever at `https://jobs.lever.co/gohighlevel`. Use the Lever quirks in `process/runners/external-ats.md`. `artefact` 2026-12-16 (2026-12-14-LI-087)
- Inovalon: careers on Ashby at `https://jobs.ashbyhq.com/inovalon`. Use the Ashby quirks in `process/runners/external-ats.md`. `artefact` 2026-12-16 (2026-12-14-LI-102)
- Cornerstone OnDemand: careers on its own Cornerstone (csod) ATS at `https://cornerstone.csod.com/ux/ats/careersite/2/home?c=cornerstone`. `artefact` 2026-12-16 (2026-12-14-LI-103)
- Quorum Software: careers root `https://www.quorumsoftware.com/careers`, applied through Dynamics ATS (`portal.dynamicsats.com`). `artefact` 2026-12-16 (2026-12-10-LI-136)
- Accenture: Apply goes to myCareer (`mycareer.accenture.com`), which needs a candidate account. It accepts only one active application at a time. With one open it shows "we can consider only one application at a time" and asks for a withdrawal first, which can take up to 3 hours to show. So check for an active Accenture application before opening a second one. A myCareer sign-in can also bounce straight to `/logout`. Clicking Apply for this job again from the job page, then signing in on the tab it opens, held the session. `artefact` 2026-12-17 (2026-12-16-LI-015)

## Open findings

None yet.
