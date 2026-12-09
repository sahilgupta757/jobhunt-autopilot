# Lane notes

What this candidate's hunts have learned about each lane, in the candidate's field. This file is optional and the engine reads nothing from it. A hunt that works a lane reads its section before it chooses search phrases, and `/retro` adds a line here when a run proves a fact about a phrase or a title. The site mechanics stay in `process/runners/<lane>.md`. Tag each line `stated`, `artefact` or `ours`, with its date.

## linkedin

- Search phrases: which keywords return real roles, which return noise, and which to retire. Example: `"<phrase>" returns mostly <unrelated roles>. artefact <date>`
- On-phrase patterns: a hand-written pattern for a keyword that needs one belongs in `[search.on_phrase]` of inputs.toml, with the reason here.
- Job-preferences titles: the nearest usable titles in LinkedIn's closed taxonomy for this candidate.
- Ranking gaps: titles the `[prelim]` lists rank too low or too high, to settle in `/retro`.

## workatastartup

- Lanes that paid off, and lanes to skip. The extra lanes searched on every run are `search.waas_extra_lanes`.

## uplers

- The nearest job-function options for this candidate's target titles.
