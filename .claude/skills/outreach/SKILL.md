---
name: outreach
description: Writes first contacts on LinkedIn, in lanes. The roles lane finds one person at each applied or held role above the bar. The posts lane searches LinkedIn posts for open roles and judges each one. The people lane searches LinkedIn for people who can hire in the candidate's field and sends them bare connection requests. The connections lane drafts messages to existing connections for /retro. /outreach runs every live lane. /outreach --roles, --posts, --people or --connections runs one, and --connect-only sends bare connection requests with no note from the roles, posts and people lanes. It drafts, sends within the prospect caps, checks which requests were accepted and withdraws stale connection requests, in one run. It is AFK, asks nothing and never sends email. It does not touch the inbox, because /retro reads, drafts and sends every reply. /outreach status prints a read-only report. /outreach --dry-run runs the whole flow, with or without a lane flag, and sends nothing.
argument-hint: "[--dry-run | --roles | --posts | --people | --connect-only | --connections | status]"
allowed-tools: Read, Grep, Glob, Agent, Bash(node process/engine.ts:*), Bash(cp -R my-sessions/ledger:*), Bash(node process/tools/li-msg.ts:*), Bash(git status:*)
---

# /outreach

The procedure is R14 in `process/instructions.md`. This file only says where to start.

## Before anything else

1. Read `CLAUDE.md`.
2. Resolve the profile with `node process/engine.ts profile`. If it exits 2, stop and tell the candidate why.

## /outreach

Open `process/instructions.md` and follow R14 in order. `/outreach` runs steps O0, O0b, O1e for `people`,
O1b for `posts`, O1a for `roles`, O1d for `connections`, O1c and O3, in one run folder, each for the lanes it keeps. Each step names who does the work, which model it runs on
and the exact commands. `stated` 2026-11-10

Invoking `/outreach` is the go-ahead for finding a person for each due role, searching the posts, searching for people who can hire, and drafting and sending the drafts in O1c. With `prospect.messages_wait` at `true` the run sends only bare connection requests, and every written message waits for `/retro`. `stated` 2027-01-02 The run
never asks the candidate anything. It never reads the mailbox or sends email, and a post's email
address becomes an `email` finding that `/retro` settles. The inbox belongs to `/retro`, which reads
every thread, drafts the replies and sends each one after the candidate says send. If `outreach open`
refuses, because a security cooldown is running, report its `STOP:` line in
chat and stop, because no run folder exists. An open retro run only prints a `WARN:` line, so the run
goes on and the parent logs that line. `stated` 2026-11-25 The run ends with `outreach close`. Report its line, the
`prospect send` line and any `STOPPED` line. `stated` 2026-11-02 That close also files the run's sends onto
existing prospects, with no go-ahead and no question, and the run still never reads the mailbox or the
LinkedIn inbox. `stated` 2026-11-30

`--connect-only` changes the `roles` and `posts` lanes, and the `people` lane always works that way. Each person who is not a connection gets a bare
connection request with no note, sent in O1c by `li-msg.ts` in the candidate's location order, and the
run stops at the first LinkedIn limit notice. `--connections` runs the `connections` lane alone, which
drafts messages to existing connections. The run never sends them, and `/retro` does after the candidate
says send. Every run first checks which sent requests were accepted, in O0b. `stated` 2026-12-10

You are the orchestrator. You dispatch the agents each step names and you never do their work. The
post-reader runs O1a in roles mode, O1b in posts mode, O1e in people mode and O1d in connections mode, and the messenger runs
O1c for the noted items.

If `outreach lanes` exits 2, or the flag's lane is not live, the skill reports in one line and stops, as O0 step 2 says. You open no browser page, and you never send a
message or an invitation yourself. Name the model on every Agent call, as each step says. File every
stop as `### When a step stops` in R14 says.

## /outreach --dry-run

`--dry-run` runs O0 to O3 on a copy of the ledger and never sends a message, an InMail or a connection
request. It combines with `--roles`, `--posts`, `--people`, `--connect-only` and `--connections`. It still takes the run folder and respects the
security cooldown. Follow R15 of `process/instructions.md`. The run ends by saying that nothing was sent,
listing what would have gone out and telling the candidate that `/outreach` without the flag runs it
live. `stated` 2026-11-26

## /outreach status

Read-only. Change nothing and dispatch no agent. Print prospect counts, the budget and the cooldown,
and nothing about the inbox.

1. Find the newest `my-sessions/*-outreach/notes.md` with Glob. If Glob finds none, print that no
   outreach run folder exists and carry on to step 3. Otherwise read its front-matter with Read.
2. Print the `phase` field. If `phase` is `closed`, print the four counts `replied`, `held`,
   `declined` and `skipped`, and the last `outreach closed:` line under `## Log`, which also holds the
   `accepted` and `withdrawn` counts. If `phase` is `running`, say the counts arrive at close, and
   print no counts. The counts are written only by `outreach close`.
3. Run `node process/engine.ts --ledger my-sessions/ledger outreach lanes 2>&1` and print the lanes on one line. Then run `outreach roles` the same way and print only its first line, the `roles due` count. If either exits 2, print its reason and carry on.
4. Run `node process/engine.ts --ledger my-sessions/ledger outreach budget 2>&1` and print its lines.
   If it exits 2, print its reason and carry on.
5. Run `node process/engine.ts --ledger my-sessions/ledger outreach cooldown 2>&1` and print its line.
   It prints `clear`, or `until <time>` and exits 2 while the cooldown runs. Exit 2 is the answer, not
   an error.

## Arguments

`status`, `--dry-run`, `--roles`, `--posts`, `--people`, `--connect-only` and `--connections` are the arguments. A bare `/outreach` runs every live lane. Any other argument gets a one-line reply naming the seven, and the run does not start. `--connect-only` together with `--connections` gets the same reply. `stated` 2026-11-10, the two new ones `stated` 2026-12-10
