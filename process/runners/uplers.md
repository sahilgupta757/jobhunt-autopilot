# Runner: Uplers

<!-- Runner for source and lane `uplers`. Live from 2 December 2026, in `search.live_sources` and wired into the engine. `stated` 2026-12-02. Read by the sweep-source, matcher and applier agents. -->

## What it is

Uplers (`platform.uplers.com`) is an Indian talent platform. Its recruiters post roles for client companies, and the candidate applies with the profile Uplers holds. The `uplers` lane would search the job listings with the `[search]` terms and apply with the Apply Now button. Its rows would carry `source` `uplers` and `channel` `direct`. `ours` 2026-12-02

A row must clear the same match bar as any other role. The LinkedIn security cooldown does not touch this lane. Many Uplers roles are also posted on LinkedIn, so `dedupe check` runs on every row. `ours` 2026-12-02

The lane is live from 2 December 2026. It is in `search.live_sources` in `inputs.toml` and wired into the engine. `stated` 2026-12-02

## Access

The run uses the candidate's pinned Chrome, which is already signed in to `platform.uplers.com`. The signed-in pages are under `/talent/`. An avatar menu at the top right holds Profile, a second account item, notification settings, Get help and Log out. `artefact` 2026-12-02

A sign-in page, an OTP prompt or a CAPTCHA ends the lane. The sweep writes no rows, records `session sweep uplers status=failed reason="login wall"`, and files a `blocked` finding with `stage` `sweep`, `id` `-`, the `reason` and an `action_for_candidate` that tells the candidate to sign in to Uplers in the pinned Chrome themselves. Never enter a password, an OTP or a Google sign-in. `ours` 2026-12-02

## Profile (one page)

The whole candidate profile is one page, `https://platform.uplers.com/talent/manage-preferences`, titled "Manage your career preferences". Every field marked with an asterisk is required. The fields are:

1. Resume, one PDF. The avatar menu on the file offers View, Download and Upload new resume. The hidden file input takes a file through the browser tool's upload call. Uplers renames the stored file to a random name such as `<Full Name> CV <hex>.pdf`, so check the "Last updated on" date, not the file name. `artefact` 2026-12-02
2. LinkedIn profile URL.
3. Years and months of experience, two number boxes.
4. Current job function, a grouped dropdown of 54 options with no free text. It includes Backend Development, Engineering Management, ML Engineer, AI Engineer and Functional / Technical Consulting.
5. Notice period, a dropdown, and a required radio: "Are you currently serving notice period?" with Yes, No and Not applicable.
6. Current salary and expected salary, each in lakh rupees a year, with an optional "Add breakdown" on the current one. Fill them only through `engine.ts pay value`, as rule 8 says.
7. Current location, a single select.
8. Preferred location, a multi-select with type-ahead. Each city option loads after a short wait, such as "Pune (Maharashtra)".
9. Preferred method of working, a dropdown. Job search preference, a dropdown. Preferred mode of work, a single select of Full Time, Part Time, Contract and Freelance.

There is no skills, education or work-history section, and no photo is needed. Saving shows "Preferences Updated Successfully". A page with unsaved changes blocks navigation with a "Leave site?" dialog. The edit bar at the foot offers Discard and Save Preferences. `artefact` 2026-12-02

## Harvest

1. Open your own tab at `https://platform.uplers.com/talent/all-opportunities?search=<words joined by +>`. The list shows "Showing N Result" and holds one card per job. The search matches title and skills. A phrase with no match shows "No matching jobs found" and then lists best-match jobs below it. Those best-match cards are not results, so skip them. `artefact` 2026-12-02
2. Filters are Onsite, Hybrid and Remote toggles, then Posted Date, Location, Experience, Salary Range, Team Size, Role and Skills. A "Within 1 week" tag marks a recent card. `artefact` 2026-12-02
3. The job id is in the address once a card is open: `...?activeJob=<id>&search=...`. Ids look like `HR251126152110`, where the digits after `HR` appear to encode a date. The row `link` is `https://platform.uplers.com/talent/all-opportunities?activeJob=<id>`. `artefact` 2026-12-02
4. A card holds the title, the company line, the experience band, the work mode with city, and skill tags. The company line is often a description such as "A Series A funded California based Software Development Company", because Uplers hides the employer name. Use `Client not named (Uplers)` for the company unless the JD text names it. The JD body may name the employer in its "About us" block. `artefact` 2026-12-02
5. The open job shows a header strip: experience band, pay (often "Confidential"), work mode and city, "Full Time Permanent position", and working hours in IST. Pay is sometimes a figure such as "INR 25-30 Lacs per annum". `artefact` 2026-12-02
6. Run `node process/engine.ts dedupe check "<company>" "<role>" "<link>"` on each card. Exit 2 means leave the row out.
7. Write the sweep row with `source` `uplers`, `channel` `direct`, and the band as the page shows it. Put the experience band in `notes`. Set `drop_reason` only for a hard filter in R1.

## JD reading

The matcher opens the row's link and reads the page text. After the title strip come "Must Have Skills Required", "Good To Have Skills" and the description. Below it come "Job Posted By", which names a recruiter and a shared Uplers mailbox, then "Similar Jobs" and "About The Company". Ignore the recruiter's name and never copy it into a row. Similar Jobs is not part of the JD. `artefact` 2026-12-02

A closed job shows a banner: "This job may be outdated or closed", and its button changes from Apply Now to a plain Apply with an external-link icon, beside "Run HAPPPY Agent". Treat that as closed. `artefact` 2026-12-02

## Apply

