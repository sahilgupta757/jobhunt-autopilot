# Runner: Naukri search

<!-- Runner for source and lane `naukri_search`. Read by the sweep-source, matcher and applier agents. -->

## What it is

The `naukri_search` lane finds roles by searching Naukri with the `[search]` terms and applies with Quick apply. Its rows carry `source` `naukri_search`, id prefix `NS` and `channel` `direct`. It is not the recruiter invite lane. The invites lane `naukri` runs first, and this lane follows it. `stated` 2026-12-02

A search row has no score exemption. It must clear the same floors as any other role. The LinkedIn security cooldown does not touch it. `stated` 2026-12-02

## Access

The lane shares the candidate's Naukri sign-in in `.playwright/naukri`, the same profile `naukri.ts` uses for invites. `node process/tools/naukri.ts login` signs the candidate in once, by hand. A login page, an OTP or a CAPTCHA ends the lane with a `blocked` finding, and the other lanes carry on. Never enter a password or an OTP. `stated` 2026-12-02

## Harvest

`node process/tools/naukri.ts search-sweep --session <S>` runs the harvest. It writes sweep JSON with source `naukri_search` into the session's `.stage/sweep/`, as `hunt-sweep` does for invites. Run `dedupe check` on each row first. Exit 2 means the opening is spent. `stated` 2026-12-02

The Next.js results page shows cards with no links in the markup. The script reads the `/jobapi/v3/search` responses instead, and builds each row's link and job id from them. `artefact` 2026-12-02

## Apply

`node process/tools/naukri.ts search <id> --session <S> --go-ahead "<go_ahead, verbatim>"` presses Quick apply for one row. It prints the same `NK-RESULT` tokens as `hunt`, and a row it cannot finish is held with a reason. A Quick apply success shows as the Applied span moving to `translate-y-0`. A questions panel or a redirect to another host is a form, and the row is handed back as `fallback`. Only one Naukri applier runs at a time, across both Naukri lanes. `stated` 2026-12-02

## Known quirks

- The cards have no links, so read the search responses and not the page markup. `artefact` 2026-12-02
- Quick apply gives no toast the script can rely on. Read the Applied span's `translate-y-0` class. `artefact` 2026-12-02
- On a job page Quick apply is a sticky bottom `<button>` that renders only after a scroll. Its text is "Quick apply" plus a hidden "Applied" span, so its name is not exactly "Quick apply", and a plain-text match hits a non-clickable label by the title. `artefact` 2026-12-02

- Read the JD for an email ask before the press. Many Naukri JDs say to share named details (CTC, notice period, a CV) at an email address. Quick apply alone loses that opening. When the JD asks, file an `email` finding for /retro with the details filled from the profile, and still press Quick apply. When email is the only way to apply, file the finding and hold the row with `EMAIL: JD asks to apply by email`. `stated` 2026-12-02

- When the JD, or the page's Apply button, gives an external link (a company site or career page), the row is an external application. The applier opens that link and applies in the same hunt, as R6 says for any external form, and sends it to /retro only when the link meets an account wall, a CAPTCHA or a question it cannot answer. `stated` 2026-12-02
- When `hard_filters.reject_drives` is true, a role whose JD or apply chat asks the candidate to attend a walk-in or in-person drive to be interviewed is never applied to. The matcher drops it with a reason starting `DROP: in-person drive`. An applier that meets the ask after the press, in the JD or a chat panel, answers No or Skip, files no email, and reports it. `stated` 2026-12-02

## Open findings

None yet.
