import { Menu, MenuItem, Platform, TFile } from "obsidian";
import type TaskdnPlugin from "./main";
import type { TaskStatus } from "./types";
import {
  TaskDateField,
  formatDate,
  getTaskDataFromCache,
  isValidTaskFile,
  setTaskDate,
  setTaskStatus,
} from "./utils/task-utils";
import { openInDesktopApp } from "./widgets/task-widget";

/** In the order the menu shows them, with a separator between groups */
const STATUS_GROUPS: [status: TaskStatus, label: string][][] = [
  [
    ["inbox", "Inbox"],
    ["ready", "Ready"],
    ["in-progress", "In progress"],
    ["blocked", "Blocked"],
    ["done", "Done"],
  ],
  [
    ["icebox", "Icebox"],
    ["dropped", "Dropped"],
  ],
];

const DATE_FIELDS: { field: TaskDateField; label: string; icon: string }[] = [
  { field: "scheduled", label: "Scheduled", icon: "calendar" },
  { field: "due", label: "Due", icon: "flag" },
  { field: "defer-until", label: "Defer until", icon: "snowflake" },
];

/**
 * Add actions for changing tasks to a menu. Files that aren't tasks are
 * skipped, and nothing is added if none of them are.
 */
export function addTaskMenuItems(
  plugin: TaskdnPlugin,
  files: readonly TFile[],
  addItem: (build: (item: MenuItem) => void) => void
): void {
  const { app, settings } = plugin;
  const tasks = files.filter((file) => isValidTaskFile(file, app, settings));
  const [firstTask] = tasks;
  if (!firstTask) return;

  const updateTasks = async (update: (task: TFile) => Promise<void>) => {
    for (const task of tasks) {
      try {
        await update(task);
      } catch (err) {
        console.error(`Taskdn: Failed to update ${task.path}:`, err);
      }
    }
  };
  const getFrontmatter = (task: TFile) =>
    app.metadataCache.getFileCache(task)?.frontmatter;

  addItem((item) => {
    const submenu = addSubmenu(item.setTitle("Status").setIcon("circle-dot"));
    const isCurrent = (status: TaskStatus) =>
      tasks.every((task) => {
        const cache = app.metadataCache.getFileCache(task);
        return getTaskDataFromCache(task, cache).status === status;
      });

    STATUS_GROUPS.forEach((group, index) => {
      if (index > 0) submenu.addSeparator();
      for (const [status, label] of group) {
        submenu.addItem((option) =>
          option
            .setTitle(label)
            .setChecked(isCurrent(status))
            .onClick(() => {
              void updateTasks((task) => setTaskStatus(task, app, status));
            })
        );
      }
    });
  });

  for (const { field, label, icon } of DATE_FIELDS) {
    addItem((item) => {
      const submenu = addSubmenu(item.setTitle(label).setIcon(icon));
      const addOption = (title: string, date: string | null) =>
        submenu.addItem((option) =>
          option.setTitle(title).onClick(() => {
            void updateTasks((task) => setTaskDate(task, app, field, date));
          })
        );

      // Deferring a task until today does nothing
      if (field !== "defer-until") addOption("Today", daysFromToday(0));
      addOption("Tomorrow", daysFromToday(1));
      addOption("In a week", daysFromToday(7));
      if (tasks.some((task) => getFrontmatter(task)?.[field])) {
        submenu.addSeparator();
        addOption("Clear", null);
      }
    });
  }

  if (Platform.isDesktopApp && tasks.length === 1) {
    addItem((item) =>
      item
        .setTitle("Open in Taskdn desktop app")
        .setIcon("arrow-up-right")
        .onClick(() => openInDesktopApp(app, firstTask.path))
    );
  }
}

/** Obsidian's submenus work, but aren't in its public types */
function addSubmenu(item: MenuItem): Menu {
  return (item as MenuItem & { setSubmenu(): Menu }).setSubmenu();
}

function daysFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return formatDate(date);
}
