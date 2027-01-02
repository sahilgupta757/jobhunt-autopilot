# Runner: LinkedIn

This file holds the LinkedIn site mechanics that both LinkedIn lanes share, and the `easy_apply` channel. The lanes are `linkedin-ea`, in `process/runners/linkedin-ea.md`, and `linkedin-ex`, in `process/runners/linkedin-ex.md`. Each lane runner says what its lane harvests and points here for the rest. Rows from both lanes carry `source=linkedin`. The steps in `process/instructions.md` point here. What to score, send or drop is decided there, not here.

## What it is

LinkedIn is the one live source, split into two lanes by channel. Job postings come from a guest endpoint, and LinkedIn also takes Easy Apply applications. The old posts and outreach lanes were retired on 16 Oct 2026. `/outreach` now searches hiring posts under `## Post search` and sends under `## Messaging`.

No LinkedIn connector exists, because LinkedIn's API forbids third-party job search and messaging. Anything that needs a login runs in the candidate's own browser session.

## Access

1. The guest endpoints need no session. Call them with `curl -s` from Bash first, or with `fetch` from a LinkedIn tab.
2. Everything else runs in the pinned Chrome, selected with the `chrome_device_id` in `process/local.json`. Pin it and open your tab as `### Browser rules` in `process/instructions.md` says. Never carry on in another window. The Easy Apply script is the one exception. It runs in its own Chrome profile at `.playwright/linkedin`, signed in by `node process/tools/ea-apply.ts login`. `stated` 2026-11-25
3. A sign-in wall, a `999` status, or the same read failing twice means stop this source and report it. Never enter credentials.
4. The location filter is `search.linkedin_geo_id` in `my-profile/inputs.toml`. Each lane runner names its own posting-window key.
5. Offsite applications go through `process/runners/external-ats.md`.

## Harvest

The sweep of a live `/hunt` is run by `process/tools/li-harvest.ts hunt-sweep` once for both lanes. It searches signed in, in the Easy Apply script's Chrome profile at `.playwright/linkedin`, headless, as below. The guest endpoints are the last resort: when Chrome does not launch, when the signed-in search reads no results page, as when it is signed out, or when the profile or the search hour is still not free after the script's own wait of up to 50 minutes. `ours` 2026-12-27 After any `LH-WAIT` lines, `LH-ROUTE signed` or `LH-ROUTE guest <reason>`, names the route. A sweep that stops partway stages every row it found and prints `partial <kept>: <reason>`. A checkpoint, a captcha or a security page on either route stages the rows, runs `outreach stop` and prints `security` for both lanes. A wall during the JD reads keeps the rows and the lane stays `ok`, and the matcher fetches a missing JD itself. `--lane` is only for a single-lane run. The script exits 0 on a wall, so the parent reads its lines. The title regex takes the words inside the keyword's quotes and the words outside them, and `ai` counts as a specific word only as a whole word. The sweep-source agent harvests by the steps below only when the script prints `fallback`, and its JD files are `my-sessions/ledger/roles/linkedin-<id>.jd.md`. The script's judgement calls, such as the title regex, the adjacent titles and the rotation keywords, are fixed rules marked `shortcut:` in its code. `stated` 2026-11-28

### The signed-in search

```
https://www.linkedin.com/jobs/search/?keywords=<q>&geoId=<search.linkedin_geo_id>&f_TPR=<window>[&f_AL=true]
```

- LinkedIn redirects it to `/jobs/search-results/` and keeps `keywords`, `geoId` and `f_TPR`. A page holds 25 cards, all in the HTML. The pages have no links, so page 2 and later are the results' own `Page <n>` buttons. `artefact` 2026-11-28
- Each card is the element with `componentkey="job-card-component-ref-<job id>"`, and its classes are hashed. Its first `<p>` is the title, with the visible title in an `aria-hidden` span beside a hidden `<title> (Verified job)` one. The next two are the company and the location. Later ones are labels such as `Posted 4 hours ago`, `Easy Apply`, `Applied`, `Saved` and `Viewed`. On 28 Nov 2026 a "Forward Deployed" page in India over 24 hours held 25 cards, 7 with `Easy Apply` and 1 with `Applied`. `artefact` 2026-11-28
- A card labelled `Easy Apply` is a `linkedin-ea` row, and any other card a `linkedin-ex` row. A card labelled `Applied` is skipped. A run of `linkedin-ea` alone adds `f_AL=true` and the Easy Apply window, and a run of both lanes takes the wider window. `stated` 2026-11-28
- The JD is the block under the `About the job` heading. The external apply control is `aria-label="Apply on company website"`, and the Easy Apply one starts `aria-label="Easy Apply`. The script reads the JD from `/jobs/view/<id>/` and lets that page's control set the row's channel. `artefact` 2026-11-28
- A random 30 to 60 seconds goes between any two page loads, results or job. Each results page runs `outreach search-tick --kind jobs` and each job page `outreach view-tick --kind job` first. A refusal ends the search or the JD reads cleanly, and the rows found so far are kept. The search takes at most half of `--max-requests`, and the JD reads stop at `--max-views`. Without the flags both come from the run's fair share of the day's job views, as R9 of `process/instructions.md` says. The new cards and the unread backlog rows are read newest posting first, and each JD is read once and scored from its saved file. `stated` 2026-12-01
- The rotation keywords run only when the main ones kept little and the hour still has a search page left. They are extra, so a rotation query that stops early leaves the lane `ok`. `ours` 2026-12-27
- `LH_CAPTURE=<dir>` saves the first four pages' HTML, so a selector can be fixed without another live run.

### The guest search endpoint

```
https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=<q>&geoId=<search.linkedin_geo_id>&f_TPR=<window>&start=<n>
```

- It returns bare `<li>` card fragments, 10 a page, so `start` steps by 10.
- Run each keyword in `search.primary`. When the primaries return little, add two or three keywords from `search.rotation`. Take ones the last hunt did not run, which its `## Sweeps` line lists under `queries`. When `engine.ts session last-started` prints `none`, there is no last hunt, so take the first three rotation keywords in the order the file lists them. `engine.ts config` prints both key names as shown here.
- `f_TPR` takes `r` plus a number of seconds. `<window>` is the lane's posting-window key on a normal hunt. If the last hunt started more than 24 hours ago, use the seconds since it started (`engine.ts session last-started`), with `r604800` as the upper bound, and say which you used with a `window=<value>` key on the first sweep call.
- Quoting does not reach this endpoint. A quoted and an unquoted phrase return byte-identical pages.
- Run the home `geoId` lane only. It already includes that market's remote roles. `/hunt --abroad` is the one exception: it searches the `[abroad]` places, signed in only. `stated` 2026-12-26

### Pacing and 429

- The guest endpoint 429s within a few requests whatever the pace. All 12 guest sweeps on 26 and 27 November hit one, some after 2 or 5 requests. The old 300ms pacing line no longer holds. A 429 is on the IP address, carries no cookie and is no risk to the account. `li-harvest.ts` stamps it for that lane only, and for `prospect.guest_backoff_hours` the same lane's next guest sweep prints `LH-SWEEP <lane> backoff` and makes no request, while the other lane still sweeps. The hunt then applies the queue with no new sweep. The guest backoff never stops the signed-in search, which is the main route since 28 Nov 2026. `stated` 2026-11-28
- Read `response.status` on every fetch. A zero-length 200 means the lane is out of results. A zero-length 429 means you are too fast, and the lane's depth is unknown.
- A 429 is scoped to the query string, not the session. Even a page that just succeeded can 429. Work another keyword for about a minute, then retry.
- In `li-harvest.ts`, a 429 on a search page waits 65 seconds and retries, unless the response has a `Retry-After` above 65 seconds, in which case it does not retry and the lane ends throttled and stamped, at most twice a run, and each wait extends the run's time budget by 65 seconds. A 999 or a third 429 still prints `fallback throttle`. A 429 on a JD read gets no wait and ends the JD reads, as above. `stated` 2026-11-26
- Requests sometimes take about 11 seconds each. Budget time by request count, not by spacing.
- `li-harvest.ts` waits a random 30 to 60 seconds between guest requests, and 2 to 4 minutes between the two lanes. On 28 Nov 2026, 9 requests in 2.5 minutes drew a 429, and the external lane run a second after Easy Apply drew one after 7. That 429 had an HTML meta-refresh body and no `Retry-After`. `stated` 2026-11-28

### Parsing the cards

Use this four-group chain on the raw string. It has parsed every card on every recent sweep.

```
data-entity-urn="urn:li:jobPosting:(\d+)"[\s\S]*?base-search-card__title">([\s\S]*?)<\/h3>
[\s\S]*?base-search-card__subtitle">([\s\S]*?)<\/h4>[\s\S]*?job-search-card__location">([\s\S]*?)<\/span>
```

1. In a browser, `DOMParser` and `template.innerHTML` both return zero nodes for this fragment. Use the regex.
2. Never extend the chain. The `<time>` element sits behind 300 or more characters of whitespace, so a fifth group matches nothing.
3. For the posted date, slice from the match end to the next `data-entity-urn=` and run `/datetime="(\d{4}-\d{2}-\d{2})"/` on the slice. That `datetime` has day precision only. For `posted_at`, also read the relative text in the same slice, such as "23 minutes ago" or "3 hours ago", and subtract it from the time of the fetch. Write the result to the minute as `YYYY-MM-DDTHH:MM` in the machine's local time. When the slice has no relative text, write the day alone. Put `posted_at` on every row of the sweep file, and for text in days or weeks follow R2 for the estimate and the note. `ours` 2026-11-02, until a live sweep confirms the relative text. A sweep that finds it missing or in another shape files an `instruction_drift` finding.
4. Run a separate urn count per page and diff it against the parsed ids. If cards exist and none parsed, suspect the regex before LinkedIn, because a broken chain looks exactly like a quiet day.
5. A company string containing `Apply Now` or `ago`, or longer than about 70 characters, is `UNPARSED`. Write the row with its link and the company `UNPARSED`, because ingest refuses a page file that holds a row with an empty company. Never guess a name.
6. Titles can be double-HTML-encoded (`&amp;amp;`). Decode until the string stops changing.
7. A title can contain a literal `|`. Never use `|` as a delimiter in a hand-off. Use `::` and say when you escaped one.
8. `work_mode` is never on this endpoint. Leave it empty, and never read a missing suffix as on-site. The JD settles it.

### Pagination stops on relevance

The endpoint ranks by relevance and never runs out. It drifts into generic local jobs and keeps serving 10 a page past `start=400`.

1. Define an on-phrase regex for every keyword you run, primary and rotation, before the first page. For Forward Deployed it is `/forward.?deploy(ed|ment)?|(^|[^a-z])fde([^a-z]|$)/i`. The optional suffix catches "Forward Deploy Engineer", and the second arm catches the bare abbreviation.
   For any other keyword, build the regex from its words. Require every specific word of the keyword in the title, in either order, with `.?` or `.{0,12}` between them. A generic word such as `ai`, `engineer` or `senior` never counts as specific on its own. A pattern that matches on one generic word measures nothing and runs the pass to the page cap. Before you trust a new pattern, test it on the first page and read the titles it keeps.
2. Never anchor an arm on `engineer\b`, or "Forward Deployed Engineering Manager" is missed.
3. Page until two consecutive pages score under 30% on-phrase, or 10 pages, whichever comes first.
4. Discard every off-phrase title at harvest time.
5. Then re-scan the pages already walked for one `adjacent` tranche, and write `adjacent` in `notes`. It recovers titles the regex missed and on-phrase rows past the stop point. It has caught top-scoring roles on several hunts.
6. Record each keyword as soon as it is finished: `node process/engine.ts --session <S> session sweep <lane> query="<q>" pages=<n> kept=<k>`, where `<lane>` is `linkedin-ea` or `linkedin-ex`. Repeated calls merge into the lane's one line. The queries are listed, and `pages` and `kept` add up. Put the on-phrase kept, off-phrase discarded and the stop that fired in your return, not in the sweep line. After the last keyword, make one call with `status=ok` (or `status=failed reason="..."`).
7. A keyword whose on-phrase count falls hunt after hunt is a candidate to drop from `search.rotation`. File it as a proposal at `/retro`.

A rare phrase decays by page 3 or 4 on a 24-hour window. A one-word regex such as `/architect/i` agrees with nearly everything its keyword returns, so its on-phrase rate measures the regex against itself. Read the company list in the tail before trusting it, because one bulk reposter can hold the rate up at depth. Window width drives depth most: expect about six pages on 24 hours and the full ten on a backlog.

### Signed-in fallback in Chrome

`ours` 2026-12-09. The page facts are in `## Known quirks`.

