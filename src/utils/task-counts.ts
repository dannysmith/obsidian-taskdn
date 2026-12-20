import type { TFile } from "obsidian";
import {
  extractWikilinkTarget,
  isClosedStatus,
  isDeferred,
} from "./task-utils";

export interface Note {
  file: TFile;
  frontmatter: Record<string, unknown>;
}

export interface TaskCounts {
  /** Finished tasks are done or dropped. Projects without tasks are left out */
  projects: Map<TFile, { finished: number; total: number }>;
  /** Unfinished projects, and active tasks that aren't in a project */
  areas: Map<TFile, { projects: number; tasks: number }>;
}

/**
 * Count the tasks in each project, and the projects and tasks in each area
 */
export function countTasks(notes: {
  tasks: Note[];
  projects: Note[];
  areas: Note[];
}): TaskCounts {
  const findProject = createLookup(notes.projects);
  const findArea = createLookup(notes.areas);
  const counts: TaskCounts = { projects: new Map(), areas: new Map() };

  const areaCounts = (area: TFile) => {
    const existing = counts.areas.get(area);
    if (existing) return existing;
    const created = { projects: 0, tasks: 0 };
    counts.areas.set(area, created);
    return created;
  };

  for (const { frontmatter } of notes.projects) {
    const area = findArea(frontmatter.area);
    if (area && !isClosedStatus(frontmatter.status))
      areaCounts(area).projects++;
  }

  for (const task of notes.tasks) {
    const { projects, area, status } = task.frontmatter;
    if (!status) continue; // Not a task, just a note in the same folder

    // A task has one project, in a list
    const reference: unknown = Array.isArray(projects) ? projects[0] : projects;
    const project = findProject(reference);
    if (project) {
      const { finished, total } = counts.projects.get(project) ?? {
        finished: 0,
        total: 0,
      };
      counts.projects.set(project, {
        finished: finished + (isClosedStatus(status) ? 1 : 0),
        total: total + 1,
      });
    }

    const taskArea = findArea(area);
    if (taskArea && !reference && isActive(task)) areaCounts(taskArea).tasks++;
  }

  return counts;
}

/** Whether a task can be worked on now, as the Taskdn spec defines it */
function isActive({ file, frontmatter }: Note): boolean {
  const { status, "defer-until": deferUntil } = frontmatter;
  return (
    !isClosedStatus(status) &&
    status !== "icebox" &&
    file.parent?.name !== "archive" &&
    !(typeof deferUntil === "string" && isDeferred(deferUntil))
  );
}

/**
 * Create a function that finds the note a frontmatter reference points to, by
 * filename or else by title. Folders in references are ignored, because the
 * field already says whether it's a project or an area.
 */
function createLookup(notes: Note[]): (reference: unknown) => TFile | null {
  const byFilename = new Map<string, TFile>();
  const byTitle = new Map<string, TFile>();
  for (const { file, frontmatter } of notes) {
    byFilename.set(normalizeName(file.basename), file);
    byTitle.set(normalizeName(String(frontmatter.title)), file);
  }

  return (reference) => {
    if (typeof reference !== "string") return null;
    const name = normalizeName(
      (extractWikilinkTarget(reference) ?? reference)
        .replace(/#.*$/, "")
        .replace(/^.*[\\/]/, "")
        .replace(/\.md$/i, "")
    );
    return byFilename.get(name) ?? byTitle.get(name) ?? null;
  };
}

function normalizeName(name: string): string {
  return name.trim().normalize("NFC").toLowerCase();
}
