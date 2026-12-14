# Match rubric

The matcher reads this file through `engine.ts profile digest`. It defines the two parts of the match
score that depend on the target role, and the hard filters that belong to this candidate alone. R1 of
`process/instructions.md` holds the rest: reach, level, stack, semantic, the decision table and the
shared hard filters. The ledger keeps the columns `fd_30` for part 1 and `ai_25` for part 2, whatever
the role. Their labels and the card-title tiers that prelim uses are under `[match]` in `inputs.toml`.
`/profile` writes this file in build mode, from the candidate's target roles.

Write each part as what the JD must say the role does to earn the points, and what earns nothing.
Score the work the JD describes, never the title. Tag each rule `stated` or `ours` with the date.

## Part 1 (`fd_30`, out of 30): set me

The core of the target work. For example, for a chartered accountant aiming at financial reporting:
owning month-end close, consolidation and statutory reporting under Ind AS or IFRS earns the most;
bookkeeping or data entry alone earns little.

## Part 2 (`ai_25`, out of 25): set me

The second thing the candidate wants the role to hold. For example: statutory or internal audit,
direct and indirect tax (GST, transfer pricing), or FP&A and business partnering.

## Hard filters

Each line is a hard filter in R1, read with the shared ones. Leave the list empty when there are none.

## Not building

What still passes the `not building` deal-breaker (`deal_breakers.work_not_wanted`), whatever the title.