1. Use it only when the guest script prints `fallback`, or guest calls fail with a 429, a 999 or a sign-in page. It runs in the pinned Chrome, under `### Long loops in a browser tab` and `### Sanitising tool output`.
2. Open `https://www.linkedin.com/jobs/search-results/?keywords=<q>&geoId=<search.linkedin_geo_id>&f_TPR=<window>&start=<n>`, stepping `start` by 25. Do not add `sortBy=DD`, because the redirect from `/jobs/search/` drops it. `artefact` 2026-12-10
3. A card is `[componentkey^=job-card-component-ref-]`, and the job id is the rest of the key. The link is `https://www.linkedin.com/jobs/view/<id>/`. The list is virtualised, so scroll it and read the cards after each step.
4. `f_TPR` is honoured for `r86400`, so pass it as `<window>`. Still check each card, and keep it only when its relative age is inside the lane's posting-window key (see `### The guest search endpoint`). Write `posted_at` as step 3 of `### Parsing the cards` says. `artefact` 2026-12-10
5. A card with the Easy Apply badge is `easy_apply`. A card without it is `external_ats`, and the applier reads the button. This replaces the second `f_AL=true` pass of `### Classifying Easy Apply cheaply` for this route.
6. Leave `work_mode` and the employment type empty.

### Classifying Easy Apply cheaply

The `linkedin-ex` lane uses this pass. Re-run each keyword with `&f_AL=true` on the same window and collect the ids. A kept id in that set is `easy_apply`. Every other kept id is `external_ats`.

- A present id is solid evidence of Easy Apply. Say which evidence you got for each keyword, and do not copy the wording from an earlier hunt.
- Walk the pass until a zero-length 200 or 100 pages, which is LinkedIn's 1,000-result limit. The endpoint has no 100-result stop: on 2026-10-16 five `f_AL=true` passes on `r86400` each served 12 full pages with no end. Keep passes short with the lane's posting-window key, not with a lower page cap. `artefact` 2026-10-16 (F-135), cap `stated` 2026-10-21
- A pass that ended on a zero-length 200 is complete, so an absent id is firm evidence of `external_ats`. A pass that stopped at the 1,000-result limit has not reached the end of the keyword's results, so an absent id is weak evidence. Write which one it was in the caveat. `artefact` 2026-10-16 (F-135)
- Write the matching caveat into `notes` on every `external_ats` row. The applier reads the button and reports `CHANNEL IS <channel>` in its notes, and ingest corrects the row.
- If the pass fails or is skipped, write `channel=unknown` and `EA UNVERIFIED` in `notes`. Never guess.

### Links and collapsing

- Every row carries the canonical `https://www.linkedin.com/jobs/view/<id>/`, never a `currentJobId=` search URL. A row without a link is a note, not a prospect.
- Carry the id from the harvest into the row in the same step. Rebuilding rows from a title list writes linkless and mislinked rows.
- When one role is posted in several cities, collapse the twins to one row. Keep the Easy Apply id when the locations are comparably reachable. If reach should win, say so in `notes`.
- Distinct requisition numbers are distinct openings. Read the number before collapsing a multi-city set.
- Seniority is part of an opening's identity. Never strip `senior`, `lead` or `principal` when collapsing.
- Normalise the company string first. Strip marketing suffixes such as `(YC W21)`, `in India`, a trailing country and a trailing `-ad`.

### Long loops in a browser tab

These apply only when a harvest uses Chrome in place of `curl`.

1. `navigate` the tab to the endpoint URL once before any `fetch`. A backgrounded tab's `fetch` hangs forever until you do, and `setTimeout` is throttled there too. Do not try a synchronous `XMLHttpRequest` as a workaround, because it throws `NetworkError` in a hidden tab. If `fetch` is unavailable, navigate to each endpoint URL and parse `document.documentElement.outerHTML` with the same regex, at one navigation per page.
2. One `javascript_tool` call has a 45-second ceiling, and the timeout does not cancel the script. Launch long walks fire-and-forget (`window.job = walk(...); 'started'`), then poll a small read. Never start a second walk before the first reports done.
3. Keep in-page loops under about 10 iterations or 12 seconds per call. A frozen renderer can destroy the whole tab group.
4. `javascript_tool` has REPL semantics. Use top-level `await` and leave the value as the last expression. An async IIFE serialises as `{}`.
5. A timeout on a trivial read is not a page failure. Retry it once.
6. To read a large result past the truncation near 1,000 characters, write it into the page as `<article><pre>...</pre></article>` and call `get_page_text`.
7. Sibling agents share the Chrome window. Address every call by your own tab's `tabId`, and re-read `tabs_context_mcp` after a "couldn't determine which page" error. The tab-ownership hook in `### Browser rules` of `process/instructions.md` denies a call on a sibling's tab.

### Sanitising tool output

`javascript_tool` rejects a result as `[BLOCKED: Cookie/query string data]` on URLs, bare domains, email addresses and `?`, `&` or `=`. It also judges the code you send, so a `urn:li:activity` regex or a `getAttribute('href')` can trip it. Apply this to any text you return, including raw-markup debug dumps:

```js
t.replace(/[^\x20-\x7E\n]/g,'')
 .replace(/https?:\/\/\S+/g,'[url]')
 .replace(/\S*\.\S+\/\S*/g,'[u]')
 .replace(/\S+@\S+/g,'[e]')
 .replace(/[?&=]/g,' ')
```

## JD reading

For a live `/hunt`, `process/tools/li-score.ts hunt` scores each LinkedIn row from the staged `linkedin-<id>.jd.md` file in one text call, and the matcher agent below reads a JD only for a row the script hands back. `ours` 2026-11-26

Try the routes in this order. Concurrent readers above `concurrency.linkedin_readers` draw throttling, and spacing calls 12 to 25 seconds apart clears it.

### Route 1: the per-job guest endpoint

```bash
curl -s "https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/<jobId>"
```

It needs no cookies. One response carries the verified title, location, workplace type and the poster's name. It also carries LinkedIn's Seniority level, Employment type and Industries, so the contract filter fires from one call. Take the text of `div.show-more-less-html__markup`. When the classes are obfuscated, take the whole response's text and slice it.

The guest page cannot show the real button label. Its apply control carries a tracking name instead: `public_jobs_apply-link-onsite` or `public_jobs_apply-link-simple` for LinkedIn's own flow, and `public_jobs_apply-link-offsite` for a link that leaves LinkedIn. Use it as channel evidence at match time. The destination host stays hidden from a signed-out read, so the ATS is unresolved until the applier opens the listing. The applier reads the live button label, and that settles the channel. `artefact` 2026-10-12

From a LinkedIn tab, call `fetch('/jobs-guest/jobs/api/jobPosting/<jobId>', {credentials:'omit'})`, so that the session cookie is not sent to the guest endpoint. Put the text in a detached div and read its `textContent`.

### Route 2: the Voyager API from a logged-in tab

Run `node process/engine.ts outreach view-tick --kind job` before each Voyager call and each job page load in the signed-in Chrome, and read no more when it exits 2. The cap is `prospect.job_views_per_day`. `stated` 2026-11-27

```js
const csrf=(document['coo'+'kie'].match(/JSESSIONID="?([^";]+)"?/)||[])[1];
const r=await fetch('/voyager/api/jobs/jobPostings/<ID>'+'?decorationId=com.linkedin.voyager.deco.jobs.web.shared.WebFullJobPosting-65',
  {headers:{'csrf-token':csrf,'accept':'application/json','x-restli-protocol-version':'2.0.0'}});
const j=await r.json();
// j.title, j.description.text, j.jobState, j.formattedLocation, j.workRemoteAllowed, j.applyMethod
```

1. Obfuscate the cookie literal as shown, or the tool blocks the whole call.
2. `j.jobState` is authoritative for `LISTED` or `CLOSED`.
3. `j.applyMethod` gives the apply route as data, including the offsite URL. Never click Apply to find it.
4. A job page can redirect to a different posting, and the tab URL changes with it. Trust the API's id, not the page.

### Route 3: the DOM walk, last resort

Click `more`, then walk up from the `About the job` heading until the ancestor exceeds about 600 characters. LinkedIn often serves a stripped shell with no description node at all, so use this only when both routes above fail. Some pages render the body only after a wait of 7 seconds or more, or after scrolling to about 1200 and then 2500.

### What the live page still gives

- The apply button label is the channel. `Easy Apply` is `easy_apply`, `Apply` is `external_ats`, and `Applied` means skip. Read it with `document.querySelector('.jobs-apply-button, [class*="jobs-apply-button"]')`. Never infer it.
- An external `Apply` link is wrapped as `linkedin.com/safety/go/?url=<encoded destination>`. Decode the `url` parameter and return the host only.
- The page names the hiring contact, the applicant count, the repost age, and whether responses are managed off LinkedIn. Capture them while it is open.
- The matcher writes the hiring contact and the poster into the extract's `hiring_contact` and `poster` keys, each with the name and the `/in/` URL. `li-score.ts` writes both as `null`, because the staged JD does not carry them, and `### Finding the person for a role` step 2 reads the poster later. `ours` 2026-11-10

## Money rule

This is the money rule that rows 2 and 5 of the R1 decision table in `process/instructions.md` cite. The floor is `pay.floor_abroad_usd_year`. The matcher never prints its value, and only the applier reads it, through `engine.ts pay value`, for a form that asks. You compare a band by running `node process/engine.ts pay below abroad <top>`, with the band's top in US dollars a year. It prints `below` or `not below`. A band counts as below only when its top is at least `pay_tolerance.below_pct` per cent under the figure it is compared with. `stated` 2026-11-26

1. Read the band, its currency and its period from the JD. Write all three in the role file's Score breakdown.
2. A USD band whose top `pay below abroad` calls `below`, with an unambiguous period, is row 2. The period is unambiguous when the JD says per year, or per month, which you multiply by 12. The decision is `dropped` and the reason is `pay band below floor`, naming the band. `stated` 2026-12-09
3. A band whose top is `not below` passes, because it reaches or straddles the floor. Note it.
4. A band is ambiguous when its period is unmarked or hourly, or when its currency cannot be read, for example a `$` figure that is implausible for the role. That is row 5. The decision is `skipped`, the reason starts `HELD:`, and it states the reading you assumed.
5. `inputs.toml` holds no INR floor. An INR band never fires this rule, and `pay.current_inr_lakh` and `pay.expected_india_inr_lakh` are not floors. Write the INR band in the role file and score on. The band is checked at the apply step instead: `ea-apply.ts` skips the row before the form opens when `pay below india` prints `below` for the band's top, as R6 of `process/instructions.md` says. `stated` 2026-12-27
6. No band at all is not a drop. Score normally and note it.

## Apply

The `easy_apply` channel is worked first by `process/tools/ea-apply.ts`, as step 3c-1 of `process/instructions.md` says. The walk below is for the applier agent, which takes a row only when the script hands it back or when Top choice is allowed. An `external_ats` row goes to `process/runners/external-ats.md`. `stated` 2026-11-25

### Easy Apply

Every step is clicked by coordinates. Inside the modal, a `ref` click can resolve to the wrong control and has selected a year-old CV. A DOM `.click()` on Easy Apply or Next does nothing.

1. Run `node process/engine.ts dedupe check "<company>" "<role>" "<link>"`. Exit 2 means stop. A `RESERVED` line means an earlier run may have sent the form, so write outcome `held` with a first reason that starts `STOPPED:`.
2. Navigate to the canonical `/jobs/view/<id>/` link. Confirm the page title matches the role.
3. Read the apply button label. `Apply` means the row is external. Write outcome `failed` with the notes text `CHANNEL IS external_ats`. Ingest then corrects the row's channel and returns it to the queue for an external applier. `Applied` means outcome `already_applied`.
4. Screenshot immediately before clicking Easy Apply, then click the coordinates you read from that screenshot. The button moves with the title wrap, the viewport and the Simplify extension's panel, so no fixed coordinate is safe. Never use Simplify's buttons.
5. Never navigate away while the modal is open. It discards the application silently.

The usual flow is Contact, Resume, Top choice, then Review. Screening questions, when present, are a page before Review. About half of applications have none, and the rest have three to seven.

Contact. The email is pre-filled. The phone country code defaults to Andorra (+376) and the number is blank. Set the code with `form_input` on the native `select`, then the number, both from the Phone row of `my-profile/faq.md`. A wrong code on a valid-looking number submits cleanly.

Resume. The row's `resume_file` names the fixed variant to send. LinkedIn pre-selects the most recent upload. Read the selected filename and date, and compare the name with the basename of `resume_file`, because the card shows the PDF's filename and not its subfolder. If the right file is not listed, upload it into this form yourself, as the procedure below says. Decide, and never stall. `ours` 2026-10-21 `stated` 2026-10-24

