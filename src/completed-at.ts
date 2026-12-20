import type { TFile } from "obsidian";
import type TaskdnPlugin from "./main";
import type { TaskStatus } from "./types";
import {
  isValidStatus,
  isValidTaskFile,
  needsCompletedAtSync,
  syncCompletedAt,
} from "./utils/task-utils";

/**
 * Keep `completed-at` right when something else changes a task's status, such
 * as dragging a card in a Bases kanban view or editing the property. Only acts
 * when it sees a status change, so existing tasks are left as they are.
 */
export function setupCompletedAtSync(plugin: TaskdnPlugin): void {
  const { app } = plugin;
  /** Each file's last valid status, to tell when it changes */
  const statuses = new WeakMap<TFile, TaskStatus>();

  app.workspace.onLayoutReady(() => {
    for (const file of app.vault.getMarkdownFiles()) {
      const status: unknown =
        app.metadataCache.getFileCache(file)?.frontmatter?.status;
      if (isValidStatus(status)) statuses.set(file, status);
    }
  });

  plugin.registerEvent(
    app.metadataCache.on("changed", (file, _data, { frontmatter }) => {
      const status: unknown = frontmatter?.status;
      // An invalid status may still be being typed, so wait for a valid one
      if (!frontmatter || !isValidStatus(status)) return;

      const previous = statuses.get(file);
      statuses.set(file, status);
      if (!previous || previous === status) return;

      if (
        needsCompletedAtSync(frontmatter) &&
        isValidTaskFile(file, app, plugin.settings)
      ) {
        syncCompletedAt(file, app).catch((err: unknown) => {
          console.error(`Taskdn: Failed to update ${file.path}:`, err);
        });
      }
    })
  );
}
