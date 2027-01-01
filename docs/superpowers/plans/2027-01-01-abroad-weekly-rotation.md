# Abroad weekly rotation: implementation plan

**Goal:** `/hunt --abroad` works two slots of countries a night in depth, plus US remote roles.
**Spec:** `docs/superpowers/specs/2027-01-01-abroad-weekly-rotation-design.md`. Worked in this session. The repo takes no tests, so each task is checked by a typecheck and a scratch simulation.

## Global constraints

No test files. The engine names nobody. Numbers live in `inputs.toml`. Without `abroad.week` the older `first` and `rotate` search works as before.

## Review focus

1. A run that crosses midnight keeps the slots of the day it started.
2. A noon run with few views left still reads some of each slot.
3. A failed or refused call does not loop for ever, and does not leave the hunt unable to close.
4. A portal role in another night's country is not marked as seen.
5. Two rows with one company and title in two steps stay one row.

## Tasks

- [x] 1. `process/constants.ts`, `process/lib/abroad.ts`, `inputs.toml`: parse `week`, `rows_per_slot`, `applications_per_slot`, `remote`, `remote_rows`, `remote_terms`. `slotsOn(a, at): Slot[]`, `placesOn(a, at): AbroadPlace[]`, `runStart(S): Date`. Remove `rows_per_place`, `applications_per_place` and the batches, which the week replaces.
- [x] 2. `process/tools/li-harvest.ts`: one call reads one step. State in `<S>/.li/abroad.json`. Last line `LH-NEXT more <slot>` or `LH-NEXT done`.
- [x] 3. The remote search: `f_WT=2`, the titles AND `remote_terms`. A row whose advert names none of the terms is dropped before scoring.
- [x] 4. `process/tools/session.ts`: the application turns count by slot, `slotCount(S, places)`, and the tick is not `drained` while a step is left.
- [x] 5. `naukri.ts` and `country-boards.ts`: tonight's places only.
- [x] 6. Docs: `instructions.md`, `contracts.md`, the hunt and profile skills, `CLAUDE.md`, the example inputs, the profile and the nightly prompt.
- [x] 7. Simulate the seven nights and the edge cases above, then run one small live search.