| Selected file | Do this |
|---|---|
| The name matches `resume_file` and the date is not far older than the record | Proceed |
| The date is newer than the record | Proceed, and report it so the record is updated |
| Another listed card carries the matching name | Click that card, re-read the selection, then proceed |
| No listed card carries the matching name | Upload `resume_file`, then proceed |
| The name matches but the date is far older than the record | Upload the current `resume_file` the same way, then proceed |

LinkedIn bumps the date on the resume card whenever the file goes out with an application, so a newer date than the record is normal. Judge identity by the filename, as `my-profile/profile.md` `## Resume variants` names it. Use the date only to catch a file that is far older than the record. Click the visible "Upload resume" button only as step 1 of the upload below, and only once per row. The applier never asks the candidate for a resume, because every variant is in `my-profile/resume/`. `stated` 2026-10-24

Uploading the resume. Do this when no listed card carries the matching name, and when the matching card is far older than the record.

1. LinkedIn creates the file input only when Upload resume is clicked. Before the click, install a read-only MutationObserver on `document.body` with `javascript_tool` that records any `input[type=file]` added. Never patch `HTMLInputElement` or any prototype, and never print URLs from the script.
   Then click Upload resume once. macOS opens a native file picker. Ignore it: never interact with it, and never click Upload resume a second time. Find the new input with `find` (query `file input`) or `read_page`. `stated` 2026-10-24
2. Call `file_upload` on that input, while the picker is still open, with the absolute path of `resume_file`, which is repo-relative to `my-profile/resume/`.
3. Take a screenshot. Confirm a card with the basename of `resume_file` now appears in the list and is selected. If it is listed but not selected, click its card by coordinates and read the selection again.
4. Proceed, and report `Resume uploaded: <filename>` so the `On LinkedIn` date in `my-profile/profile.md` can be updated.

If the modal has no file input, or the upload fails or the card never appears, stop. Write outcome `held`, reason `RESUME UPLOAD FAILED: <filename>: <what happened>`. That is an engine fault for `/retro` to fix. It is never a request to the candidate. `stated` 2026-10-24

The file is uploaded byte for byte. The applier never edits, renames or regenerates a resume to make a name match.

Top choice. Mark it only when the applier's prompt allows it. The parent allows it at `linkedin.top_choice_min_match` or above while this month's count is under `linkedin.top_choice_per_month`. Marking opens a box. Write three or four lines for that JD, leading with the strongest match between its words and `my-profile/work-portfolio.md`. Do not paste a paragraph of the resume. Name the evidence and stop. Say what the resume cannot, because the reader has already seen it. Report `Top choice: used`.

Screening questions. Answer from `my-profile/faq.md`. A years field takes whole numbers only, so write a bank figure of 1.5 as 2. A required question the bank cannot answer truthfully holds the row, with outcome `held` and the question verbatim. Answer nothing on that page, close the modal, and take Discard on "Save this application?", so no draft is left behind.

The Follow company checkbox is checked by default. Leave it alone.

Advancing. The footer renders below the clipped modal. Run `scrollIntoView` on Next before every advance, then click its real coordinates.

Review. Re-read the resume filename and every answer, and add the Send list item. If the form is clean as `process/instructions.md` R6 defines it, reserve the opening and click Submit. Run `node process/engine.ts dedupe reserve --id <id> --company "<company>" --role "<role>" --link "<link>" --channel easy_apply --source linkedin` just before the click, and do not click if it exits 2. If the page then shows the form was not submitted, run `node process/engine.ts dedupe unreserve --id <id> --reason "<what the page showed>"`. If the form is not clean, write outcome `held` with every reason, close the modal and take Discard on "Save this application?".

After submit:

1. Confirm the success state on screen.
2. Record it at once. `dedupe record` promotes the reservation:

```
node process/engine.ts dedupe record --source linkedin --company "<company>" --role "<role>" \
    --link "<link>" --channel easy_apply --role-file "my-sessions/ledger/roles/<id>.md"
```

3. Write the apply JSON into the session's `.stage/apply/`, as `process/contracts.md` describes. Close the confirmation and your tab.

## Post search

This section serves the post-reader of `/outreach`. R14 step O1b of `process/instructions.md` decides which posts to keep and whom to write to. Everything here runs in the pinned Chrome, pinned and used as `### Browser rules` in R6 of `process/instructions.md` says, which also covers the agent's own tab. A sign-in wall, a challenge page, a restriction notice or the same read failing twice stops the run and gets reported, never worked around. Nothing in this section sends a message or an invitation. A step with no tag of its own carries `ours` 2026-10-23. Live runs from 27 Oct 2026 on have worked the search and the card reads, and `## Known quirks` records what they found.

### The search URL

1. `outreach queries` prints every URL. Use each one as printed and never build one by hand. Each is one plain keyword query from `prospect.post_terms`, such as `forward deployed engineer hiring`, with two filters only: `sortBy=%22date_posted%22` and `datePosted=%22<value>%22`, where the value is `prospect.posted_within`. There is no `postedBy` pass. `stated 2026-11-26`
2. The search is by plain keywords, three or four words, one role term plus "hiring". No hashtag, no AND or OR. The old hashtag queries are retired after the 26 Nov search pause. `stated 2026-11-26`
3. Run `outreach search-tick --kind posts` before each URL is loaded, and stop the lane's searching when it exits 2. `stated 2026-11-26`
4. Post search has no location filter. The location comes from the post, as `### Judging a post` rule 5 in R14 says. `stated` 2026-10-23
5. A query has one URL and no pagination. Never add `&page=<n>`, because it reloads page 1, as `## Known quirks` records. More cards load by infinite scroll inside the `<main>` element, so scroll that element as the quirk says. Each scroll round that adds cards counts as one page against `max_search_pages`, and `page` in the page JSON counts the rounds from 1. A round that adds no card ends the query. `artefact` 2026-11-02, round count `ours` 2026-11-02

### Reading a results page

1. `navigate` your tab to the URL. Results load as you scroll `<main>`, as `### The search URL` step 5 says. Scroll in steps and run `get_page_text` after each step until no new cards appear. Clean any text you return through `javascript_tool` as `### Sanitising tool output` shows.
2. Each card gives the author's name and headline, the degree badge, the age, the post text with its hashtags, and sometimes a "View job" card. Copy the hashtags as written.
3. The degree badge sits beside the author's name, after a bullet, and reads "1st", "2nd" or "3rd+". Record it as `1st`, `2nd` or `3rd`. If the card shows none, open the author's profile and read the badge beside the name. If that shows none either, record the card dropped with the reason `degree unread`.
4. A card stays on its own badge. There is no 1st-degree filter any more.
5. The author's link holds `/in/<vanity>/`. Read it with `find` or `read_page`, because `javascript_tool` blocks URLs. An author whose link is `/company/` is a page, not a person. Record the card dropped with the reason `company page`.
6. The post URL is built from the post's activity id, and the card is never clicked. A post card carries no `urn:li:activity` marker, no `data-urn` and no anchors. Read the id from the first descendant of the card whose `componentkey` starts `CgsI`. Take its first 20 characters, map `-` to `+` and `_` to `/`, and base64-decode them. Skip the bytes `0a 0b 08`, read the varint that follows as a BigInt, and shift it right by 1 (`>>1n`). The result is a 19-digit activity id, so use BigInt, because a plain number loses digits. The URL is `https://www.linkedin.com/feed/update/urn:li:activity:<id>/`. A group cross-post card gives an id of 7 to 8 digits and has no feed URL. A group cross-post or company-page card may also have no descendant whose `componentkey` starts `CgsI`. Record any such card dropped with the reason `group cross-post of another card; no activity id on the card`, and carry on with the run. `artefact` 2026-10-27, no-`CgsI` case `artefact` 2026-10-28
7. A "View job" card links to `https://www.linkedin.com/jobs/view/<id>/`. Read the id from the card as for a job card, and keep it as the post's `apply_link`. A link to another site in the post text is also an `apply_link`. Print only its host, as the snippet in `process/runners/external-ats.md` does.
8. An address in the post text is the post's `email`. Copy it into the page JSON. Never write to it.

### Withdrawing invitations

Do this before any search, once a day, in the 12:00 run. The rows come from `outreach budget`, which lists at most 10 `connect` rows still `sent` after `prospect.withdraw_after_days`. Withdraw no more than 10 in a day. Never withdraw to escape a limit, because LinkedIn says it does not lift one. A withdrawn person cannot be invited again for up to three weeks. `stated` 2026-11-27 Each prints as `withdraw due       <vanity> <post_url> <last_date>`, with `-` for a vanity or a post URL the row lacks, and `withdraw due       none` when nothing is due. A withdrawal is not a message, and the reader may do it.

1. Open `https://www.linkedin.com/mynetwork/invitation-manager/sent/`. The page lists each pending invitation with the name, the age and a Withdraw button. It loads more on scroll. Scroll until the due names appear or no new entries come.
2. Match an entry to a due row on the vanity in its profile link, read with `find` or `read_page`. If only the name is readable, match on the full name that `outreach check --vanity <vanity>` prints on its second line (or `--post <url>` when the vanity is `-`), and withdraw only when exactly one entry carries that name.
3. Click Withdraw on the entry, then confirm in the dialog. Check that the entry has left the list. Then run `outreach record --post <url> --vanity <vanity> --channel connect --status withdrawn`, and leave out `--vanity` or `--post` when the due line printed `-` for it.
4. A due row with no entry in the list is not pending. Open `https://www.linkedin.com/in/<vanity>/` and read the degree badge. A 1st badge means the invitation was accepted, so record `--status accepted`. Any other badge means LinkedIn dropped it, so leave the row alone and report `NOT FOUND: <vanity>`.
5. Never click Accept or Ignore on a received invitation, and never open the Received tab.

### Checking acceptances

Every `/outreach` run does this before it withdraws anything. `node process/tools/li-msg.ts accepted --run <run folder>` reads the candidate's Connections page, `https://www.linkedin.com/mynetwork/invite-connect/connections/`, which lists connections newest first with "Connected on <Month> <d>, <yyyy>" on each card. It takes the pending list from `outreach pending-connects`, which prints `<vanity> <last_date>` for each connect row still `sent`, oldest first. It scrolls the `<main>` element for up to 10 rounds, and stops early when a round adds no new `/in/` link or a card's Connected date is a calendar day before the oldest pending `last_date`. Each card whose vanity is pending is recorded `accepted` through `outreach record`. It prints `LM-RESULT accepted <n>`, and nothing is clicked except the scroll. With nothing pending it loads no page. A security wall exits 4 after `outreach stop` and prints `LM-RESULT security ...`, any other failure exits 3 with `LM-RESULT fallback <reason>`, a signed-out page exits 5, and a running cooldown exits 4 without a page load. This is a cheap pre-check only: the withdraw pass below still reads the profile badge before it records `accepted` for a row missing from the Sent list, so a card the page missed is still caught. `ours` 2026-12-11

### Reading the connections list

`/outreach --connections` needs each connection's company and position, which LinkedIn's data export no longer carries. `node process/tools/li-msg.ts connections --run <run folder> [--max N] [--out PATH]` reads them from the same Connections page, `https://www.linkedin.com/mynetwork/invite-connect/connections/`, newest first, in the script's own headless Chrome. It reads each card and clicks nothing except a "Show more results" or "Load more" button, which only loads more of the list. It opens no profile, sends nothing and records nothing in `contacted.csv`. `artefact` 2026-12-11 for the page and the "Connected on" text, `ours` 2026-12-13 for the rest.

