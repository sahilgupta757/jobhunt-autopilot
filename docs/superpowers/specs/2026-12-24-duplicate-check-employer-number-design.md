# Duplicate check: the employer's job number decides

Status: live since 2026-12-24.

## Why

The check must never send the same opening twice and never lose a real one. Today it fails the second
part in two ways.

1. It cuts a company-site link at the `?`. Some sites keep the job number there, so every job on such a
   site looks like the same job. 5 of 609 applications are recorded this way.
2. A job with the same company and title as an earlier application is left out during the search. Nobody
   opens the employer's page, so a new job number is never seen, and the job is not logged.

## Decided by the candidate, 2026-12-24

- The rule must not depend on what a site calls its number.
- Same company, same title, different job number: apply.
- The number shown on the employer's own page decides, not one in the link alone.

## Goals

- A generic address such as `careers.example.com/job?jobid=123` keeps its number.
- Each application on a company site saves the employer's job number.
- A same-title job on a company site reaches the employer's page when the numbers can be compared.

## Not goals

- Easy Apply, Naukri, Hirist and Uplers keep today's rule. They show no employer page.
- No question to the candidate for each job.

## Must not happen

- The same employer number is sent twice, whatever the title or link says.
- A missing number is read as a different number.

## Behaviour

### The link

- An address that already holds a number works as today: the part after the `?` is dropped.
- A generic address keeps every value after the `?` that holds a number, whatever its name, in a fixed
  order. The full link is saved beside it.
- All kept numbers equal: the same job, so it is blocked. Any different: the link does not block, and
  the next checks decide.

### The employer's number

The applier reads it from the employer's page, before it types anything.

| Number on the page | Result |
|---|---|
| Same as an earlier application at that employer | Blocked, even if the title or link differs |
| Different from every same-title application at that employer | Applied |
| Not shown, or missing on a same-title application | Blocked, as today |

### The search

A same-title job is kept only when it applies on a company site and every earlier same-title application
at that company has a saved number. It carries a note that the employer's number decides. Any other
same-title job is left out as today, but the run now counts it, so the loss is visible.

### Older applications

- The number is filled in from the application folder where it is recorded clearly. The rest stay blank.
  About 70 of 560 folders mention an id. The gain is therefore small at first and grows with each
  application.
- The links that were cut are corrected where the number can be found. Otherwise company and title decide.

## Approaches

1. **Link rule only.** Smallest. Rejected: same-title jobs are still left out in the search.
2. **The employer's number decides.** Picked by the candidate. It costs some extra pages opened in a hunt.
3. **As 2, but held for the candidate each time.** Safest against looking like a repeat applicant.
   Rejected: more questions and later applications.
4. **A list of known number names.** Rejected by the candidate: the next site uses another name.

## Known limit

A same job with a changed link number, a reworded title and no number on the employer's page can still go
out twice. A board's own job number still catches it when the same listing returns.

## Checking it

The repo takes no tests. Before it goes live, the old and new checks run over every past application on a
copy of the ledger, and the candidate sees each result that changes. Then the typecheck runs. It goes
live only when no hunt or applier is running.

## Left to the builder

Column names, the command option that carries the number, and how the search passes its note on.
