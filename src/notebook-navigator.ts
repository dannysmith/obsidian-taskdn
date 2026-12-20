import { Component, TFile, debounce } from "obsidian";
import type TaskdnPlugin from "./main";
import { countTasks, Note, TaskCounts } from "./utils/task-counts";
import {
  describeDue,
  getTaskDataFromCache,
  isDeferred,
  isValidTaskFile,
  toggleTaskStatus,
} from "./utils/task-utils";

const VIEW_TYPE = "notebook-navigator";
const ROW = ".nn-file[data-path]";

/** Size of the clickable area around a task's checkbox, which is 15px wide */
const CHECKBOX_HIT_SIZE = 22;

/** What to show on a note's row */
interface RowInfo {
  type: "task" | "project" | "area";
  status?: string;
  /** Short text at the end of the title's line */
  label?: string;
  due?: "overdue" | "today" | "upcoming";
  /** Not available until a date in the future */
  deferred?: boolean;
  /** Percentage of a project's tasks that are finished */
  progress?: number;
}

/**
 * Shows status, due dates and progress on tasks, projects and areas in the
 * Notebook Navigator plugin's file list, wherever and however it lists them.
 *
 * Its API has no per-note styling, so this tags rows with `data-taskdn-*`
 * attributes for styles.css to style. React owns the rows: attributes it
 * doesn't set survive its updates, but added elements or classes might not.
 * Rows have a fixed height, so styles must not make them taller.
 */
export class NotebookNavigatorRows extends Component {
  private observer = new MutationObserver((mutations) =>
    this.tagChangedRows(mutations)
  );
  private connectedViews = new WeakSet<HTMLElement>();
  /** Worked out when a project or area row needs it, until the next refresh */
  private counts: TaskCounts | null = null;
  /** A task can change its project's and area's rows, so refresh them all */
  private refreshSoon = debounce(() => this.refresh(), 50);

  constructor(private plugin: TaskdnPlugin) {
    super();
  }

  onload() {
    const { workspace, metadataCache } = this.plugin.app;

    workspace.onLayoutReady(() => this.refresh());
    this.registerEvent(workspace.on("layout-change", () => this.refresh()));
    // Sidebar views only load once they're shown
    this.registerEvent(
      workspace.on("active-leaf-change", () => this.refresh())
    );
    this.registerEvent(metadataCache.on("changed", () => this.refreshSoon()));
    this.registerEvent(metadataCache.on("deleted", () => this.refreshSoon()));
  }

  onunload() {
    this.refreshSoon.cancel();
    this.observer.disconnect();
    for (const row of this.findRows()) tagRow(row, null);
  }

  /** Update every row, and start watching any newly opened views */
  refresh() {
    this.counts = null;
    for (const view of this.getViews()) this.connect(view);
    for (const row of this.findRows()) this.updateRow(row);
  }

  private getViews(): HTMLElement[] {
    return this.plugin.app.workspace
      .getLeavesOfType(VIEW_TYPE)
      .map((leaf) => leaf.view.containerEl);
  }

  private findRows(): HTMLElement[] {
    return this.getViews().flatMap((view) => [
      ...view.querySelectorAll<HTMLElement>(ROW),
    ]);
  }

  private connect(view: HTMLElement) {
    if (this.connectedViews.has(view)) return;
    this.connectedViews.add(view);

    // Rows come and go as the list scrolls
    this.observer.observe(view, {
      subtree: true,
      childList: true,
      attributeFilter: ["data-path"],
    });

    // Capture the click before Notebook Navigator opens the note
    this.registerDomEvent(view, "click", (event) => this.onClick(event), {
      capture: true,
    });
  }

  private tagChangedRows(mutations: MutationRecord[]) {
    for (const { type, target, addedNodes } of mutations) {
      const changed = type === "attributes" ? [target] : addedNodes;
      for (const node of Array.from(changed)) {
        if (!node.instanceOf(HTMLElement)) continue;
        if (node.matches(ROW)) this.updateRow(node);
        for (const row of node.querySelectorAll<HTMLElement>(ROW)) {
          this.updateRow(row);
        }
      }
    }
  }

  private updateRow(row: HTMLElement) {
    const file = this.plugin.app.vault.getFileByPath(row.dataset.path ?? "");
    tagRow(row, file && this.describe(file));
  }

  private describe(file: TFile): RowInfo | null {
    const { app, settings } = this.plugin;
    if (isValidTaskFile(file, app, settings)) return this.describeTask(file);

    const note = this.readNote(file);
    if (!note) return null;
    if (file.parent?.path === settings.projectsDirectory) {
      return this.describeProject(note);
    }
    if (file.parent?.path === settings.areasDirectory) {
      return this.describeArea(note);
    }
    return null;
  }