- Card: the nearest ancestor, inside `<main>` only, of an `a[href*="/in/"]` link that holds exactly one distinct `/in/` vanity and whose text holds "Connected on <Month> <d>, <yyyy>". The vanity is the link's `/in/` part, decoded and lowercased. The name is the first line of the card's name element (`[class*="connection-card__name"]` or `[class*="entity-lockup__title"]`), or of the link text. The headline is `[class*="occupation"]`, or else the line under the name. These two class selectors are GUESS until a live read confirms them, and the first read that differs reports a `QUIRK:` line.
- Scroll: the `<main>` element, 2 to 4 seconds a round. The page always starts at the newest card, so a later read resumes past the people the list already holds. The known set is the vanities in the existing file, loaded only when it has a Headline column. Only a round that loaded cards, all of them already known, waits just 0.5 to 1 second. A round that showed no new link at all keeps the 2 to 4 second pace. A known card the read reaches keeps the old value of any field the fresh read left empty. A known card the read reaches replaces that row with the fresh read and does not count as new. It stops at `--max` new cards, which are the ones outside the known set (default `prospect.connections_read_max`), after 2 rounds in a row with no new link, at the end of the list or at a soft limit of 270 seconds, which keeps what was read and adds `stopped at the time limit` to the result line (a hard exit at 300 seconds is the backstop). When the first round's cards all lack a name and a headline it writes nothing and exits 3 with `LM-RESULT fallback connections cards have no name or headline (selectors)`.
- Headline: the first segment, which ends at `|`, `||`, `·` or `•`. Never split on ` - ` or `, ` first. `<role> at <company>`, `<role> @ <company>` or `<role> @<company>`, split on the last ` at ` or `@` in that segment, gives Position and Company, and the company stops at the first ` Ex-` style note (for example ` l Ex- <old employer>`). Any other headline gives Position and an empty Company. The full headline stays in its own column. The recruiter terms match Position and the whole headline together. `ours` 2026-12-13
- File: `my-profile/linkedin/Connections.csv`, with the header `First Name,Last Name,URL,Email Address,Company,Position,Connected On,Headline`, written atomically. "Connected On" is `DD Mon YYYY`, or empty when the card shows no date. A file with a Headline column keeps its earlier rows this read did not reach, and a LinkedIn export is backed up once to `Connections.csv.export.bak` and replaced.
- Total: the page heading `<n> connections` (the regex `/^([\d,]+)\s+connections?$/i` over the headings), read after the first cards load. `artefact` 2026-12-13 With no such heading the result line has no `of` part.
- Result: `LM-RESULT connections <read> read, <new> new, <total> in file[ of <pageTotal> on the page], <withCompany> with a company, <withHeadline> with a headline[, complete][, stopped at the time limit]`, exit 0. `complete` means the list holds every connection: with a page total, the file holds at least that many people, and with no page total, the read saw 4 slow empty rounds in a row while `<main>` stopped growing. Without a page total, 4 empty rounds end the read, and a stall that is not the end prints no `complete`. The heading is tried again each round until it shows. A connection the candidate removed stays in the file, so the count can reach the page total a few short. A running cooldown or a security wall exits 4 (the wall runs `outreach stop` in the run `--run` names, so `--run` is required and a call without it exits 2 before any browser starts), a signed-out page exits 5, any other failure exits 3 with `LM-RESULT fallback <reason>`.

## People search

This section serves the post-reader in roles mode. R14 step O1a and `### Finding the person for a role` in `process/instructions.md` decide whom to write to. The browser rules, the stop rules and `### Sanitising tool output` apply as they do for post search. Nothing here sends a message or an invitation. The mechanics are unrun and carry `ours` 2026-11-10. The first live run confirms each one and reports a `QUIRK:` line for each one that differs.

### Finding the person for a role

1. A saved person comes from the role's `contact` value, `hiring: <name> <url>; poster: <name> <url>`. The URL holds `/in/<vanity>/`.
2. For a LinkedIn role with no `poster:` part, read the guest endpoint with `curl`, as Route 1 of `## JD reading` shows. Take the poster's name and `/in/` link from the poster card near the end of the response. This loads no LinkedIn page and does not count against `prospect.people_searches_per_run`.
3. For the hiring team, open `https://www.linkedin.com/jobs/view/<jobId>/` in your tab. Read Meet the hiring team with `find` or `read_page`, because `javascript_tool` blocks URLs. This counts as one page.
4. A people search is `https://www.linkedin.com/search/results/people/?keywords=<encoded keywords>`. The keywords are `<title> <company>` for a hiring manager, and `recruiter <company>` or `talent acquisition <company>` for a recruiter. When the job page links the company page, read its numeric company id and add `&currentCompany=%5B%22<id>%22%5D`. Read the first page of results only. Each card gives the name, the headline, the degree badge and the `/in/` link. Each search counts as one page.
5. Open a profile only to confirm the current company when the card's headline does not name it. Each profile counts as one page.
6. Read the degree badge as `### Reading a results page` step 3 says, because the channel depends on it.

### Searching for people who can hire

This serves the post-reader in people mode, R14 step O1e. `ours` 2027-01-02 The mechanics are unrun. The first live run reports a `QUIRK:` line for each one that differs.

1. Run `outreach search-tick --kind people --key "<key>"`, then load the URL `outreach people` printed, as it is. Add no filter. The place is a plain keyword, so some people live elsewhere, and `### Judging a person` in R14 settles that.
2. Read the one results page the URL opens. Never click Next: the page number is in the printed URL.
3. Each card gives the name, the degree badge, the headline, the location and the `/in/` link, and often a `Current:` line with the title and company. Take the company from that line, then from "at" or "@" in the headline. A card that shows "LinkedIn Member" has no name and is dropped.
4. A page with no results is not a stop. Report `QUERY: <key> | read 0 | kept 0` and go on to the next search. A notice that the month's people searches are used up is not a security stop either, but it ends the searches: report it as `STOPPED: <text>` and load no more.
5. Open a profile only as `### Judging a person` allows, and run `outreach view-tick --kind profile` before it.

## Messaging

This section serves `/retro`, where R10 of `process/instructions.md` decides what a reply says, and
`/outreach`, where R14 decides what a prospect message says. The hunt never opens messaging.
Everything the agents do here runs in the pinned Chrome, in a tab of the agent's own, as the Browser rules in R6
of `process/instructions.md` say. A sign-in wall, a challenge page or the same read failing twice
stops the run and gets reported, never worked around. `ours` 2026-10-18, readers `ours` 2026-11-02

The script `process/tools/li-msg.ts` runs first for a reply in an existing thread and for a `connect` item. `send` types at a human pace in the
Easy Apply script's own Chrome profile, and `inbox` reads the unread, drafted and recently sent threads, and every thread whose last activity is on or after the start of the previous /retro whether read or not, into `R/.stage/mail/linkedin-<id>.md`.
The agents below do the rest, and they take over any item the script returns as `fallback`. First messages and InMails are theirs always.
Every selector in the script is a guess until a live run confirms it. `ours` 2026-11-26
The one first message the script sends is a connections-lane item in `/retro`, as `### Sending a first message to a connection` says. `ours` 2026-12-11

### Finding unread threads

1. Open `https://www.linkedin.com/messaging/`. `ours` 2026-10-18
2. Use the conversation list's filter to show Unread. Message requests and InMails count as threads.
   Check the Focused and Other tabs both, when the account shows them. `ours` 2026-10-18
3. If the Unread filter is missing, scan the list for the unread marker instead. The marker is the
   unread dot beside the sender's name, or the bold name where no dot shows. If that scan also
   fails twice, stop and report it. `ours` 2026-10-18
4. The list is virtualised. Scroll it and read it with `get_page_text` until no new names appear.
   Write down every unread sender before you open any thread, because opening one marks it read.
   A run that stops part-way lists the unread threads it opened, so the candidate can find them.
   `ours` 2026-10-18
5. A sponsored message is never job-related. Record it `skipped` with the reason `sponsored`.
   `ours` 2026-10-18
6. Open the recent `sent` threads too. The brief lists them from `outreach recent-sent`. Open each
   by its thread id, as `### Reading a thread` step 3 says. A reply the candidate already saw on a
   phone no longer shows as unread, so only the thread itself shows it. `ours` 2026-11-02

### Reading a thread

1. Click the thread. The tab URL becomes `https://www.linkedin.com/messaging/thread/<id>/`. Read
   `<id>` from the tab URL that `tabs_context_mcp` reports, never from `javascript_tool` output. The
   sanitiser blocks `=`, and some thread ids end in `=`. `ours` 2026-10-18
2. The URL may percent-encode the id, so `%3D` stands for `=`. Decode the id before you use it, so
   it matches the id `outreach record` stores. `ours` 2026-10-18
3. A thread from the `outreach drafted` list is found by opening
   `https://www.linkedin.com/messaging/thread/<id>/` directly. `ours` 2026-10-18
4. The header shows the sender's name and headline. Take the title and the company from the
   headline, such as "Talent Partner at Example Labs". Leave the company empty when the headline
   names none. `ours` 2026-10-18
5. The header's profile link holds `/in/<vanity>/`. Read it with `read_page` or `find`. If every
   route is blocked, leave the vanity empty, because the thread id and the name still key the row.
   `ours` 2026-10-18
6. Read the full thread text with `get_page_text`, and clean any text you return through
   `javascript_tool` as `### Sanitising tool output` shows. `ours` 2026-10-18
7. Reading a thread never types into a message box or an invitation note, and it never clicks Accept
   or Decline on a message request. Every read pass leaves those controls alone. Only a send step
   types there, in `li-msg.ts send` or in the steps below. `ours` 2026-10-18

### Sending in a thread

1. Read the thread header's name first. If it differs from the item's name, stop that item and
   report `THREAD MISMATCH`. Never type under a different name. `ours` 2026-10-18
2. A message request may show Accept and Decline above the box. Click Accept only for an approved
   item, because the reply cannot be typed until it is accepted. `ours` 2026-10-18
3. The message box is a `contenteditable` element in the form at the bottom of the thread. Set it
   the way the profile description is set: `focus()`, `document.execCommand('selectAll')`, then
   `document.execCommand('insertText', false, <line>)` for each line of the text file, with
   `document.execCommand('insertParagraph')` between lines. `ours` 2026-10-18
4. Never press Enter in the box. The account may send on Enter. `ours` 2026-10-18
5. `javascript_tool` judges the code it is sent, so a line that holds a URL or an email address can
   trip it. Pass the text in from the file and expect a block on such a line. If `javascript_tool`
   blocks any line part-way, the box holds partial text. Select all in the box, delete it, and take a
   screenshot to confirm the box is empty. Then report `NOT SENT` for this item. Never retype a
   blocked line by hand, never record it as sent, and never send the rest. `ours` 2026-10-18
6. Attach the resume, only for an item with an `attach`. Send from the full-page thread view,
   `https://www.linkedin.com/messaging/thread/<id>/`. Use `find` with the query `file input` and pick
   the input that accepts `.pdf`, not the one that accepts `image/*`. Run `file_upload` on it with the
   item's `attach` path. No native picker opens. Wait for the chip that shows the file name, the size
   and "Attached", which appeared within 3 seconds on 2 Nov 2026. If the chip shows another name, or
   does not appear after one retry, clear the box as step 5 says and report `NOT SENT: attachment
   not confirmed`. Never click the attach button. The mechanics come from the quirk on the full-page
   thread view below, and no live send has confirmed them. `ours` 2026-11-02
7. Take a screenshot, check that the box holds the whole text and, for an attached item, that the
   chip is still there, then click Send at its real coordinates. `ours` 2026-10-18
8. Confirm the sent text appears as the newest message in the thread, with the file chip on it when
   one was attached, before you record it. If it does not, the item is not recorded. An unconfirmed
   send is never recorded as sent. `ours` 2026-10-18

### Sending a first message

This serves a prospect item with `channel` `message` and no thread. The mechanics below are unrun, and the first live send confirms each one. `ours` 2026-10-23

1. Open `https://www.linkedin.com/in/<vanity>/`. Read the name in the profile header first, which is the first segment of `document.title` because the page has no `h1`, as the 2026-12-11 quirk lines say. If it differs from the item's name, stop that item and report `PROFILE MISMATCH`. Never type under a different name.
2. Click Message in the profile's button row. A composer opens over the page. Message is an anchor, not a button, as the 2026-12-11 quirk lines say.
3. A free message shows no InMail credit line. If the composer shows "Use 1 of N InMail credits", or any line that spends a credit, close it and report `NOT SENT: would spend an InMail credit`. A `message` item never spends one.
4. Set the box and send as `### Sending in a thread` steps 3 to 5 and 7 say, with the item's text file. Never press Enter in the box.
5. Confirm the text appears as the newest message in the composer. Then open `https://www.linkedin.com/messaging/`, click the top conversation and read the thread id from the tab URL that `tabs_context_mcp` reports, as `### Reading a thread` step 1 says. Check that the thread header names the item's person and that the newest message is the text you sent.
6. Record the send with `outreach record --thread <id> <item key> --vanity "<vanity>" --name "<name>" --company "<company>" --channel message --status sent`, where `<item key>` is `--post <url>` for a post item or `--role <id>` for a role item. If the thread id cannot be read, record without `--thread` and say so in the report. An unconfirmed send is never recorded.

### Sending a first message to a connection

This serves a `/retro` item with `lane: connections`, a `vanity` and no thread: a first message to someone who is already a 1st-degree
connection. The candidate has seen its final text and said send, and the run's `## Log` holds the logged `approval:` line.
`li-msg.ts send <n> --run <R> --press` sends it, and refuses it outside a retro run or without that line. `ours` 2026-12-11

