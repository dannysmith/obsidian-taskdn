import { describe, it, expect } from "bun:test";
import type { TFile } from "obsidian";
import { countTasks, Note } from "./task-counts";
import { formatDate } from "./task-utils";

function note(path: string, frontmatter: Record<string, unknown>): Note {
  const basename = path.replace(/^.*\//, "").replace(/\.md$/, "");
  return { file: { path, basename } as TFile, frontmatter };
}

let nextTask = 1;
function task(status: string, fields: Record<string, unknown> = {}): Note {
  return note(`tasks/task-${nextTask++}.md`, {
    title: "A task",
    status,
    ...fields,
  });
}

const japan = note("projects/Japan Trip.md", {
  title: "Japan Trip",
  status: "in-progress",
  area: "[[Travel]]",
});
const travel = note("areas/Travel.md", { title: "Travel" });

describe("countTasks", () => {
  it("counts a project's done and dropped tasks as finished", () => {
    const projects = ["[[Japan Trip]]"];
    const counts = countTasks({
      tasks: [
        task("done", { projects }),
        task("dropped", { projects }),
        task("ready", { projects }),
        task("icebox", { projects }),
        task("done"),
      ],
      projects: [japan],
      areas: [],
    });
    expect(counts.projects.get(japan.file)).toEqual({ finished: 2, total: 4 });
  });

  it("leaves out notes without a status, which aren't tasks", () => {
    const links = { projects: ["[[Japan Trip]]"] };
    const counts = countTasks({
      tasks: [
        task("ready", links),
        note("tasks/notes.md", { title: "Notes", ...links }),
        note("tasks/ideas.md", { title: "Ideas", area: "[[Travel]]" }),
      ],
      projects: [japan],
      areas: [travel],
    });
    expect(counts.projects.get(japan.file)?.total).toBe(1);
    expect(counts.areas.get(travel.file)?.tasks).toBe(0);
  });

  it("has no count for a project without tasks", () => {
    const counts = countTasks({ tasks: [], projects: [japan], areas: [] });
    expect(counts.projects.has(japan.file)).toBe(false);
  });

  it("matches every form of reference", () => {
    const slug = note("projects/japan.md", { title: "Japan Trip" });
    const references: unknown[] = [
      ["[[japan]]"],
      ["[[Japan Trip]]"], // By title
      ["[[projects/japan|the trip]]"],
      ["[[japan#Bookings]]"],
      ["../projects/japan.md"],
      ["JAPAN"],
      "[[japan]]", // Not a list
      ["[[japan]]", "[[Something Else]]"],
    ];
    const counts = countTasks({
      tasks: references.map((projects) => task("ready", { projects })),
      projects: [slug],
      areas: [],
    });
    expect(counts.projects.get(slug.file)?.total).toBe(references.length);
  });

  it("prefers a filename match over a title match", () => {
    const byTitle = note("projects/old-japan.md", { title: "Japan Trip" });
    const counts = countTasks({
      tasks: [task("ready", { projects: ["[[Japan Trip]]"] })],
      projects: [byTitle, japan],
      areas: [],
    });
    expect(counts.projects.has(byTitle.file)).toBe(false);
    expect(counts.projects.get(japan.file)?.total).toBe(1);
  });

  it("counts an area's unfinished projects", () => {
    const area = "[[Travel]]";
    const counts = countTasks({
      tasks: [],
      projects: [
        japan,
        note("projects/No status.md", { title: "No status", area }),
        note("projects/Paused.md", { title: "Paused", status: "paused", area }),
        note("projects/Done.md", { title: "Done", status: "done", area }),
        note("projects/Other.md", { title: "Other", status: "ready" }),
      ],
      areas: [travel],
    });
    expect(counts.areas.get(travel.file)).toEqual({ projects: 3, tasks: 0 });
  });

  it("counts an area's active tasks, leaving out ones in a project", () => {
    const area = "[[Travel]]";
    const daysFromToday = (days: number) => {
      const date = new Date();
      date.setDate(date.getDate() + days);
      return formatDate(date);
    };
    const counts = countTasks({
      tasks: [
        task("ready", { area }),
        task("inbox", { area }),
        task("ready", { area, "defer-until": daysFromToday(0) }),
        task("ready", { area, "defer-until": daysFromToday(1) }),
        task("icebox", { area }),
        task("done", { area }),
        task("dropped", { area }),
        task("ready", { area, projects: ["[[Japan Trip]]"] }),
      ],
      projects: [],
      areas: [travel],
    });
    expect(counts.areas.get(travel.file)).toEqual({ projects: 0, tasks: 3 });
  });
});
