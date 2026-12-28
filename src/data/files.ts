// Every file the dashboard reads, loaded by Vite at dev time. Keys are repo-root paths
// such as '/my-sessions/ledger/prospects.csv'. Saving a file under these globs reloads the page.
// Each file here is one request on every load, so a folder that grows with each role does not belong in the list.
// The role files and PDFs come in one module from vite.config.ts, and readJd fetches a JD when it is opened.
import { pdfs } from 'virtual:role-files'

const text = import.meta.glob<string>(
  [
    '/my-sessions/ledger/prospects.csv',
    '/my-sessions/ledger/contacted.csv',
    '/my-sessions/ledger/outreach.csv',
    '/my-profile/inputs.toml',
    '/my-sessions/*/board.csv',
    '/my-applications/index.json',
    '/my-interviews/index.json',
    '/my-interviews/*/review.md',
    '/my-interviews/*/transcript.md',
    '/my-interviews/*/analysis.json',
    '/my-profile/interview-prep/links.json',
    '/my-prospects/index.json',
    '/my-prospects/unlinked.json',
    '/my-prospects/*/events.json',
  ],
  { query: '?raw', import: 'default', eager: true },
)

const pdfPaths = new Set(pdfs)

export function readText(path: string): string | null {
  return text[path] ?? null
}

export function pdfUrl(path: string): string | null {
  return pdfPaths.has(path) ? encodeURI(path) : null
}

// The first of these files that exists. The dev server answers a missing path with index.html, so the type is checked too.
export async function readJd(paths: readonly string[]): Promise<string | null> {
  for (const p of paths) {
    const r = await fetch(encodeURI(p))
    if (r.ok && !(r.headers.get('content-type') ?? '').includes('text/html')) return (await r.text()).replace(/<!--[\s\S]*?-->\s*/gu, '')   // the saved JD opens with a source comment, which is not for the reader
    if (!r.ok && r.status !== 404) throw new Error(`The JD did not load (${r.status}).`)
  }
  return null
}

export function textPaths(prefix: string, suffix: string): string[] {
  return Object.keys(text).filter((p) => p.startsWith(prefix) && p.endsWith(suffix))
}