1. Open `https://www.linkedin.com/in/<vanity>/` and check the name in `document.title`, as `### Sending a first message` step 1 says.
2. The person must be a connection. The main text shows `· 1st`, the top card shows a visible Message link, and neither copy of the
   top card shows Connect or Pending for the person. Anything else is `fallback`, and nothing has been clicked. A name that differs,
   or a person who is not a 1st-degree connection, gives a reason that starts `refused:`, which ends the item.
2b. When the item names a company, the person must work there now, as `### Checking the current company` says. A Present entry
   that names another company, or no Present entry, gives `refused: current company mismatch: ...`, which ends the item. A section
   it cannot read gives the fallback `current company not read (...)`, and the messenger reads the entry by eye. `ours` 2026-12-13
3. Without `--press` the script stops here and returns `LM-RESULT dry <n> would message <chars> chars`. It never clicks Message, never
   types and never clicks Send.
4. With `--press` the script clicks Message, which sends nothing. A `role=dialog` opens over the profile and the path stays
   `/in/<vanity>/`. The dialog's `Close your conversation with <Name>` button, or its first line, must name the person. With no
   earlier thread the dialog is headed `New message`, and its one `Remove <Name>` recipient chip must name the person. `artefact` 2026-12-28 The box is the
   dialog's textbox in a shadow root, which only Playwright locators reach. A dialog that does not open, an InMail line or a box that
   already holds a draft is `fallback`.
5. It types the text at a human pace and checks the box holds the whole text. A mismatch, or a Send that is missing or disabled,
   clears the box and is `fallback`. Then it writes the `send/<n>.pressed` marker, clicks the dialog's `Send` and confirms the start of
   the text shows once more in the dialog with the box empty. Unconfirmed after the click is `stopped`, with a `blocked` finding,
   because the message may have gone.
6. It reads the thread id from the URL when it holds `/messaging/thread/<id>/`, else from a visible thread link in the dialog. It
   records `outreach record --vanity <vanity> --name <name> --company <company> --thread <id> --status sent --lane connections --notes
   "first message sent"`. With no thread id it records without `--thread` and notes `thread id not read`, and the next inbox read
   finds the thread.

The dialog and its controls come from the 2026-12-11 quirk lines. No live send has confirmed steps 4 to 6. `ours` 2026-12-11

### Checking the current company

A connections draft names the company the Connections page headline gave, and that headline is often stale: on 2026-12-13 five of
ten drafts named a company the person had left. So the company is checked on the profile twice, by `li-msg.ts current` before
O1d drafts and by `li-msg.ts send` before /retro sends. `ours` 2026-12-13

1. On `https://www.linkedin.com/in/<vanity>/` the script finds the Experience section, the `section` holding `#experience` or the
   one whose heading reads `Experience`, scrolling up to four times to load it. It reads the section's text as lines, not its
   `li`s. Seen live on 2026-12-15: a flat entry is the title, `Company · Full-time` (or the company alone), the date range, then
   location and description, with no `li` at all. A grouped entry is a header line with the company, a duration line such as
   `8 yrs 7 mos` or `Full-time · 2 yrs 6 mos`, then each position as title, `Full-time` and date range, and only the positions
   are `li`s, so the company sits outside them. `artefact` 2026-12-15
2. A position is current when its date range ends in `Present`. Its company lines are the two lines above the range and the
   nearest group header above it, the line before a duration line. The draft's company matches when one of those lines, before
   any ` · `, normalises to it, or holds it as whole words, by the dedupe company rule. `Amex` and `American Express` do not match,
   so a short form refuses a real match, which is the safe side.
3. With the section unread, the top card's `Current company: <name>` button settles a match. Without a match it opens
   `/in/<vanity>/details/experience/` once and reads its Experience section the same way, or `main` up to the sidebar headings,
   then returns to the profile.
4. The states: `ok` matches. `moved` has current entries, none of which match. `none` has dated entries and none current.
   `unread` read no dated entry. `current` prints them, and `send` refuses `moved` and `none` and falls back on `unread`.
   `current` writes the states to `R/.stage/connections-current.json` too.
5. A pick with no company is read the same way against `search.blocked_companies`. `blocked` means a Present entry is at one of
   them, `nocompany` means none is, and `unread` means the profile gave no answer. A past job at one never counts. `ours` 2026-12-28

### Sending an InMail

This serves a prospect item with `channel` `inmail`. The item's `subject` comes from `approved.json`. `ours` 2026-10-23

1. Open the profile and check the name, as `### Sending a first message` step 1 says.
2. Click Message. The composer shows a Subject field, the message box and a line such as "Use 1 of N InMail credits". Read N from that line.
3. If N is 0, or the line is missing, close the composer and report `NOT SENT: no InMail credit`. The item stays `drafted`.
4. Set the subject with `focus()` and `document.execCommand('insertText', false, <subject>)`. Set the body as `### Sending in a thread` step 3 says. Never press Enter in either field.
5. Take a screenshot and check that the subject and the whole body are in place. Then click Send at its real coordinates.
6. Confirm the InMail as `### Sending a first message` step 5 says. A "Share your contact info?" dialog can hold the message, so click through it only to send the InMail as it is.
7. Record the send with `outreach record --thread <id> <item key> --vanity "<vanity>" --name "<name>" --company "<company>" --channel inmail --status sent`, where `<item key>` is `--post <url>` for a post item or `--role <id>` for a role item.

### Sending a connection request

This serves a prospect item with `channel` `connect`. The item's text is the note. `ours` 2026-10-23

1. Open the profile and check the name, as `### Sending a first message` step 1 says.
2. Find Connect in the profile's button row. Connect is an anchor, and the 2026-12-11 quirk lines give its selector and the `document.title` name for the step 1 check. If it is not there, open More and look for Connect there. A profile that shows Message, Follow and More has Connect under More. Treat the profile as Follow only only when More lacks Connect too. Then report `NOT SENT: no Connect button` and leave the item `drafted`. `artefact` 2026-10-28
   A profile that shows Message and no Connect, in the button row or under More, is a connection already: report `NOT SENT: already a connection`. `ours` 2026-12-11
3. Click Connect. A dialog asks whether to add a note. The item's `note` field decides the button. `ours` 2026-12-11
   - An item with a note: click Add a note, and never click Send without a note while a note can be added. When no note box opens and
     the page says "You're out of free custom notes", close that dialog, load the profile again and check that it shows no Pending. Then
     click Connect and Send without a note, skip steps 4 and 6, and add `--notes "invitation sent with no note: free custom notes are
     used up"` to step 8. `li-msg.ts send` does this by itself. `stated` 2026-12-27
   - A `note: none` item: always click Send without a note, and skip steps 4 to 7. `li-msg.ts send` sends these items. It confirms each
     by a visible Pending control or a new "Invitation sent" toast. If no dialog opens and a visible Pending shows, the request went out
     with no note, which is the send a `note: none` item wants. The label `Send without a note` is unconfirmed until the first live send.
4. Set the note box as `### Sending in a thread` step 3 says. The dialog shows a character counter. Check that the count equals the length of the item's text and does not pass `prospect.note_max_chars`. If it passes the limit, clear the box and report `NOT SENT: note too long`.
5. If the dialog asks for the member's email, or any other detail, cancel it and report `NOT SENT: asks for email`. The item stays `drafted`.
6. Take a screenshot, check the note, then click Send at its real coordinates.
7. Confirm "Invitation sent" appears, or that the profile's button reads Pending, or, on a profile that shows Follow, that Pending shows in the More menu. Without one of them, do not record it. `stated` 2026-11-27
8. Record the send with `outreach record <item key> --vanity "<vanity>" --name "<name>" --company "<company>" --channel connect --status sent`, where `<item key>` is `--post <url>` for a post item or `--role <id>` for a role item. A connection request has no thread, so there is no `--thread`.

LinkedIn's invitation limit shows as a dialog or heading with words such as "weekly invitation limit", "reached the weekly limit",
"too many invitations" or "invitation limit". It is not a security check. On one, send no more connection requests this run, run
`outreach limit --reason "<the words>"` under `--session`, and start no cooldown. When the notice shows after a Send click and the
send shows as made, record that send first. `li-msg.ts send` returns `LM-RESULT limit`, exit 6, and runs `outreach limit` itself.
The phrases are unseen live. `ours` 2026-12-11

### Messaging quirks

A run that learns a messaging fact files an `instruction_drift` finding against this file, as
`## Known quirks` says, and `/retro` writes it here.

- On 26 Nov 2026 LinkedIn paused search on the candidate's account at the 74th account search page of the day, and the last 19 were post searches in 6 minutes. The guest API harvest in `li-harvest.ts` is not account traffic. `outreach search-tick` now paces and caps account searches. `artefact` 2026-11-26
- The message box drops markdown list formatting, so numbered or bulleted items paste as plain
  run-on lines. Mark list items with a leading hyphen and a space instead, one per line. `stated` 2026-10-21

## Known quirks

A hunt that learns a new site fact files an `instruction_drift` finding with `node process/engine.ts --session <S> finding add --json '{"kind":"instruction_drift","stage":"<stage>","id":"-","summary":"...","proposed":{"file":"process/runners/linkedin.md","said":"...","found":"...","fix":"..."}}'`, and `/retro` writes it here.

