// Where the chapter reader finds its chapters. Learn uses its own registry. A host that mounts the reader under
// another router passes its own source, so the reader itself never knows where the chapters came from.
import { createContext } from "react";
import type { Chapter } from "./types.ts";
import { chaptersFor, getChapter, getCourse } from "./courses.ts";

export interface ChapterSource {
  home: string; // the first crumb, such as "Learn"
  getChapter: (id: string) => Chapter | undefined;
  chaptersFor: (course: string) => Chapter[];
  courseTitle: (course: string) => string | undefined;
  courseHref: (course: string) => string; // inside the host's router
}

export const ChapterSourceCtx = createContext<ChapterSource>({
  home: "Learn",
  getChapter,
  chaptersFor,
  courseTitle: (id) => getCourse(id)?.title,
  courseHref: (id) => `/course/${id}`,
});
