---
name: retro
description: Runs when the candidate chooses, never inside a hunt. /retro is the only command that asks the candidate anything. It settles what is held, answers the Gmail and LinkedIn inboxes, gives suggestions and co-applies the rows held at a human step. It gathers everything first and sends all its questions in one numbered message. A bare /retro runs all four parts. /retro --held, --comms, --setup and --coapply, one or more, run only those parts, always in the order held, comms, setup, coapply.
argument-hint: "[--held] [--comms] [--setup] [--coapply]"
disable-model-invocation: true
allowed-tools: Read, Write, Edit, Grep, Glob, Agent, Bash(node process/engine.ts:*), Bash(node process/tools/li-msg.ts:*), Bash(git status:*), Bash(git log:*), Bash(ls:*)
---

# /retro

The whole procedure is section R10 of `process/instructions.md`. This file only says where to start.

1. Read `CLAUDE.md`.
2. Run `node process/engine.ts profile`. If it exits 2, stop and tell the candidate why.
3. Follow R10 from "Start". It has the fixed order of a sitting and every rule the sitting follows.

## Flags

Each flag selects one part of R10. A bare `/retro` runs all four, in this order. One or more flags run
only those parts, in the same order. Log the flags in the go-ahead line, as Start step 2 says.

1. `--held` runs "### Part 1: held items": the fold, the held rows, the stuck items and the findings
   questions.
2. `--comms` runs "### Part 2: communications": Gmail and LinkedIn read together, the reply loop and
   the prospect questions.
3. `--setup` runs "### Part 3: suggestions": the profile, strategy, keyword and hunt setup suggestions.
4. `--coapply` runs "### Part 4: co-apply", once called pair application, for rows held at a human step.

A hunt never runs `/retro`. The candidate runs it when they choose.