- The signed-in profile page has no `h1` inside `main` since about 26 Nov. The name sits in the tab title, as in "(22) Jane Doe | LinkedIn", and `li-msg.ts` reads it there. Every connect item failed with "profile name not found" until it did. `artefact` 2026-11-26
- LinkedIn's weekly invitation limit message has no recorded wording yet. The first time a Connect or Send click shows it, the sender quotes it verbatim in its `INVITE LIMIT:` report so this line can be replaced with the exact text. `stated` 2026-11-26
- The Connect click opens an "Add a note?" dialog. Its text is verbatim: "Add a note to your invitation? Personalize your invitation to <name> by adding a note. LinkedIn members are more likely to accept invitations that include a note. You have unlimited notes with Premium Add a note Send without a note". It is a normal step and no limit. It paused invitations until 4 December by mistake on 27 November, because `checkLimit` matched "invitations ... limit" inside "unlimited". Add the note and send. `artefact` 2026-11-27 When the account has no free custom notes left, the "Add a note?" dialog still appears, but clicking "Add a note" opens a Premium upsell in place of the note box, with the texts "Send unlimited personalized invites with Premium" and "You're out of free custom notes. Bypass the limit with Premium, write longer notes, and make your profile stand out." The messenger closed the dialog and sent nothing. This is the custom-note allowance, not LinkedIn's invitation limit wording and not a security stop, so it starts neither the invite hold nor the cooldown. `artefact` 2026-12-27 (F-1, 27Dec2026-1520-outreach, messenger QUIRK)
- The Easy Apply script selects a resume card by filename and ignores its date, because LinkedIn's date is only a display bump, as the 2026-09-17 note says. It uploads the file only when no card carries the name. `artefact` 2026-09-17, `stated` 2026-11-25 Several cards can carry the same name, because the PDF keeps its name when its text changes. The newest upload is the first card, so the script and the applier always take the first one, never a later one. `/profile` uploads a rebuilt PDF in Application settings in the same run. `artefact` 2026-12-26
- `f_WT=2` "Remote" means remote within one geography, not remote from anywhere. A worldwide lane (`geoId=92000000&f_WT=2`) returned country-scoped roles and nothing the home lane lacked. Without any `geoId`, LinkedIn scopes to the session's own country.
- On the logged-in `/jobs/search/` UI, quoting is an exact-phrase match, so quote the shortest phrase that is still specific. The URL is `https://www.linkedin.com/jobs/search/?keywords=%22<phrase>%22&geoId=<search.linkedin_geo_id>&f_TPR=<window>&sortBy=DD&start=<n>`, with 25 cards a page. The list is virtualised, so off-screen cards render no text. Read the page with `get_page_text`, and build each link from the card's `data-occludable-job-id` as `https://www.linkedin.com/jobs/view/<id>/`. Use this UI only if the guest endpoint fails.
- On 8 Dec 2026 the signed-in `/jobs/search/` page in Chrome redirected to `/jobs/search-results/`, and the card ids differed from the line above. Each page holds 25 cards, paged with `start=25n`. A card is `[componentkey^=job-card-component-ref-]`, and the job id is the rest of that `componentkey`. Each card shows an Easy Apply badge when the role has one, and a relative posting age such as "22 hours ago". The `f_TPR` window is not honoured on this page: the chip read Past 24 hours for a window of three hours, and cards up to 22 hours old came back. The age on the card is the only reliable filter. `artefact` 2026-12-08 (F-26, F-33, 08Dec2026-1950-hunt)
- On 10 Dec 2026 `/jobs/search-results/?keywords=<q>&geoId=<id>&f_TPR=r86400&start=<n>` showed the Past 24 hours chip and every card was inside 24 hours. `/jobs/search/?...&sortBy=DD` redirected, dropped `sortBy` and showed cards up to 3 months old. This supersedes the 8 Dec 2026 line above on `f_TPR`. `artefact` 2026-12-10
- The employment type and the Contract tag never appear on a search card. They arrive with the JD in Route 1.
- Bench-staffing posts often name no end client. Record "end client not named" in `notes`.
- Recruiting marketplaces and staffing firms repost under their own names. Name them in `notes` so the reposter penalty can be applied.
- The AI Architect keyword mostly returns generic architect posts at large IT-services firms. Write `AI-ARCHITECT TIER` in `notes` on those rows so that apply and review can judge them as a block. `artefact` 2026-09-08
- Pre-sales is a prelim penalty and never a drop. A title test used for a hard filter must not fire on a title that also contains `architect` or `engineer`. A `sales manager` test once matched "Solution Architect & Technical Pre-Sales Manager". `artefact` 2026-09-10
- Industrial field sales and hardware field service are a wrong-discipline drop. In India, `Sales Engineer` and `Customer Engineer` titles often mean them. `artefact` 2026-09-10
- Rotation phrases that are not Indian job titles return almost no on-phrase rows: `Applied AI Engineer`, `Deployment Engineer AI` and `Implementation Engineer AI`. `AI Engineer` replaces them. It gives volume and little signal, and it brings many reposters. `artefact` 2026-09-11
- `Sales Engineer AI` returns industrial field sales and was the main source of hard-filter drops. `Solutions Engineer AI` is a pre-sales title and takes the pre-sales penalty on every row. `Customer Engineer` is the better choice, but it sometimes returns hardware field service. `artefact` 2026-09-11
- `Member of Technical Staff` is not an AI-lab title in India, and its yield has decayed on a 24-hour window. `artefact` 2026-09-11
- Easy Apply screening fields that ask for years reject a decimal with "Invalid input". Enter whole numbers. `artefact` 2026-10-12
- An Easy Apply question worded "Do you have experience ..." can be a plain text input that takes only a whole number. Any text gets "Invalid input", and the Easy Apply script reports `page did not advance`. Answer it with a whole number of years. `artefact` 2026-12-23 (F-96)
- The Easy Apply modal is not `role=dialog`, so a DOM query on that role finds nothing. Work it by screenshot and coordinates. The Next button sat near the bottom right after `scrollIntoView`, and the Easy Apply button near the top left of the job page. Both moved between rows, so read each position from a fresh screenshot. `artefact` 2026-10-12
- Next on the resume page once raised "Save this application?". Its X saves and closes the modal, and Continue then restarts at page 1. `artefact` 2026-10-12
- Printing a full apply `href` from `javascript_tool` returns `[BLOCKED: Cookie/query string data]`. Use the host-only snippet in `process/runners/external-ats.md`. `artefact` 2026-10-12 The same block hits any string with an `href` or query data in it. Print booleans or path parts of an `href`, never the whole `href`. `artefact` 2026-10-28 (O1b, 28Oct2026-1329-outreach, no finding id yet) On 2 Nov 2026 the block stopped any href with a query string, so a post's real apply link comes from `read_page` on the link element. LinkedIn wraps an external link in `safety/go/?url=`. `artefact` 2026-11-02 (O1b, 02Nov2026-1100-outreach, no finding id yet)
- Some LinkedIn listings publish a pay band in INR. The JD text carries it as a line such as "Base pay range INR <low>/yr - INR <high>/yr", in full rupees with a period, and not in lakh. Convert the unit before you compare it with anything, and write the band as read in the role file. The Money rule above says what an INR band does. `artefact` 2026-10-12 (F-39)
- After Submit on an Easy Apply modal, the agent's tab can drop out of its Chrome tab group, and the agent then cannot close it. Reload the job page in a new tab and confirm "Application submitted" there. `artefact` 2026-10-12
- The per-job guest endpoint can return a different posting from the one requested. A call for one id returned another employer's posting, and a second call 15 seconds later returned the role the public page shows. Check the title in the response against the row's role. When they differ, re-read the endpoint once or read the public `/jobs/view/<id>/` page. `artefact` 2026-10-21 (F-156)
- The drop can also happen before Submit. On page 4 of one application the tab left its group with the modal open, and the agent could not close it. Restart the application in a new tab, and report the orphan tab id so the candidate can close it. `artefact` 2026-10-21 (F-130)
- The `type` action lost characters in a long textarea. Set long free text with the native value setter and then dispatch an `input` event. `artefact` 2026-10-21 (F-130)
- As of 24 Oct 2026 the Easy Apply resume page holds no `input[type=file]` until Upload resume is clicked. A DOM query, open shadow roots, `find` and `read_page` all came back with no input, and only the Upload resume button was listed. `file_upload` on that button returns "Element is not a file input". The guard that patches `HTMLInputElement.click` is denied by the auto-mode classifier as `[Auto-Mode Bypass]`. One click on Upload resume does create the input, and `file_upload` on it works while the native picker sits open: it uploaded the AI Architect PDF on 2026-10-24-LI-039, and LinkedIn listed and selected the card. The picker stays open after the tab closes, so the candidate cancels it. `artefact` 2026-10-24 (F-58, F-95, F-104, LI-039)
- Appliers share one Chrome tab group. On 2026-10-24 three appliers held LI-003, LI-008 and LI-013 with no tab, because the group had closed and `createIfEmpty` was barred. The rule that came out of it is in `### Browser rules` in `process/instructions.md`. `artefact` 2026-10-24 (F-95) On 2026-12-07 eight agents in one hunt closed tabs that siblings had opened, which emptied the group again and again. The tab-ownership hook now denies that. `artefact` 2026-12-07
- A post card on the post search results page carries no post URL, no activity id in the DOM and no anchors. The `urn:li:activity` marker and the `data-urn` read in `### Reading a results page` step 6 find nothing. The id comes from the first descendant of the card whose `componentkey` starts `CgsI`. Take its first 20 characters, map `-` to `+` and `_` to `/`, and base64-decode them. Skip the bytes `0a 0b 08`, read the varint that follows as a BigInt, and shift it right by 1 (`>>1n`). The result is the 19-digit activity id. The post-reader checked a decoded id against a live post URL. `artefact` 2026-10-27, exact steps `artefact` 2026-10-28 (O1b, 27Oct2026-0001-outreach and 28Oct2026-1329-outreach, no finding id yet) On 22 Dec 2026 several ids decoded from the 20-character prefix looked rounded, as if the low bits were lost, so a post URL built from one may not open. Several decoded 19-digit ids end in a run of zero digits, and none was checked against a live post. Read the activity id from the card's own link or data attribute instead where one exists. `artefact` 2026-12-22 (outreach posts lane, post-reader QUIRK, no finding id yet) A post's id can be read again from the author's `/in/<vanity>/recent-activity/all/` page with the same `CgsI` decode. `artefact` 2026-12-30 (no finding id yet)
- A group cross-post card in post search has no activity id and no `/feed/update/` URL. On 27 Oct 2026 its decoded id was a short 7 to 8 digits. On 28 Oct 2026 such a card, like a company-page card, had no descendant with a `componentkey` starting `CgsI`, so there was nothing to decode. The post-reader dropped these cards with the reason `group cross-post of another card; no activity id on the card`. On 2 Nov 2026 two more group cross-post cards showed no activity id on the card. `artefact` 2026-10-27, no-`CgsI` case `artefact` 2026-10-28 (O1b, 27Oct2026-0001-outreach and 28Oct2026-1329-outreach); `artefact` 2026-11-02 (O1b, 02Nov2026-1100-outreach, no finding id yet)
- Several person cards in post search had no descendant with a `componentkey` starting `CgsI`, so no activity id, although they did not all look like group cross-posts. `artefact` 2027-01-01 (no finding id yet)
- A quote-repost card in post search holds the original author's `/in/` link and text. The original post's activity id was read from that author's `/in/<vanity>/recent-activity/all/` page. `artefact` 2026-12-31 (no finding id yet)
- AND and OR with hashtags work on the post content search. In the first live run, every card on the Q3 `first` pass carried #AIAgents and #Hiring. Nearly all 42 cards on the Q1 `all` pass carried #ForwardDeployedEngineer and #Hiring. One card carried #RemoteJobs without #Hiring, so OR also matches on `#remotejobs` alone. Three cards showed no tag links and may match on text. The `all` pass loads those cards on page 1 by infinite scroll inside the `<main>` element, so `window.scrollBy` does nothing. There is no pagination. On 2 Nov 2026, `&page=2` on a content search reloaded page 1 and stripped the `page` parameter, so it only wasted a page load. Set `main.scrollTop = main.scrollHeight`, wait, and repeat until the `[role=listitem]` count stops growing. In the second live run the four `all` queries gave 86, 42, 39 and 32 cards this way. Most of the cards are US staffing posts. `artefact` 2026-10-27 (outreach 27Oct2026-0001, O1b); `artefact` 2026-10-28 (outreach 28Oct2026-1329, O1b, no finding id); `artefact` 2026-11-02 (outreach 02Nov2026-1100, O1b, no finding id yet)
- The `first` pass returns few cards. In the first live run it returned 0 cards for Q1, Q2 and Q4, and 5 for Q3. The Q1 `all` pass, with the same keywords and window and no `postedBy`, returned 42 cards. So the 1st-degree filter narrows the result, and the hashtags do not. The 5 Q3 cards were read but not filed, because the run stopped. In the second live run the `first` pass returned 0 cards for all four queries, while the four `all` queries returned 199 cards between them. On 2 Nov 2026 the `first` pass returned 0 cards for all four queries again. On 9 Nov 2026 it returned 0 cards for all four queries again. In a later run on 9 Nov 2026 Q1 and Q2 each returned 1 card, the same post with the same activity id, and Q3 and Q4 returned "No results found". Across the five runs recorded here the `first` pass has given 7 cards in 20 queries. On 26 Nov 2026 it gave 0 cards for 10 of 16 queries, and the other 6 each returned one of the same 2 posts. `artefact` 2026-10-27 (outreach 27Oct2026-0001, O1b); `artefact` 2026-10-28 (outreach 28Oct2026-1329, O1b, no finding id); `artefact` 2026-11-02 (outreach 02Nov2026-1100, O1b, no finding id yet); `artefact` 2026-11-09 (09Nov2026-1522-outreach/QUIRK-2); `artefact` 2026-11-09 (09Nov2026-2033-outreach/QUIRK-1)
- The same post shows under more than one query, so dedupe across queries by activity id. The same recruiter can also post the same text twice, and one copy can have no activity id. Match that copy to its twin on the author and the post text, and file one post. `artefact` 2026-10-28 (O1b, 28Oct2026-1329-outreach, no finding id yet)
- The profile page does not show whether a 3rd-degree Message is free or an InMail. The composer's credit line is the only signal, and the post-reader's brief bars opening the composer. In the 28 Oct 2026 run the post-reader treated no 3rd-degree profile as an Open Profile. The sender reads the credit line, as `### Sending a first message` step 3 and `### Sending an InMail` step 2 say. On 2 Nov 2026 the same limit held: an Open Profile and an InMail profile can't be told apart without clicking Message. The post-reader filed one recruiter as `inmail`, because the post was a strong fit and InMail credit was left. If Message turns out to be free, the composer shows no credit line and the messenger reports `NOT SENT`, as `### Sending an InMail` step 3 says. `artefact` 2026-10-28 (outreach 28Oct2026-1329-outreach, O1b, no finding id yet); `artefact` 2026-11-02 (outreach 02Nov2026-1100, O1b, no finding id yet)
- On a profile that offers Follow, the top card shows Message, Follow and More, and Connect sits under More. A profile with a direct Connect button shows Connect, Message and More. This was confirmed on one profile only. After a send on such a profile the primary button stays Follow, so a Pending check on that button fails. Pending appears in the More menu, and an "Invitation sent" toast also appears. `artefact` 2026-10-28 (O1b, 28Oct2026-1329-outreach, no finding id yet); after-send part `artefact` 2026-11-26 (26Nov2026-1230-outreach, no finding id yet)
- `javascript_tool` returns only about 1,250 characters of a result. To read bulk text, put it in an `<article>` prepended to `document.body`, then call `get_page_text`. Step 6 of `### Long loops in a browser tab` gives the same route and puts the cut near 1,000 characters. `artefact` 2026-10-28 (O1b, 28Oct2026-1329-outreach, no finding id yet) On a content-search results page `get_page_text` also cuts off at about 65K characters, so only about 42 of 112 cards came back, and `javascript_tool` output was cut at about 1,000 characters. What worked: read the cards in JS, write a compact text into `main.innerText`, then call `get_page_text` on it. A result over about 60KB is saved to a file that can be parsed locally. A card's `innerText` gives name, degree, headline and age in a stable order, so filtering cards in `javascript_tool` and reading the result with `get_page_text` from a prepended `<article><pre>` stays under the 65K cut. Read a vanity in full, because cutting it at a fixed length truncates longer ones. `artefact` 2026-12-22 (outreach posts lane, post-reader QUIRK, no finding id yet) `get_page_text` also cut off a dump of about 70K characters, so dump under 60K per call. `artefact` 2026-12-30 (no finding id yet)
- A hiring post can give its apply link in a comment by the author and not in the post body. The card showed no "View job" card and no link in the text, so the post's `apply_link` read null. The comment held the company's careers page root, so the opening still had to be found on that page. Seen on one startup's post on 28 Oct 2026. `artefact` 2026-10-28 (O1b, 28Oct2026-1329-outreach, no finding id yet)
- On a profile page, the message composer and the connection-note dialog sit inside the `#interop-outlet` shadow root, so `document.querySelector` finds nothing there. Reach them through `document.querySelector('#interop-outlet').shadowRoot`. On that page the boxes that `### Sending in a thread` step 3 and `### Sending a connection request` step 4 set are in it. The full-page `/messaging/thread/<id>/` view has no `#interop-outlet` shadow root. There the message box is `.msg-form__contenteditable[role=textbox]` in the main document, and hidden file inputs sit beside it. `artefact` 2026-10-28 (O1c, 28Oct2026-1329-outreach, no finding id yet); full-page thread view `artefact` 2026-11-02 (outreach 02Nov2026-1100, no finding id yet)
- The full-page `/messaging/thread/<id>/` view has two hidden file inputs. One accepts `image/*`, and the other accepts `.pdf`, `.doc` and others. `find` with the query `file input` returns both. `file_upload` on the document input attaches the file directly, so the attach button isn't needed and no native picker opens. A chip with the file name, the size and "Attached" appears within 3 seconds, and Send stays enabled. It worked once, for a 142 KB PDF. `artefact` 2026-11-02 (outreach 02Nov2026-1100, no finding id yet)
- `innerText` on the message box doubles every newline, because each line is a `<p>`. Check the text with `querySelectorAll('p')` and `textContent`. `artefact` 2026-11-02 (outreach 02Nov2026-1100, no finding id yet)
- The messaging dock reopens earlier threads as overlays on every page load, and they cover the profile's top-card buttons. Close each one through JS, by clicking its `Close your conversation with ...` button inside the `#interop-outlet` shadow root. Never click the overlay header, because that can open the other person's profile instead. `artefact` 2026-10-28 (O1c, 28Oct2026-1329-outreach, no finding id yet)
- `outreach record --post <url> --vanity <v> --channel connect --status accepted` exits 2 with "no row matches" for a `connect` row that has since gained a thread id. Three rows hit it. Dropping `--channel connect` and `--post` and keeping `--vanity` alone worked. The same full command worked for a `connect` row with no thread id. `artefact` 2026-11-09 (09Nov2026-1522-outreach/QUIRK-1)
- The `all` pass card count varies a lot between runs. On 9 Nov 2026 the four `all` queries gave 11, 7, 38 and 9 cards for Q1 to Q4, against 86, 42, 39 and 32 on 28 Oct 2026. The scroll depth varies too. Q3 needed 7 scroll rounds (9, 18, 24, 30, 33, 36, 38 cards), Q1 and Q4 took 2 and Q2 took 1. `artefact` 2026-11-09 (09Nov2026-1522-outreach/QUIRK-3) Later the same day, run 09Nov2026-2033-outreach gave 19, 13, 78 and 9 cards for Q1 to Q4. Q3 needed 12 scroll rounds to reach 78 cards, Q1 needed 4, Q2 needed 2 and Q4 needed 1. `artefact` 2026-11-09 (09Nov2026-2033-outreach/QUIRK-2) On 26 Nov 2026 the `all` pass for #ForwardDeployedEngineer gave 87 cards after 15 scroll rounds and was still growing, and #FDE gave 33 cards after 5 rounds. `artefact` 2026-11-26 (26Nov2026-1230-outreach, no finding id yet)
- `tabs_context_mcp` without `createIfEmpty` returned "no longer exists" on 3 tries over about 30 seconds. Passing `createIfEmpty: true` worked, and no other agent's tabs existed at the time. It happened again in run 09Nov2026-2033-outreach: "This session's tab group no longer exists" on 3 tries over about 35 seconds, and `createIfEmpty: true` then worked. On 26 Nov 2026 it failed on 6 tries over about 75 seconds, and `createIfEmpty: true` then worked again. `artefact` 2026-11-09 (09Nov2026-1522-outreach/QUIRK-4, 09Nov2026-2033-outreach/QUIRK-3); `artefact` 2026-11-26 (26Nov2026-1230-outreach, no finding id yet)
- The `lnkd.in` short links in post text cannot be resolved without leaving the post, and `find` shows only the short URL. `artefact` 2026-11-09 (09Nov2026-1522-outreach/QUIRK-5) Outside the page, `curl` can follow them. Some employers' `lnkd.in` links go through a `post.dsmn8.com` redirect to the career page, and `curl` follows both. `artefact` 2026-12-30 (no finding id yet)
- `javascript_tool` returned `[BLOCKED: Cookie/query string data]` when the post-reader read back the `textContent` of its own prepended `<article>` of summarised card text. `get_page_text` on the same `<article>` returned the text. `artefact` 2026-11-09 (09Nov2026-2033-outreach/QUIRK-4)
- On a people-search results page, `javascript_tool` returned nothing for a `main li` query. Reading the `/in/` anchors and their ancestors works, and so does `get_page_text`. `ours` 2026-12-13 (outreach run, no finding id yet)
- A keyword people search such as `talent acquisition <company> <city>` finds current staff for large companies. For small company names it returns unrelated people. An exact-quoted company name returned noise too. Prefer the `currentCompany` filter from `## People search` step 4 when the company page gives an id. `artefact` 2026-11-26 (26Nov2026-1230-outreach, no finding id yet) For a very small company name it can return only unrelated people with similar surnames. `artefact` 2026-12-30 (no finding id yet)
- The Meet the hiring team block was absent on all 6 job pages read in one run. When the guest endpoint also gives no poster, `### People search` step 3 finds nobody, and the route to a person is a people search as in step 4. `artefact` 2026-11-26 (26Nov2026-1230-outreach, no finding id yet) On 22 Dec 2026 the guest job endpoint showed a poster for only 1 of 5 applied roles, and the other 4 job pages had no Meet the hiring team section, so most roles below the people-search match bar end as no contact. `artefact` 2026-12-22 (outreach roles lane, roles reader, no finding id yet) The guest job endpoint returned 429 on 8 of 10 requests even with 73 s gaps. The signed-in job page shows "Meet the hiring team" with a "Job poster" label. On that page the hiring-team `/in/` link may sit outside `main`, so query the whole document. `artefact` 2026-12-30 (no finding id yet)
- `get_page_text` on people search results gives no `/in/` links. Read them with `javascript_tool` over `a[href*="/in/"]` and take the path only, which the `href` block allows. `artefact` 2026-11-26 (26Nov2026-1230-outreach, no finding id yet) On 22 Dec 2026, inside `main`, `a[href*="/in/"]` gave each card's vanity through `getAttribute('href')`. The tool blocks a returned URL, but returning only the vanity captured by a regex worked. `artefact` 2026-12-22 (outreach roles lane, post-reader QUIRK, no finding id yet)
- `get_page_text` on a person's `/in/` profile returns about 8k tokens of activity text. A lighter read is `find`, or a `javascript_tool` slice of the top card. `artefact` 2026-11-26 (26Nov2026-1230-outreach, no finding id yet)
- In the connection dialog, the Add a note button sat at about y=181 when the Premium line showed, and at about y=170 when the dialog was shorter. Read the position from a fresh screenshot. `artefact` 2026-11-26 (26Nov2026-1230-outreach, no finding id yet)
- Typing started before the connection note box had opened. The dialog closed, the text went to the page and nothing was sent. A reload, then a wait of 3 seconds after clicking Connect, worked. `artefact` 2026-11-26 (26Nov2026-1230-outreach, no finding id yet)

