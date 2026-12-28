// The official lists of employers approved to sponsor a work visa. `stated` 2026-12-28
//
//     node process/engine.ts sponsors refresh [--force]
//     node process/engine.ts sponsors check --country "<name>" --company "<name>"
//
// The United Kingdom publishes a CSV whose address changes, so it is read from the publication's content API. The Netherlands
// publishes an HTML table. Each copy is `L/sponsors/<country>.tsv`, one `<normalised name>\t<listed name>` line, renewed after 7 days.
// `not found` never means "will not sponsor": a firm may be listed under another legal name.
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as C from '../constants.ts'
import { parseCsv } from '../lib/csv.ts'
import { canonical } from '../lib/places.ts'
import { writeAtomic, type Out } from './io.ts'

const MAX_AGE_DAYS = 7
const UA = 'JobHuntPrivateReader/1.0 (single-user job search; reads public lists; republishes nothing)'
const UK_API = 'https://www.gov.uk/api/content/government/publications/register-of-licensed-sponsors-workers'
const NL_URL = 'https://ind.nl/en/public-register-recognised-sponsors/public-register-work'

async function get(url: string): Promise<string> {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(90_000) })
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`)
  return r.text()
}
const ENT: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }
const plain = (h: string): string => h.replace(/<[^>]+>/gu, '').replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/giu, (m, d: string, x: string, n: string) =>
  d || x ? String.fromCodePoint(d ? Number(d) : parseInt(x, 16)) : ENT[n.toLowerCase()] ?? m).replace(/\s+/gu, ' ').trim()

// Skilled Worker rows only. A row may name a trading name after "T/A", and a posting often uses that one.
async function uk(): Promise<string[]> {
  const url = /https:\/\/assets\.publishing\.service\.gov\.uk\/[^"\\ ]+?\.csv/u.exec(await get(UK_API))?.[0]
  if (!url) throw new Error('the publication page names no CSV')
  const [head, ...rows] = parseCsv((await get(url)).replace(/^\uFEFF/u, ''))
  const at = head.findIndex((h) => /organisation name/iu.test(h)), route = head.findIndex((h) => /route/iu.test(h))
  if (at < 0 || route < 0) throw new Error('the CSV columns changed')
  return rows.filter((r) => /skilled worker/iu.test(r[route] ?? '')).map((r) => (r[at] ?? '').trim())
}
async function nl(): Promise<string[]> {
  return [...(await get(NL_URL)).matchAll(/<th scope="row"[^>]*>([\s\S]*?)<\/th>/gu)].map((m) => plain(m[1]))
}
const LISTS: Record<string, { read: () => Promise<string[]>; least: number }> = {
  'United Kingdom': { read: uk, least: 50_000 }, 'Netherlands': { read: nl, least: 5_000 },
}

const LEGAL = /\s(?:ltd|limited|plc|llp|lp|inc|incorporated|corp|corporation|company|co|gmbh|ag|se|sa|bv|nv|cv|holding bv|coop|ua)$/u
// The whole name, lower case, with accents, punctuation and legal endings taken off. Never a part of a name.
export function normalise(name: string): string {
  let s = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/gu, ' and ').replace(/\b([a-z])\.(?=[a-z]\b)/gu, '$1').replace(/\([^)]*\)/gu, ' ')
    .replace(/['’`]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  for (let was = ''; was !== s;) { was = s; s = s.replace(LEGAL, '').trim() }
  return s
}
const keysOf = (listed: string): string[] => [...new Set([listed, ...listed.split(/\s+(?:t\/a|trading as|t\/as)\s+/iu)].map(normalise).filter(Boolean))]

const fileOf = (country: string): string => join(C.LEDGER, 'sponsors', `${country.toLowerCase().replace(/ /gu, '-')}.tsv`)
const ageDays = (p: string): number => (existsSync(p) ? (Date.now() - statSync(p).mtimeMs) / 86_400_000 : Infinity)

export async function refresh(force: boolean, out: Out): Promise<void> {
  mkdirSync(join(C.LEDGER, 'sponsors'), { recursive: true })
  await Promise.all(Object.entries(LISTS).map(async ([country, l]) => {
    const path = fileOf(country), age = ageDays(path)
    if (!force && age < MAX_AGE_DAYS) { out(`${country}: ${Math.floor(age)} day(s) old, kept\n`); return }
    try {
      const names = (await l.read()).filter(Boolean)
      if (names.length < l.least) throw new Error(`only ${names.length} names, so the page changed`)
      writeAtomic(path, names.flatMap((n) => keysOf(n).map((k) => `${k}\t${n.replace(/\s+/gu, ' ')}`)).join('\n') + '\n')
      out(`${country}: ${names.length} rows\n`)
    } catch (e) { out(`SPONSOR LIST FAILED ${country}: ${(e as Error).message}${age === Infinity ? ', no copy to use' : `, the copy of ${Math.floor(age)} day(s) ago stays`}\n`) }
  }))
}

export type Sponsor = { state: 'listed' | 'not found' | 'no list'; name: string }
const memo = new Map<string, Map<string, string>>()
export function lookup(place: string, company: string): Sponsor {
  const country = canonical(place)
  const path = country in LISTS ? fileOf(country) : ''
  if (!path || !existsSync(path)) return { state: 'no list', name: '' }
  let m = memo.get(country)
  if (!m) { m = new Map(readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t') as [string, string])); memo.set(country, m) }
  const name = m.get(normalise(company))
  return name ? { state: 'listed', name } : { state: 'not found', name: '' }
}
// One line for a prompt, a role file or an agent.
export const line = (country: string, s: Sponsor): string => (s.state === 'listed' ? `listed as ${s.name} on the ${country} sponsor list`
  : s.state === 'not found' ? `not found on the ${country} sponsor list, which decides nothing: it may be listed under another legal name` : `no sponsor list for ${country}`)

export async function main(argv: string[], out: Out = (s) => { process.stdout.write(s) }): Promise<number> {
  const usage = 'usage: engine.ts sponsors refresh [--force] | sponsors check --country NAME --company NAME\n'
  const val = (n: string): string => (argv.includes(n) ? argv[argv.indexOf(n) + 1] ?? '' : '')
  if (argv.includes('-h') || argv.includes('--help')) { out(usage); return 0 }
  if (argv[0] === 'refresh' && argv.slice(1).every((a) => a === '--force')) { await refresh(argv.includes('--force'), out); return 0 }
  if (argv[0] === 'check' && val('--country') && val('--company')) { out(line(val('--country'), lookup(val('--country'), val('--company'))) + '\n'); return 0 }
  process.stderr.write(usage)
  return 2
}
