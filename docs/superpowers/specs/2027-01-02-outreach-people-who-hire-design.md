# Outreach to people who can hire: design

2 January 2027. Status: waiting for the candidate's approval. Lines marked `ours` are the designer's calls. The rest is the candidate's.

## Why

The candidate wants outreach to reach people who can actually hire them, so that a reply has a better chance of being a good one. Today it
starts from roles the hunt already applied to and often reaches a peer who can only point elsewhere. Referrals on roles already applied to are
not worth the effort. Hunts and outreach are separate things.

What the ledger shows so far, with small samples:

| | |
|---|---|
| Requests to authors of hiring posts, sent by 26 Dec | 14 of 18 accepted |
| Requests to people found for a role, sent by 26 Dec | 6 of 13 accepted |
| First messages to new people who accepted | 6 of 24 replied |
| First messages to old connections, before 2 Jan | peers 7 of 24, recruiters and HR 2 of 7, other managers 2 of 6, founders and heads 0 of 2 |

Senior people are almost untested. This design tests them.

## Goals

1. Find founders, CEOs, CTOs, heads, engineering managers and HR people who could hire the candidate, with no link to any application.
2. Send each a connection request with no note. After they accept, ask whether there is an opening in their team or company.
3. Write to existing connections who are senior or in HR, in the same way.
4. Keep everything that depends on a person's field in their profile. The same engine serves a candidate in accounting, for whom peers
   are useful, and one in software, for whom they are not.

## Non-goals

- No change to hunts, to replies, to InMail or to email.
- No second message to someone who did not answer. `ours`
- No search for recently funded startups. Look at it again after three weeks if replies from search are weak.

## What would make it a failure

- A message goes out that the candidate has not seen.
- Requests go to people outside the candidate's field.
- LinkedIn restricts the account.
- A candidate who changes nothing sees different behaviour after an update.

## Approaches considered

1. **Search by title, field and city (chosen).** One search shows about 10 people. It cannot tell who is hiring.
2. **Hiring posts by senior people (chosen, with 1).** They are hiring for certain, but rare: of about 2,340 cards read, about 50 had an
   author with a senior title and 4 of those were kept.