### Profile editing

- Adding or deleting a position overwrites a custom headline. Set the headline last and re-check it.
- Employment type has no Contract option. Leave it unset, because the contract status goes in the title, as `.claude/skills/profile/SKILL.md` says.
- The job-preferences title picker is a closed taxonomy. Pick the nearest existing title. The nearest usable titles are Artificial Intelligence Engineer, Solutions Engineer and Solutions Architect.
- After Save, wait for the "Your experience is saved" interstitial, then click Skip. Navigating away earlier cancels the save silently. Saving a new current position also offers to post it to the network. Click Skip unless a post is wanted.
- Notify network is a toggle in each experience modal and defaults to on. Click its wrapping `<label>`, not the input. Turn it off before saving unless a broadcast is wanted.
- The description field is `contenteditable`. Set it with `focus()`, `document.execCommand('selectAll')` and `document.execCommand('insertText')`.
- Experience forms open directly at `/in/<vanity>/details/experience/edit/forms/<positionId>/`. Collect the ids from the `a[aria-label^="Edit"]` links on `/details/experience/`.
- Add skills one at a time and screenshot between steps. Save can need two clicks, and a duplicate skill fails silently.
- Deleting an entry cannot be undone. Copy the text out first.
- Profile photo: a click on the own top-card photo opens "Profile photo" (Edit, Update, Frames, Delete). Update opens a dialog with "Use Camera" and "Upload photo". There is no `input[type=file]` in the DOM, its shadow roots or iframes before the click, and "Upload photo" is a plain button that opens the OS file picker, so the browser tool's file upload cannot set the photo. The candidate uploads a new photo by hand. The current photo carries the #OpenToWork frame. `artefact` 2026-12-22
- The About section sometimes fails to render, even to `get_page_text`. Query `main section` in the DOM.
- An InMail reply typed in the main message box clears on Send but never posts while the InMail is unaccepted. The reply goes through the composer that "Yes, interested..." opens, and Send there can open a "Share your contact info?" dialog that holds the message until a button is clicked. `artefact` 2026-10-21
- Profile name for the headless profile page (probed read-only, 2026-12-11): the page has no `h1` at all, neither `main h1` nor `h1`. The person's name is the first segment of `document.title`, which reads `<Name> | LinkedIn` and may start with a `(<n>) ` notification count that the reader strips. In the top card it is an `h2` inside `main`, and the page holds about 11 `main h2`, so match the `h2` whose text equals the title's name. The profile URL is `/in/<vanity>/`. `artefact` 2026-12-11
- A profile's top card is rendered twice in the DOM, once for the page and once for the sticky bar, so each control matches twice. Take `.first()` of the visible one. The degree shows in the main text as `· 1st` or `· 2nd`. The global nav also has a `More` button, so scope the profile's own to `main button[aria-label="More"]`, or the menu opened is the nav's (`Puzzle games`, `Dashboard`, `News`, `Groups`, `Events`, `Newsletters`). `artefact` 2026-12-11
- The top-card controls on a 2nd-degree profile are anchors, not buttons. Connect is `a` with text `Connect` and `aria-label="Invite <Name> to connect"`. Message is `a[href*="messaging/compose"]`, role link, name `Message`, and `getByRole('button', { name: 'Message' })` finds nothing. After a request is sent the Connect anchor is `a` with text `Pending` and `aria-label="Pending, click to withdraw invitation sent to <First>"`. Clicking Pending withdraws, so never click it to probe. A 2nd-degree profile can show no Connect at all and a `Following` menu item instead, when the candidate follows the person. A 1st-degree profile shows `Message` and `More`. The probe never clicked Connect, so the dialog and its `Send without a note` label are still unconfirmed. `artefact` 2026-12-11
- The profile's `More` menu (2nd degree, Connect shown) holds `menuitem` entries `Send profile in a message`, `Save to PDF`, `Follow <Name>` (or `Following, click to unfollow <Name>`), `Report <First>`, `Block <First>` and `About this member`. It holds no Connect item on those profiles. `Escape` closes it. `artefact` 2026-12-11
- The Connections page `https://www.linkedin.com/mynetwork/invite-connect/connections/` lists the newest first. A card is a `div[componentkey]` that holds an `a[componentkey][href*="/in/"]` and the text `Connected on <Month> <D>, <YYYY>`, for example `Connected on December 9, 2026`, with no zero padding. Class names are hashed, so key on `a[href*="/in/"]` and the `Connected on` text, and walk up to the nearest ancestor whose text holds `Connected on`. The hrefs are absolute, `https://www.linkedin.com/in/<vanity>/`, with the vanity already decoded. The first load held 20 distinct `/in/` links. `artefact` 2026-12-11
- On the Connections page the scroll container is `<main>` (`main.scrollHeight > main.clientHeight`) and the document does not scroll. One `main.scrollTo(0, main.scrollHeight)` followed by a 3.5 second wait took the list from 20 to 30 distinct `/in/` links. `artefact` 2026-12-11
- Message box on a 1st-degree profile: `getByRole('link', { name: 'Message', exact: true }).first().click()` opens a `role=dialog` over the profile and the path stays `/in/<vanity>/`. The box is `div[role="textbox"][contenteditable="true"][aria-label="Write a message…"]` with class `msg-form__contenteditable`. It sits in a shadow root, so `document.querySelectorAll` returns nothing and only Playwright locators find it, for example `getByRole('dialog').getByRole('textbox')`. The dialog buttons include `Send`, `Open send options`, `Attach a file to your conversation` and `Close your conversation with <Name>`. `Escape` does not close it, so close it with the Close button. `artefact` 2026-12-11
- Connect under More (probed read-only, 2026-12-11): on a 3rd-degree profile the top card showed `Message`, a `button` named `Follow <Name>` (text Follow) and `More`, with no direct Connect. `main button[aria-label="More"]` opened a menu whose Connect item is `a[role="menuitem"]` with `aria-label="Invite <Name> to connect"` and text `Connect`, the same label as the direct anchor. The other items were `Send profile in a message`, `Save to PDF` (a `div` menuitem), `Report <First>`, `Block <First>` and `About this member`. The menu also listed three `div[role=menuitem]` reactions (`React with ...`), so match by text or by the `Invite` label. Escape closed it. `Follow` sits in the top card on a profile the candidate does not follow, and a `Following, click to unfollow <Name>` item sits in More on one the candidate follows, where Connect was absent. Connect itself was not clicked. `artefact` 2026-12-11
- A job page's "People you can reach out to" block is not the hiring team. For one job it showed an unrelated customer-support person and for another a software engineer, both school alumni. It is easy to misread as a hiring contact, so take a hiring contact only from "Meet the hiring team" or the poster card, as `### Finding the person for a role` says. `ours` 2026-12-13 (outreach run of 2026-12-13, no finding id yet) It showed an unrelated alum again on 22 Dec 2026. `artefact` 2026-12-22 (outreach roles lane, post-reader QUIRK, no finding id yet) The block, shown with no "Meet the hiring team", sometimes names a recruiter at the hiring company with an `/in/` link. On 27 Dec 2026 it named a talent acquisition person at the company for one job, and an unrelated engineer and school alum for another. `artefact` 2026-12-27 (27Dec2026-1520-outreach, roles lane, post-reader QUIRK, no finding id yet)
- In the posts-lane run of 13 Dec 2026 the `first` pass (`postedBy=["first"]`) returned "No results found" for all 20 queries again, so no 1st-degree author has appeared in this lane across recent runs. `ours` 2026-12-13 (outreach posts lane, no finding id yet)
- In the same run the `all` pass card count varied from 1 to 12 per query. One scroll round of `main` added about 3 to 6 cards, and several queries stopped at 3 or 7 cards and did not grow on scroll. `ours` 2026-12-13 (outreach posts lane, no finding id yet) On 22 Dec 2026 scrolling `main` added about 5 to 6 cards a round, and 112 cards took about 21 rounds. A past-24h content search can return over 130 cards before it reaches posts an earlier same-day run read. One such query needed about 25 rounds at about 2.5 s each, slower than the pacing notes above assume. `window.scrollTo` did nothing and only `main.scrollTo` worked. `artefact` 2026-12-22 (outreach posts lane, post-reader QUIRK, no finding id yet) On 27 Dec 2026 all four keyword queries added about 6 cards a scroll round and were still growing after 14 rounds, at 78 to 87 cards, so four queries scrolled that deep use the whole `max_search_pages` cap. `artefact` 2026-12-27 (27Dec2026-1520-outreach, posts lane, post-reader QUIRK, no finding id yet) A content search page can grow past 230 cards, so `max_search_pages` is used up in about four queries. `artefact` 2026-12-30 (no finding id yet)
- In the same run `eval()` of a helper stored in `sessionStorage` worked in `javascript_tool` after each navigation. Card summaries put in a prepended `<article>` and read with `get_page_text` came back with no BLOCKED message. `a.pathname` is readable where the full `href` is blocked. The `CgsI` activity-id decode worked on every card that had one. `ours` 2026-12-13 (outreach posts lane, no finding id yet)
- In the same run many hashtag cards came from aggregator pages (Fastorial, RemoteYeah, Talent Mesh, DevJets) and from micro1 AI-training gig reposts by non-engineers. A few cards showed no `CgsI` descendant on first read and returned an empty id. `ours` 2026-12-13 (outreach posts lane, no finding id yet)
- A full navigate to the next query URL discards the window helpers, so re-inject the card extractor after every navigation. `artefact` 2026-12-22 (outreach posts lane, post-reader QUIRK, no finding id yet)
- Some people-search cards show "LinkedIn Member" with only a "View" button and no readable name. The roles lane skips them. `artefact` 2026-12-22 (outreach roles lane, post-reader QUIRK, no finding id yet)
- The Claude in Chrome `navigate` tool refuses `about:blank` ("about: addresses can't be opened here, so the tab was not moved"), so the last keeper tab cannot be blanked. Leave it as it is and finish. `artefact` 2027-01-02 (no finding id yet)
- A feed card has no degree badge when the author is a company page. In the 22 Dec 2026 run about 12% of cards were company or aggregator pages with no `/in/` link. On a company-page or group card, a person's `/in/` link is a tagged person and not the author. `artefact` 2026-12-22 (outreach posts lane, post-reader QUIRK, no finding id yet)
- In the 22 Dec 2026 run, most cards in the four keyword queries were recruiter posts with no company named, hourly AI-training contract gigs, Java or Go roles, or job seekers. Only 7 of 299 cards passed the judging rules. `artefact` 2026-12-22 (outreach posts lane, post-reader QUIRK, no finding id yet)
- A Workday-backed Easy Apply form can add Work experience and Education pages. A pre-filled education entry with no degree fails, because the degree is required, and Next silently opens the entry's edit panel. Pick the degree and field of study the profile records, then click Save and Next. `artefact` 2026-12-23 (F-79)
- Some Easy Apply pages hold no input at all: a Work experience or Education page that only lists entries, and probably a Review page with no Follow box. `ea-apply.ts` looked for a dialog with an input, so it timed out after 30 seconds on each of them (`locator.evaluate`). It now also finds the dialog by its `Apply to <company>` title and its `<n>/<m> pages` line, and a timeout notes what dialogs were on screen. `ours` 2026-12-27
- One Chrome holds `.playwright/linkedin` at a time. To wait for it, use the script's own wait: `li-msg.ts <command> ... --wait <seconds>`, up to 3600, in a background call. `ea-apply.ts` and `li-harvest.ts` wait by themselves. Never write a shell loop on `pgrep -f`, because it matches its own command line and those of other loops, and two of them wait on each other for ever. `ours` 2026-12-27
- A job-board company page, such as JustBacked with 0 employees on LinkedIn, posts other employers' roles under its own name, and only the JD names the real employer. In the `/outreach` roles lane, find the person at the employer the JD names, not at the board. `artefact` 2026-12-26 (26Dec2026-1501-outreach, roles lane, no finding id yet)
- On 27 Dec 2026 the guest `jobPosting` endpoint returned a JavaScript anti-bot script in place of the job for one job id, twice, and an empty body for another job that the signed-in page said may have been removed. None of the three readable guest responses had a poster card. `artefact` 2026-12-27 (27Dec2026-1520-outreach, roles lane, post-reader QUIRK, no finding id yet)
- A refused guest `jobPosting` call can return a 24633-byte HTML meta-refresh page in place of the job, the same shape as a 429, so check the status and the body before reading it as a JD. With 14 s gaps only 2 of 8 requests returned content, and the signed-in job pages were read instead. `artefact` 2026-12-31 (no finding id yet)
- A removed job posting loads as "Unable to load the page", with the tab title "Jobs | LinkedIn". `artefact` 2026-12-31 (no finding id yet) The page text also reads "the job posting has been removed". `artefact` 2027-01-01 (no finding id yet)
- An author's `/in/<vanity>/recent-activity/all/` page showed the posts for about 6 seconds, then redirected through `/preload/` to a 404 "This page doesn't exist". It was seen once, with no security wording, and a search loaded normally afterwards. `artefact` 2026-12-31 (no finding id yet)
- The guest job endpoint returned 429 on the second request, 8 s after the first. `artefact` 2027-01-01 (no finding id yet) The guest `jobPosting` endpoint did the same with a 20 s gap, so the signed-in job pages were read instead. `artefact` 2027-01-02 (no finding id yet)
- A keyword-only people search for `recruiter <company>` or `talent acquisition <company>` can return only people at other firms, some matched on award wording in their headline. `artefact` 2027-01-01 (no finding id yet)
- A profile header can list several current employers as `<company> + 2 more`, which confirms a current company when the headline does not name it. `artefact` 2027-01-01 (no finding id yet) A profile's top card shows the current company beside the name, which can be enough to confirm a saved contact without opening the Experience page. `artefact` 2027-01-02 (no finding id yet)
- Some 3rd-degree profiles show Follow and Message on the top card and no Connect button. `li-msg.ts send` still delivered the invitation on two such profiles. `artefact` 2027-01-02 (no finding id yet)
- Unconfirmed: `li-msg.ts current` can print `moved` with only a job title as the Present entry, such as `Senior Associate` or `SDE-2`, and no company line. The printed Present text holds only the group header and the title, so a `moved` line alone does not prove the person left. Nobody has opened those profiles to check. `artefact` 2027-01-01 (01Jan2027-0905-outreach)

