// The people lane's searches: one title, one field word and one place each, from the profile's [prospect] keys. Pure: the caller
// reads the log of past searches and prints the result. Nothing here knows any field of work, which is the profile's to say.

export interface PeopleQuery { key: string; title: string; field: string; place: string; page: number; url: string }

// Which location_order entry each search of a run takes. The best place gets two in five, and REST shares one among the entries after the third.
const REST = -1
const SLOTS = [0, 1, 0, 2, REST] as const
const FIRST_REST = 3
const MAX_PAGE = 5   // a mix used more often than this starts again at page 1

export const peopleKey = (title: string, field: string, place: string, page: number): string => [title, field, place, page].join('|')

// The searches of one run. `past` holds the keys of earlier searches, oldest first. Each pick is the least recently used one, and the
// run's own picks count as used, so a run never repeats a mix while another is free.
export function peopleQueries(
  p: { people_titles: string[]; people_fields: string[]; location_order: string[]; people_queries_per_run: number }, past: string[],
): PeopleQuery[] {
  const log = past.map((k) => k.split('|')).filter((k) => k.length === 4).map(([title, field, place]) => ({ title, field, place }))
  const entries = p.location_order.map((e) => e.split('|').map((w) => w.trim()).filter(Boolean)).filter((e) => e.length)
  if (!entries.length || !p.people_titles.length || !p.people_fields.length) return []
  const lastAt = (test: (x: { title: string; field: string; place: string }) => boolean): number => log.findLastIndex(test)
  const entryAt = (e: string[]): number => lastAt((x) => e.includes(x.place))
  const oldest = <T>(xs: T[], at: (x: T) => number): T => xs.reduce((a, b) => (at(b) < at(a) ? b : a))
  const out: PeopleQuery[] = []
  for (let i = 0; i < p.people_queries_per_run; i++) {
    const slot = SLOTS[i % SLOTS.length]
    const rest = entries.slice(FIRST_REST)
    const entry = slot === REST ? (rest.length ? oldest(rest, entryAt) : entries[0]) : entries[slot % entries.length]
    const place = oldest(entry, (w) => lastAt((x) => x.place === w))
    const mixes = p.people_titles.flatMap((title) => p.people_fields.map((field) => ({
      title, field, used: log.filter((x) => x.title === title && x.field === field && x.place === place).length,
      inRun: out.filter((q) => q.title === title).length * 2 + out.filter((q) => q.field === field).length,
      last: lastAt((x) => x.title === title),
    })))
    const m = mixes.reduce((a, b) => (b.used - a.used || b.inRun - a.inRun || b.last - a.last) < 0 ? b : a)
    const page = (m.used % MAX_PAGE) + 1
    out.push({ key: peopleKey(m.title, m.field, place, page), title: m.title, field: m.field, place, page,
               url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${m.title} ${m.field} ${place}`)}${page > 1 ? `&page=${page}` : ''}` })
    log.push({ title: m.title, field: m.field, place })
  }
  return out
}
