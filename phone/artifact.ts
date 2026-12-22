// The private phone page for interview prep. The content is what the phone copy uses, so every question, card and term that
// holds pay is dropped first, and a pay figure left over stops the run. It uploads nothing: the /phone-prep skill does that.
//   --status  compares the prep with the last version put online, and writes nothing
//   (none)    writes my-phone/artifact: the page as it is, and prep.json with one record per line
//   --live    records that my-phone/artifact is now online, so --status compares with it
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OUT, ROOT } from './lib.ts'
import { preparedPrep } from './prep.ts'

type Row = { type: string; id?: string; [k: string]: unknown }
const PAGE = join(ROOT, 'phone/artifact/index.html')
const DIR = join(OUT, 'artifact')
const LIVE = join(OUT, 'artifact-live')
const NAMES: Record<string, string> = { question: 'questions', card: 'cards', term: 'glossary terms', tab: 'sections' }

function build(): Row[] {
  const c = preparedPrep()
  const rows: Row[] = [{ type: 'meta', updated: c.meta.updated }]
  for (const t of c.tabs) {
    rows.push({ type: 'tab', id: t.id, title: t.title, purpose: t.purpose, layout: t.layout, categories: t.categories.map(({ id, title }) => ({ id, title })) })
    for (const cat of t.categories) for (const q of cat.questions) rows.push({ ...q, type: 'question', tab: t.id, cat: cat.id })
    for (const card of t.cards) rows.push({ ...card, type: 'card', tab: t.id })
  }
  for (const g of c.glossary?.groups ?? []) for (const t of g.terms) rows.push({ ...t, type: 'term', group: g.title })
  return rows
}

function status(rows: Row[]): string {
  if (!existsSync(join(LIVE, 'prep.json'))) return 'Phone prep: NOT ONLINE. Nothing is recorded as online yet.'
  // The date in the meta row moves without a change to the content, so it does not count.
  const index = (list: Row[]) => new Map(list.filter((r) => r.type !== 'meta').map((r) => [`${r.type} ${r.id}`, JSON.stringify(r)]))
  const now = index(rows)
  const was = index(JSON.parse(readFileSync(join(LIVE, 'prep.json'), 'utf8')) as Row[])
  const parts: string[] = []
  for (const [type, name] of Object.entries(NAMES)) {
    const mine = (m: Map<string, string>) => [...m.keys()].filter((k) => k.startsWith(`${type} `))
    const added = mine(now).filter((k) => !was.has(k)).length
    const changed = mine(now).filter((k) => was.has(k) && was.get(k) !== now.get(k)).length
    const removed = mine(was).filter((k) => !now.has(k)).length
    if (added + changed + removed > 0) parts.push(`${name}: ${added} new, ${changed} changed, ${removed} removed`)
  }
  if (readFileSync(PAGE, 'utf8') !== readFileSync(join(LIVE, 'index.html'), 'utf8')) parts.push('the page itself changed')
  return parts.length > 0 ? `Phone prep: CHANGED. ${parts.join('; ')}.` : 'Phone prep: UNCHANGED.'
}

try {
  const arg = process.argv[2]
  if (arg === '--status') console.log(status(build()))
  else if (arg === '--live') {
    if (!existsSync(join(DIR, 'prep.json'))) throw new Error('my-phone/artifact is empty. Run npm run phone:artifact first.')
    rmSync(LIVE, { recursive: true, force: true })
    cpSync(DIR, LIVE, { recursive: true })
    console.log('Recorded my-phone/artifact as online.')
  } else if (arg !== undefined) throw new Error('Usage: node phone/artifact.ts [--status | --live]')
  else {
    const rows = build()
    mkdirSync(DIR, { recursive: true })
    copyFileSync(PAGE, join(DIR, 'index.html'))
    writeFileSync(join(DIR, 'prep.json'), `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`)
    console.log(`Wrote my-phone/artifact: ${rows.filter((r) => r.type === 'question').length} questions, ${rows.length} records.`)
  }
} catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1 }