  private describeTask(file: TFile): RowInfo {
    const cache = this.plugin.app.metadataCache.getFileCache(file);
    const { status, due, deferUntil } = getTaskDataFromCache(file, cache);
    const info: RowInfo = { type: "task", status };
    if (status === "done" || status === "dropped") return info;

    if (deferUntil) info.deferred = isDeferred(deferUntil);
    if (due) {
      const { text, state } = describeDue(due);
      info.label = text;
      info.due = state;
    }
    return info;
  }

  private describeProject({ file, frontmatter }: Note): RowInfo {
    const { status } = frontmatter;
    const info: RowInfo = {
      type: "project",
      status: typeof status === "string" ? status : undefined,
    };

    const tasks = this.getCounts().projects.get(file);
    if (tasks) {
      info.label = `${tasks.finished}/${tasks.total}`;
      info.progress = (tasks.finished / tasks.total) * 100;
    }
    return info;
  }

  private describeArea({ file }: Note): RowInfo {
    const { projects, tasks } = this.getCounts().areas.get(file) ?? {};
    const parts: string[] = [];
    if (projects) parts.push(`${projects} project${projects > 1 ? "s" : ""}`);
    if (tasks) parts.push(`${tasks} task${tasks > 1 ? "s" : ""}`);
    return { type: "area", label: parts.join(" · ") };
  }

  private getCounts(): TaskCounts {
    const { tasksDirectory, projectsDirectory, areasDirectory } =
      this.plugin.settings;
    this.counts ??= countTasks({
      tasks: [
        ...this.readFolder(tasksDirectory),
        ...this.readFolder(`${tasksDirectory}/archive`),
      ],
      projects: this.readFolder(projectsDirectory),
      areas: this.readFolder(areasDirectory),
    });
    return this.counts;
  }

  private readFolder(path: string): Note[] {
    const folder = this.plugin.app.vault.getFolderByPath(path);
    return (folder?.children ?? []).flatMap((child) => {
      const note = child instanceof TFile ? this.readNote(child) : null;
      return note ?? [];
    });
  }

  /** Read a note, if it has the title every task, project and area needs */
  private readNote(file: TFile): Note | null {
    const cache = this.plugin.app.metadataCache.getFileCache(file);
    const frontmatter = cache?.frontmatter;
    return frontmatter?.title ? { file, frontmatter } : null;
  }

  private onClick(event: MouseEvent) {
    const row = findClickedCheckbox(event);
    const file = this.plugin.app.vault.getFileByPath(row?.dataset.path ?? "");
    if (!file) return;

    event.preventDefault();
    event.stopPropagation();
    toggleTaskStatus(file, this.plugin.app).catch((err: unknown) => {
      console.error("Taskdn: Failed to toggle task status:", err);
    });
  }
}

/**
 * Find the task row whose checkbox was clicked. The checkbox is a ::before, so
 * clicks on it land on its parent and have to be told apart by position.
 */
function findClickedCheckbox(event: MouseEvent): HTMLElement | null {
  const target = event.targetNode;
  if (
    !target?.instanceOf(HTMLElement) ||
    !target.matches(".nn-file-inner-content")
  ) {
    return null;
  }

  const { left, right, top } = target.getBoundingClientRect();
  const isRtl = target.matches(":dir(rtl)");
  const fromStart = isRtl ? right - event.clientX : event.clientX - left;
  if (
    fromStart > CHECKBOX_HIT_SIZE ||
    event.clientY - top > CHECKBOX_HIT_SIZE
  ) {
    return null;
  }

  return target.closest<HTMLElement>('.nn-file[data-taskdn-type="task"]');
}

/** Tag a row for styles.css, or clear its tags if there's nothing to show */
function tagRow(row: HTMLElement, info: RowInfo | null) {
  const { type, status, label, due, deferred, progress } = info ?? {};

  const tags = {
    taskdnType: type,
    taskdnStatus: status,
    taskdnLabel: label,
    taskdnDue: due,
    taskdnDeferred: deferred ? "true" : undefined,
  };
  for (const [name, value] of Object.entries(tags)) {
    if (value) row.dataset[name] = value;
    else delete row.dataset[name];
  }

  // The label and progress are drawn by elements inside the row, which can
  // inherit CSS properties but can't read the row's attributes
  row.setCssProps({
    "--taskdn-label": label ? JSON.stringify(label) : "",
    "--taskdn-progress": progress === undefined ? "" : `${progress}%`,
  });
}
