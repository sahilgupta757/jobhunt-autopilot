# Abroad hunt: a weekly rotation, a few countries a night

Asked for by the candidate in chat on 2027-01-01: "search properly and apply a few in a country before moving on to next country, if rotation throughout the week makes more sense, then do that." They approved this design the same day ("Yes, build it"), and the US part separately ("ok").

## Why

Reading 7 roles in each of 14 countries gave about one application a country, and the sweep left out roles unread to keep the countries even. The aim is more applications for the same reading.

## Goals

1. Two slots a night from a weekly table. A slot is one country, or a few small ones together.
2. Up to `rows_per_slot` roles read in a slot, the best titles first, in steps. A slot ends at `applications_per_slot` applications, or when its roles run out.
3. US remote roles every night, from one LinkedIn search for adverts that name India, worldwide or contractors. Up to `remote_rows` are read.
4. Naukri and the country portals work the same night's countries.
5. Oman is out of scope. The US is in scope for remote work that can be done from India.

Non-goals: on-site US roles; catching up a night the Mac slept through. Anti-goals: lowering a score floor or sending a form that is not clean to reach the number.

## Approaches

- Four runs a night, an hour apart. LinkedIn's limits are per day, so they split the same reading and pay four start-ups.
- All fourteen countries every night, in batches. About one application a country.
- **A weekly rotation (picked).** Depth in each country. Some roles are up to a week old when they are found.

## Constraints

- Ten search pages an hour, 66 a day and 250 job views a day. A run takes at most half of the views the day has left, and a slot its share of them.
- No LinkedIn row is applied to while the sweep holds the Chrome profile. So one call reads one step, closes Chrome and exits, and the applications go out before the next call.
- The engine names no candidate and no country. The week lives in `[abroad]` of `inputs.toml`.

## Left to the builder

The step size (15), the pages a country gets (from `pages_per_run`), and the state file in the session folder.
