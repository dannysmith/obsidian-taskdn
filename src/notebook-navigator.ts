import { Component } from "obsidian";
import type TaskdnPlugin from "./main";
import {
  describeDue,
  getTaskDataFromCache,
  isValidTaskFile,
  toggleTaskStatus,
} from "./utils/task-utils";

const VIEW_TYPE = "notebook-navigator";
const ROW = ".nn-file[data-path]";

/** Size of the clickable area around the checkbox, which is 15px wide */
const CHECKBOX_HIT_SIZE = 22;

/**
 * Shows a status checkbox and due date on tasks in the Notebook Navigator
 * plugin's file list, wherever and however it lists them.
 *
 * Its API has no per-note styling, so this tags each task's row with
 * `data-taskdn-status` and `data-taskdn-due` for styles.css to style. React owns
 * the rows: attributes it doesn't set survive its updates, but added elements or
 * classes might not. Rows have a fixed height, so styles must not make them taller.
 */
export class NotebookNavigatorTasks extends Component {
  private observer = new MutationObserver((mutations) =>
    this.styleChangedRows(mutations)
  );
  private connectedViews = new WeakSet<HTMLElement>();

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
    this.registerEvent(
      metadataCache.on("changed", (file) => {
        for (const row of this.findRows()) {
          if (row.dataset.path === file.path) this.styleRow(row);
        }
      })
    );
  }

  onunload() {
    this.observer.disconnect();
    for (const row of this.findRows()) clearRow(row);
  }

  /** Restyle every row, and start watching any newly opened views */
  refresh() {
    for (const view of this.getViews()) this.connect(view);
    for (const row of this.findRows()) this.styleRow(row);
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

  private styleChangedRows(mutations: MutationRecord[]) {
    for (const { type, target, addedNodes } of mutations) {
      const changed = type === "attributes" ? [target] : addedNodes;
      for (const node of Array.from(changed)) {
        if (!node.instanceOf(HTMLElement)) continue;
        if (node.matches(ROW)) this.styleRow(node);
        for (const row of node.querySelectorAll<HTMLElement>(ROW)) {
          this.styleRow(row);
        }
      }
    }
  }

  private styleRow(row: HTMLElement) {
    const { app, settings } = this.plugin;
    const file = app.vault.getFileByPath(row.dataset.path ?? "");
    if (!file || !isValidTaskFile(file, app, settings)) {
      clearRow(row);
      return;
    }

    const task = getTaskDataFromCache(
      file,
      app.metadataCache.getFileCache(file)
    );
    row.dataset.taskdnStatus = task.status;

    const isClosed = task.status === "done" || task.status === "dropped";
    if (task.due && !isClosed) {
      const { text, state } = describeDue(task.due);
      row.dataset.taskdnDue = state;
      row.setCssProps({ "--taskdn-due-text": JSON.stringify(text) });
    } else {
      clearDue(row);
    }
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

  return target.closest<HTMLElement>(".nn-file[data-taskdn-status]");
}

function clearRow(row: HTMLElement) {
  delete row.dataset.taskdnStatus;
  clearDue(row);
}

function clearDue(row: HTMLElement) {
  delete row.dataset.taskdnDue;
  row.setCssProps({ "--taskdn-due-text": "" });
}
