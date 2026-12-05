// Loads the private Projects area from my-projects/, which is gitignored and may be missing. Files are read as raw
// text and parsed here, as prep.ts does, so a broken file is skipped and the rest still renders.
// Each chapter gets the proj- id prefix, which keeps its progress under proj: and out of Learn's keys (engine/progress.ts).
import type { Chapter } from '../learn/content/types.ts'
import { PROJ } from '../learn/engine/progress.ts'

export interface Part { id: string; title: string; dir: string; chapters: Chapter[] }
export interface Project { id: string; title: string; summary: string; order: number; parts: Part[] }

const metas = import.meta.glob<string>('/my-projects/*/project.json', { eager: true, query: '?raw', import: 'default' })
const files = import.meta.glob<string>('/my-projects/*/*/[0-9][0-9]-*.json', { eager: true, query: '?raw', import: 'default' })

// The candidate asked on 4 Dec 2026 to hide the [recorded] tags; a mixed tag that names design shows as [design].
const untag = (raw: string): string =>
  raw.replace(/ ?\[recorded[^\]"]*\]/gi, (m) => (/design/i.test(m) ? ' [design]' : ''))
const parse = (raw: string): unknown => { try { return JSON.parse(untag(raw)) } catch { return null } }
const isChapter = (c: unknown): c is Chapter => {
  const x = c as Chapter | null
  return !!x && typeof x.id === 'string' && typeof x.title === 'string' && Array.isArray(x.sections) && Array.isArray(x.objectives) && Array.isArray(x.recap)
}

function load(): Project[] {
  const out: Project[] = []
  for (const [path, raw] of Object.entries(metas)) {
    const slug = path.split('/')[2]
    const m = parse(raw) as Partial<Project> & { parts?: { id: string; title: string; dir: string }[] } | null
    if (!m || typeof m.title !== 'string' || !Array.isArray(m.parts)) continue
    const parts = m.parts.map((p) => {
      const prefix = `/my-projects/${slug}/${p.dir}/`
      const chapters = Object.keys(files).filter((f) => f.startsWith(prefix) && !f.slice(prefix.length).includes('/')).sort()
        .map((f) => parse(files[f])).filter(isChapter)
        // The course names the part, so the reader's siblings, crumbs and Notebook crumb all read as "Project, Part".
        .map((c): Chapter => ({ ...c, id: `${PROJ}${slug}-${c.id}`, course: `${m.title}, ${p.title}`, reinforcement: c.reinforcement ?? '' }))
      return { id: p.id, title: p.title, dir: p.dir, chapters }
    })
    out.push({ id: slug, title: m.title, summary: m.summary ?? '', order: typeof m.order === 'number' ? m.order : 999, parts })
  }
  return out.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
}

export const PROJECTS: Project[] = load()
const all = PROJECTS.flatMap((p) => p.parts.flatMap((part) => part.chapters.map((c) => ({ c, project: p.id }))))
export const projectChapter = (id: string): Chapter | undefined => all.find((x) => x.c.id === id)?.c
export const projectOf = (chapterId: string): string | undefined => all.find((x) => x.c.id === chapterId)?.project
export const partChapters = (course: string): Chapter[] => all.filter((x) => x.c.course === course).map((x) => x.c)