3. **Founders of recently funded startups (later).** A good sign of hiring, at one search per person and the most work to build.
4. **One person per applied role (today's way, switched off for this candidate).** Most job pages name nobody, and a search finds one company's
   people only.

## How it works

### The new lane, `people`

`people` joins `constants.OUTREACH_LANES`. It runs when it is in `prospect.live_lanes`, and `/outreach --people` runs it alone. `--connect-only`
covers `roles`, `posts` and `people`, each only when live. In this candidate's profile `roles` leaves `live_lanes`. The `roles` code stays.

**Building the searches.** The engine prints the run's searches with a new read-only command. Each is one title, one field word and one
place, as plain keywords.

- Titles come from `prospect.people_titles` and field words from `prospect.people_fields`.
- Places come from `prospect.location_order`, which already holds the candidate's preferences, best first. There is no second list of places.
- A run makes at most `prospect.people_queries_per_run` searches, 5 by default. With five, the first place entry gets two, the second gets
  one, the third gets one and the remaining entries share one in turn. An entry with several places, such as the list of countries, takes
  the next one each time. `ours`
- LinkedIn cannot search people by remote work. For the `remote` entry the search uses the word "remote" and no city, and the card's
  location is not held against the person. `ours`
- The engine remembers each search and its date in the ledger and picks the least recently used mix. When a mix comes round again it reads
  the next results page. `ours`

**Judging a person.** A reader on Sonnet reads the result cards. A person is kept when all of these hold:

1. Their current title is in `prospect.senior_terms` or `prospect.recruiter_terms`.
2. Their headline or company shows the candidate's field, by `prospect.field_terms`. A title that names the field by itself, such as "CTO"
   for software or "finance controller" for accounting, passes. A bare "Founder" does not pass without another sign.
3. The company is not in `search.blocked_companies`, which holds the current employer too.
4. `outreach check` is clear, so nobody is contacted twice.

5. On a city or country search, the card's location is in one of the `location_order` entries. A missing location passes. `ours`

When the card leaves rule 2 open, the reader may open the profile, for at most 8 people a run and within `profile_views_per_day`. Still unclear means
skip. At a large company it prefers the manager or head of the relevant function, or HR, over the chief executive. `ours`

A company the candidate has applied to is allowed. No message ever mentions the application.

### Hiring posts

The posts lane keeps its rules. The author of a kept post counts as a hiring contact whatever their title. Posts by senior authors are sent
first, then posts by HR, recruiters and others.

### Order and limits of a morning run

1. Check acceptances and withdraw stale requests, as now.
2. Run the people searches, then the post searches. LinkedIn work is capped at 10 searches in any hour, and 5 and 4 fit. `ours`
3. Send bare requests: kept posts first, then people from search, each in the candidate's place order. `ours`

This candidate's `connect_only_per_run` goes from 20 to 10, so a run sends about 10. No LinkedIn cap goes up: 20 a day, 70 a week and 150 pending stay.

### Messages

Every first message is a draft until the candidate approves it in /retro: "I need to have the control myself because this is a human level
interaction". Today a bare `/outreach` started by hand can still send a first message, or a request with a note, without approval. A new
setting, `prospect.messages_wait`, closes that. When it is `true`, every `/outreach` run sends bare requests only, as `--connect-only` does now, and an
author or person who is already a connection is queued for a draft. Missing means `false`, which is today's behaviour. This candidate's is `true`. `ours`
Standing rule 9 is reworded for the setting, and its definition of a prospect gains a person found by the people lane.

- The 09:05 run drafts up to 10: new people who accepted first, then existing connections.
- With peers off, existing connections are picked by seniority and field: senior people in the field first, then HR and recruiters, newest
  connection first. A senior person whose title and headline do not show the field is left out. HR and recruiters need not show it. Applied
  roles play no part. With peers on, selection works as it does today. `ours`
- The approved wording lives in the profile's `reply-rules.md`, because it names the candidate's target role:

  > Hi <first name>, thanks for connecting. I am looking for a <target role>. Is there an opening in your team or elsewhere at <company>? If
  > someone else handles hiring, could you point me to them?
  >
  > Regards,
  > <candidate's name>

- "Thanks for connecting" is left out for an old connection. For a recruiter or HR person the last question is left out. `ours`
- The author of a hiring post has a known opening. Their message names the role in their post and attaches the resume, with the job link when the
  post had one, as the candidate asked on 23 December. The connections lane's ban on both stays for everyone else, and the rule text says so. `ours`
- /retro takes new people who accepted before older drafts, where today it takes the oldest first. Its caps stay at 10 a sitting and 50 a week. `ours`
- In /retro each draft shows the person's title, company and how they were found.

### Peers as a setting

`prospect.contact_peers` is `true` or `false`. Missing means `true`. This candidate's is `false`. `true` keeps the lane as it was before `senior_terms`:
any connection at a company with an applied or held role, then recruiters. `false` limits it to `senior_terms` and `recruiter_terms`. Someone who
accepted a request is always drafted to, because a lane already chose them.

### Settings

| Key in `[prospect]` | Meaning | When missing |
|---|---|---|
| `contact_peers` | Peers may get messages | `true` |
| `messages_wait` | No first message or note goes out before /retro | `false` |
| `people_titles` | Titles to search for | the `people` lane stops with one line naming the key |
| `people_fields` | Field words added to a search | same |
| `field_terms` | Words that show someone is in the field | no field check |
| `people_queries_per_run` | Searches in one run | 5 |

`senior_terms`, `recruiter_terms` and `location_order` are used as they are. The example profile carries each key with a neutral comment and examples from
two fields, and its `live_lanes` does not change. First values for this candidate, all `ours`: titles CTO, founder, head of engineering, engineering manager,
director of engineering and technical recruiter; fields AI, SaaS, software and backend.

### Measuring

The ledger keeps how each person was found after they accept and get a message. Today that is lost, because the row's lane turns into
`connections`. The dashboard's Outreach group gets one more campaign, People search, with requests, accepted and replied. After three weeks, compare
search, posts and existing connections. If fewer than 1 in 10 messages to people from search get a reply, bring back the funded-startup idea. `ours`

### Files kept in step

`my-profile/inputs.toml` and `reply-rules.md`, the example profile, `process/constants.ts`, `process/tools/outreach.ts`, `process/tools/connections.ts`,
R14, `process/contracts.md`, the LinkedIn runner, the post-reader agent, the outreach skill, `CLAUDE.md`, the dashboard campaign, and the prompts of
`nightly-connection-requests` (06:18) and `daily-connections-read` (09:05). Their times stay. `npm run typecheck` passes. The repo takes no tests, so
check by a dry run on a copy of the ledger.

### The prompt for a second candidate

After the change is pushed, the candidate gets one prompt to pass on to someone who runs the same engine in another field. It pulls the update, asks who
that person wants to reach, whether peers help them, and which titles, field words and cities fit, then fills in only those keys and shows the searches
before anything runs. It is given in chat and not stored in the repo.

## Left to the builder

Names of the new commands, the shape of the search record in the ledger, how the found-by value is stored, and the dashboard layout within
`docs/dashboard-design.md`.