Proven once, on 2 December 2026, on one real application. The lane is live from 2 December 2026. `stated` 2026-12-02

Apply Now sends the application from a side drawer. It is a single step with no review page, no screening test and no second confirmation. The application carries the resume stored on the Uplers profile. The drawer offers an Upload New Resume button, and the applier never uses it. `artefact` 2026-12-02

1. Run `node process/engine.ts dedupe check`. Exit 2 means `already_applied`, and nothing is pressed. A `RESERVED` line means `held` with a first reason that starts `STOPPED:`.
2. Open `https://platform.uplers.com/talent/all-opportunities?activeJob=<id>`. A sign-in wall ends the lane as Access says. A closed banner means outcome `failed` with `closed: true`. A card already tagged "Application Under Review" with "Applied <date>" above its title means the role is applied: write `already_applied`.
3. Check Applied Jobs (`/talent/my-opportunities`) when the card shows no tag. If the role is listed, write `already_applied`.
4. Run `dedupe reserve`, then press the page's `button.primaryBtn.applyBtn` with the text "Apply Now" (its id ends `+singleOppAppyBtn`). Use `find` for "Apply Now button" and click the ref. A hidden second button named "Apply" is the closed-job button, so ignore it. `artefact` 2026-12-02
5. A `dialog` opens from the right, titled "Apply to <title> at <company description> - <mode>". It holds pre-filled fields, all read from the profile and all editable here, and one submit button "Apply Now" at the foot of the drawer. `artefact` 2026-12-02
6. The fields, in order, with their input names: Your resume (file, shows the stored name and "Last updated on"); Total years of experience, two boxes `total_experience` (years, months); LinkedIn Profile `linkedin_id`; Current CTC (INR) `current_ctc`; Expected CTC (INR) `expected_ctc`; Current location `current_location`; Preferred location `preferred_location` (multi-select); Current notice period `joining_period`; "Are you currently serving notice period?" radio `serving_notice_perio...` (Yes, No, Not applicable); Preferred mode of work `preferred_modes`. `artefact` 2026-12-02
7. Two radios were empty and required, and they are the screening questions. They vary by job and appear only when the job needs them:
   - "This position is hybrid, and requires you to travel to their office location in <city>, are you okay with it?" Yes or No, input name `hybrid_required_to_t...`. Answer from the relocation and commute rows of `faq.md`.
   - "Are you open to work in '<hours> IST' shift for this job?" Yes or No, input names `talent_shift_yes` and `talent_shift_no`. Answer from the shift row of `faq.md`.
   Click the radio by its screen position, since the radios carry no distinct label. Read the `checked` state of the inputs through JavaScript before submitting. A job may carry other questions, so read the whole drawer each time. `artefact` 2026-12-02
8. The drawer's experience boxes can hold a stale figure that differs from the profile page. Set both boxes from `faq.md` before submitting. The edit applies to that application only and does not change the stored profile. `artefact` 2026-12-02
9. Press the drawer's "Apply Now" (`button[type=submit]`) once. A paper-plane animation plays for about 5 seconds. Then the drawer title becomes "Applied to <title> ..." with a tick, and the body reads "Application Submitted Successfully" and "Your application for <title> has been successfully submitted." `artefact` 2026-12-02
10. Close the drawer. The job page now shows a green banner: "Congratulations! Your application has been successfully received. If your profile matches our requirements, one of the recruiter will reach out to you for further evaluation or we'll notify you." The job's card in the left list gains a green "Application Under Review" tag and "Applied <date>" above the title. That tag is the applied state. `artefact` 2026-12-02
11. Straight after the success text, run `dedupe record`. If the drawer shows a validation error or no success text, run `dedupe unreserve` with what the page showed, and hold the row.
12. Say plainly in the outcome notes that Uplers sent its stored resume, not the row's `resume_file`, and which screening answers were given.

A question the bank cannot answer holds the row: close the drawer with its X, unreserve, and quote each question verbatim in an `answer_gap` finding. Never press Save or the thumbs-down on a job. Never press anything marked HAPPPY. `artefact` 2026-12-02

## Known quirks

- Navigating away from the profile page with unsaved changes raises a browser "Leave site?" dialog. Save first. `artefact` 2026-12-02
- `https://platform.uplers.com/talent/applied-jobs` is a 404. The working path is `/talent/my-opportunities`, reached from the Applied Jobs link. `artefact` 2026-12-02
- The `get_page_text` tool returned almost nothing on the profile page and job list. `read_page` and a JavaScript read of `document.body.innerText` both work. `artefact` 2026-12-02
- The page loads a skeleton for a few seconds before the list appears. Wait 3 to 4 seconds. `artefact` 2026-12-02
- A banner promotes the HAPPPY agent at `happpyagent.ai`, a paid referral service that Uplers is moving its job search to. It is an upsell. Never sign up, pay or press it. `artefact` 2026-12-02
- The profile page held an old salary pair from 2025 that the new filling replaced. Re-read both pay fields against `engine.ts pay value` whenever the profile is touched. `ours` 2026-12-02
- The profile page can show a stale years-of-experience pair, such as 12 years 7 months, even after it was saved lower. Re-read both boxes at the start of each run and save the figure from `faq.md` on the profile page itself, then reload to confirm it kept. `artefact` 2026-12-02
- The job function list is a closed taxonomy, so a target title can have no exact option. Pick the nearest one, as `P/lane-notes.md` says for this candidate. `artefact` 2026-12-02
- Submitting shows a full-screen dimmed paper-plane animation for several seconds. Wait for the success text before reading the page. `artefact` 2026-12-02
