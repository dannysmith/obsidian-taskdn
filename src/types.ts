/**
 * Valid task statuses per S1 spec
 */
export type TaskStatus =
  "inbox" | "icebox" | "ready" | "in-progress" | "blocked" | "dropped" | "done";

/**
 * Data extracted from a task file's frontmatter
 */
export interface TaskData {
  title: string;
  status: TaskStatus;
  due?: string;
  scheduled?: string;
  deferUntil?: string;
  projects?: string[];
  area?: string;
  completedAt?: string;
}

/**
 * Plugin settings
 */
export interface TaskdnSettings {
  tasksDirectory: string;
  defaultStatus: TaskStatus;
  showDesktopAppButton: boolean;
  ignoredFiles: string[];
  useTaskTitleAsInlineTitle: boolean;
  syncFilenameWithTaskTitle: boolean;
  styleNotebookNavigator: boolean;
  projectsDirectory: string;
  areasDirectory: string;
}

export const DEFAULT_SETTINGS: TaskdnSettings = {
  tasksDirectory: "tasks",
  defaultStatus: "inbox",
  showDesktopAppButton: false,
  ignoredFiles: [],
  useTaskTitleAsInlineTitle: false,
  syncFilenameWithTaskTitle: false,
  styleNotebookNavigator: false,
  projectsDirectory: "projects",
  areasDirectory: "areas",
};
