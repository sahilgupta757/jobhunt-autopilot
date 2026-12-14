// The Projects area: the candidate's own past projects, read as chapters with labs. The content is private and lives
// in my-projects/ (src/data/projects.ts). Like Learn it keeps its own router, below /projects, and it reuses Learn's
// chapter reader through ChapterSourceCtx, so read-along, side items and labs work as they do there.
import "../learn/styles/base.css";
import "../learn/styles/components.css";
import "../learn/styles/layout.css";
import "../learn/styles/interview.css";
import "../learn/styles/bookmarks.css";
import "../learn/styles/mobile.css";
import { Check } from "lucide-react";
import { BrowserRouter, Link, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { useCrumbs } from "./crumbs.ts";
import { ListRow } from "./ui.tsx";
import { Shell } from "../learn/components/Shell.tsx";
import { LearnHead } from "../learn/components/Head.tsx";
import ChapterPage from "../learn/pages/Chapter.tsx";
import { hours } from "../learn/pages/Home.tsx";
import { ChapterSourceCtx, type ChapterSource } from "../learn/content/reader.ts";
import type { Chapter } from "../learn/content/types.ts";
import { chapterFraction, getChapterProgress, useLastPosition } from "../learn/engine/progress.ts";
import { useStorageVersion } from "../learn/engine/storage.ts";
import { PROJECTS, partChapters, projectChapter, projectOf } from "../data/projects.ts";

const HOME = "Projects";
const SOURCE: ChapterSource = {
  home: HOME,
  getChapter: projectChapter,
  chaptersFor: partChapters,
  courseTitle: (course) => course,
  courseHref: (course) => `/${projectOf(partChapters(course)[0]?.id ?? "") ?? ""}`,
};

const chaptersOf = (id: string): Chapter[] => PROJECTS.find((p) => p.id === id)?.parts.flatMap((p) => p.chapters) ?? [];
const minutes = (chs: Chapter[]) => chs.reduce((a, c) => a + c.minutes, 0);
const fraction = (chs: Chapter[]) => (chs.length === 0 ? 0 : chs.reduce((a, c) => { const p = getChapterProgress(c.id); return a + (p.completed ? 1 : chapterFraction(p, c.sections.length)); }, 0) / chs.length);
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function List() {
  useStorageVersion();
  const total = PROJECTS.reduce((a, p) => a + chaptersOf(p.id).length, 0);
  const title = PROJECTS.length === 0 ? "No projects yet" : `${count(PROJECTS.length, "project")}, ${count(total, "chapter")} to read`;
  return (
    <>
      <LearnHead cap={HOME} title={title} />
      <div className="lrn-body flush fade-in">
        {PROJECTS.length === 0 ? (
          <p className="muted lrn-pad">Your past projects show here once their chapters are written.</p>
        ) : (
          <div className="cards lrn-pad">
            {PROJECTS.map((p) => {
              const chs = chaptersOf(p.id);
              const pct = Math.round(fraction(chs) * 100);
              return (
                <Link key={p.id} to={`/${p.id}`} className="course-card">
                  <div className="top">
                    <div><h3>{p.title}</h3></div>
                    {pct > 0 && <span className="muted read-pct">{pct}% read</span>}
                  </div>
                  <p>{p.summary}</p>
                  <div className="meta">{chs.length ? `${count(chs.length, "chapter")}, ${hours(minutes(chs))} hours` : "Chapters on their way"}</div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

function ProjectPage() {
  useStorageVersion();
  const { projectId = "" } = useParams();
  const navigate = useNavigate();
  const project = PROJECTS.find((p) => p.id === projectId);
  const last = useLastPosition(true);
  useCrumbs(project ? [{ label: HOME, go: () => navigate("/") }, { label: project.title }] : []);
  if (!project) return <div className="lrn-empty">There is no project called "{projectId}". <Link to="/">Back to Projects</Link></div>;
  const chs = chaptersOf(project.id);
  const next = chs.find((c) => c.id === last?.chapterId && !getChapterProgress(c.id).completed) ?? chs.find((c) => !getChapterProgress(c.id).completed) ?? chs[0];
  const hrefFor = (id: string) => `/chapter/${id}${last?.chapterId === id && (last.blockId ?? last.sectionId) ? `#${last.blockId ?? last.sectionId}` : ""}`;
  const labs = chs.reduce((a, c) => a + (c.lab?.minutes ?? 0), 0);
  const sub = chs.length === 0 ? undefined
    : `${count(chs.length, "chapter")}, ${hours(minutes(chs))} hours to read${labs ? `, ${hours(labs)} hours of labs` : ""}, ${Math.round(fraction(chs) * 100)}% read`;
  return (
    <>
      <LearnHead cap={HOME} title={project.title} sub={sub}>
        {next && <Link className="btn fill" to={hrefFor(next.id)}>{getChapterProgress(next.id).opened ? "Continue" : "Start"}</Link>}
      </LearnHead>
      <div className="lrn-body flush fade-in">
        <p className="muted lrn-pad">{project.summary}</p>
        {project.parts.map((part) => (
          <div key={part.id}>
            <div className="ld-group-head"><span className="cap">{part.title}</span><span className="num">{part.chapters.length}</span></div>
            {part.chapters.length === 0 ? <p className="muted lrn-pad">No chapters yet.</p> : (
              <div className="chapter-list">
                {part.chapters.map((c) => {
                  const p = getChapterProgress(c.id);
                  const f = p.completed ? 1 : chapterFraction(p, c.sections.length);
                  const on = c.id === next?.id;
                  return (
                    <Link key={c.id} to={hrefFor(c.id)} className={`ld-row${on ? " selected" : ""}`} aria-current={on ? "true" : undefined}>
                      <ListRow lead={<span className="tile" aria-hidden="true">{p.completed ? <Check size={14} /> : String(c.number).padStart(2, "0")}</span>}
                        name={<span title={c.title}>{c.title}</span>} line={c.tagline}
                        meta={<span className="ch-meta"><span>{c.minutes} min{c.lab ? ` + ${c.lab.minutes} min lab` : ""}</span><span className="progress-bar" style={{ width: 110 }}><i style={{ width: `${f * 100}%` }} /></span><span>{p.completed ? "Complete" : f > 0 ? `${Math.round(f * 100)}% read` : "Not started"}</span></span>} />
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

export default function Projects() {
  return (
    <div className="learn">
      <BrowserRouter basename={`${import.meta.env.BASE_URL}projects`}>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<List />} />
            <Route path="chapter/:chapterId" element={<ChapterSourceCtx.Provider value={SOURCE}><ChapterPage /></ChapterSourceCtx.Provider>} />
            <Route path=":projectId" element={<ProjectPage />} />
            <Route path="*" element={<div className="lrn-empty">Nothing here. <Link to="/">Back to Projects</Link></div>} />
          </Route>
        </Routes>
      </BrowserRouter>
    </div>
  );
}
