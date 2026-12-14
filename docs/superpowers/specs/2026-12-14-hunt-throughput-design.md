# Hunt throughput: score everything a hunt finds

Agreed with the candidate in chat on 2026-12-14, after /retro the same day. The candidate changed the
proposed 120 to 80 and the 3-day posting cutoff to 7 days.

## Why

Hunts harvested far more roles than they scored. The 14 Dec morning `--linkedin-ex` hunt kept 111 roles,
scored 30 (`budgets.extract` / `budgets.triage`) and left 81 at `new`, none with a saved JD. Several
scheduled hunts also did not run at all: they met an open /retro or hunt and quit, or hit the usage limit.

## Goal

Every role a hunt keeps is scored in that hunt. Auto-apply then goes through two cutoffs, the posting date
first and the score second. Rows that pass both but miss the apply cap wait for the next hunt. Only rows
that need the candidate go to /retro, as today. The candidate can add scheduled runs for more volume.

Non-goals: no prelim cut (prelim only orders, it never drops); the score rule is unchanged; Naukri's
30–40 rows a run is unchanged.

## Approaches considered

- A. Raise the per-hunt caps and cap the finds to match (picked). More scoring calls per hunt, nothing left unscored.
- B. Harvest less with the caps unchanged. Cheaper, but loses roles.
- C. Drop low-prelim rows before extraction. Cheapest, but about 1 in 10 low-prelim rows worked so far ended applied.

## Design

1. `budgets.extract` and `budgets.triage` = 80, `budgets.apply` = 20 (candidate's numbers).
2. New key `budgets.find` = 80: the most rows one hunt keeps from one lane's sweep. The LinkedIn harvest
   keeps at most `budgets.find` rows a lane, taken in turns across the queries, newest posting first. (The
   job-view share exists only on `master`; the candidate's running branch reads JDs from the guest endpoint, and
   a row whose JD the harvest could not read goes to the matcher as before.) Naukri search and the boards keep their own `max_rows_per_run`.
3. New key `budgets.apply_posted_within_days` = 7: at the start of each hunt, `ingest age` skips an open
   unapplied row (`new`, `extracted`, `scored`, `ready`) whose `posted_at` is more than that many days old,
   with the note `posting older than <n> days`. A row with no `posted_at` passes on score alone.
   `override=yes` rows are left alone. Held rows keep their own ageing rule.
4. Scheduled tasks: keep 08:30 `--linkedin-ex` and 11:00 / 23:00 `--linkedin-ea`. The twice-daily Easy Apply
   run also works `--remote-boards` (Easy Apply keeps about 25 roles, the boards up to 60, so the pair fits
   under 80; Naukri's 40 plus 60 would not). Every scheduled hunt that finds a /hunt, /outreach or /retro session open
   checks again every 10 minutes for up to an hour before it stops.

## Expected before / after

Before: about 30 roles scored per LinkedIn hunt, the rest left at `new` without a JD; at most 10 applications a hunt.
After: every kept role is scored in its hunt (up to 80 a lane a run); up to 20 applications a hunt; queued roles more than a week past posting are skipped rather than
applied late. Fewer runs lost to an open sitting.