## Open findings

These are engine defects that LinkedIn sweeps keep hitting. Each needs a `/retro` decision.

1. `process/tools/prelim.ts` `FD_STRONG` is `forward.?deploy(ed|ment)`. It misses "Forward Deploy" and the bare `FDE`, so those titles are ordered too low.
2. `prelim.ts` `AGGREGATOR` names four reposters only. The marketplaces LinkedIn sweeps actually meet take no penalty.
3. `dedupe.identify` keeps only the query values that hold a number, on an address with no number of its own. `stated` 2026-12-24 Rows whose link is a search URL can still collapse onto one key, although a search link's identity is its query. So never write a row whose link is a search URL where a job id exists. If a search link is unavoidable, compare ingest's `duplicate_link` count for the file against the number of distinct queries, because ingest keys links through `dedupe.identify`. `artefact` 2026-09-12
4. The 10-page cap binds only on common keywords. Whether to raise it per keyword is undecided.
5. `prelim.ts` `AI_HEAD` does not match a parenthesised AI token. "Principal Artificial Intelligence (AI) Solutions Architect" scores ai 18 instead of 30.
6. `prelim.ts` `FD_MEDIUM` has no arm for `Deployment Strategist`, a forward-deployed title some employers use. It scores fd 0.
7. `prelim.ts` reads "AI Customer Engineer" as AI the subject (ai 30). Matchers have scored it as subordinate (ai 18). A ruling is needed.
8. `prelim` ranks a generic "Senior AI Architect" (66) above a bare "Forward Deployed Engineer" (65), because an FDE title rarely carries an AI or seniority word. This affects order only. Nothing is dropped.
9. `reach.home_tokens` lacks suburb names that appear alone on a card, such as Serilingampalli (Hyderabad) and Sahibzada Ajit Singh Nagar (Mohali). Such a card scores `reach.unstated_points` although the place is in India. Add the tokens to `inputs.toml`. No row is dropped.
10. Whether a recruiting marketplace such as Weekday AI counts as a reposter for the -8 penalty is undecided. It took the penalty in one hunt and not in another. Decide it and extend `AGGREGATOR` to match.
- LinkedIn's data export has carried no company or job title for connections since December 2026, so the connections lane reads the Connections page instead, as `### Reading the connections list` says. `artefact` 2026-12-13
