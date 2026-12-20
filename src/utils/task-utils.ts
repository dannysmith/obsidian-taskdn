import { App, TFile, CachedMetadata } from "obsidian";
import { TaskData, TaskStatus, TaskdnSettings } from "../types";

/**
 * Expected shape of task frontmatter from Obsidian's cache
 */
interface TaskFrontmatter {
  title?: string;
  status?: string;
  due?: string;
  scheduled?: string;
  "defer-until"?: string;
  projects?: string[];
  area?: string;
  "completed-at"?: string;
  "updated-at"?: string;
}

/**
 * Valid task statuses for runtime validation
 */
const VALID_STATUSES: readonly TaskStatus[] = [
  "inbox",
  "icebox",
  "ready",
  "in-progress",
  "blocked",
  "dropped",
  "done",
] as const;

/**
 * Check if a value is a valid TaskStatus
 */
export function isValidStatus(value: unknown): value is TaskStatus {
  return (
    typeof value === "string" && VALID_STATUSES.includes(value as TaskStatus)
  );
}

/**
 * Parse and validate a status from frontmatter, returning default if invalid
 */
export function parseStatus(
  value: unknown,
  defaultStatus: TaskStatus
): TaskStatus {
  return isValidStatus(value) ? value : defaultStatus;
}

/**
 * Check if a status represents a "done" task
 */
export function isDoneStatus(status: TaskStatus): boolean {
  return status === "done";
}

/**
 * Check if a status means nothing is left to do: done or dropped
 */
export function isClosedStatus(status: unknown): boolean {
  return status === "done" || status === "dropped";
}

/**
 * Get the data-task attribute value for Obsidian checkbox styling
 * - "x" for done (checked)
 * - "-" for dropped (cancelled)
 * - " " for all other states (unchecked)
 */
export function getDataTaskValue(status: TaskStatus): string {
  if (status === "done") return "x";
  if (status === "dropped") return "-";
  return " ";
}

/**
 * Check if a file path is within the tasks directory
 */
export function isTaskPath(filePath: string, tasksDirectory: string): boolean {
  // Normalize paths - handle both with and without leading slash
  const normalizedPath = filePath.startsWith("/")
    ? filePath.slice(1)
    : filePath;
  const normalizedTasksDir = tasksDirectory.startsWith("/")
    ? tasksDirectory.slice(1)
    : tasksDirectory;

  return normalizedPath.startsWith(normalizedTasksDir + "/");
}

/**
 * Check if a file is a valid task file for inline title replacement.
 * A file is valid if ALL of the following are true:
 * 1. Located within the configured tasksDirectory
 * 2. NOT matched by any pattern in ignoredFiles
 * 3. Has a 'title' field in frontmatter (can be empty string)
 * 4. Has a 'status' field in frontmatter
 */
export function isValidTaskFile(
  file: TFile,
  app: App,
  settings: TaskdnSettings
): boolean {
  // Check if in tasks directory
  if (!isTaskPath(file.path, settings.tasksDirectory)) return false;

  // Check if in ignore list
  if (isIgnoredFile(file, settings.tasksDirectory, settings.ignoredFiles))
    return false;

  // Check frontmatter for required fields
  const cache = app.metadataCache.getFileCache(file);
  const fm = cache?.frontmatter;
  if (!fm) return false;

  // Title must exist (including empty string). Use 'in' operator to check key existence.
  if (!("title" in fm)) return false;

  // Status must exist
  if (!("status" in fm)) return false;

  return true;
}

/**
 * Resolve a wikilink to a task file
 * Returns null if the link doesn't resolve to a task file
 */
export function resolveTaskFile(
  linkText: string,
  sourcePath: string,
  app: App,
  tasksDirectory: string
): TFile | null {
  // Remove any heading/block references from the link
  const cleanLink = linkText.replace(/[#^].*$/, "");

  const file = app.metadataCache.getFirstLinkpathDest(cleanLink, sourcePath);
  if (file && isTaskPath(file.path, tasksDirectory)) {
    return file;
  }
  return null;
}

/**
 * Extract task data from file cache (fast, no file read)
 */
export function getTaskDataFromCache(
  file: TFile,
  cache: CachedMetadata | null
): TaskData {
  const fm = cache?.frontmatter as TaskFrontmatter | undefined;

  return {
    title: fm?.title ?? file.basename,
    status: parseStatus(fm?.status, "inbox"),
    due: fm?.due,
    scheduled: fm?.scheduled,
    deferUntil: fm?.["defer-until"],
    projects: fm?.projects,
    area: fm?.area,
    completedAt: fm?.["completed-at"],
  };
}

/**
 * Toggle task status between done and ready
 * Returns the new status
 */
export async function toggleTaskStatus(
  file: TFile,
  app: App
): Promise<TaskStatus> {
  let newStatus: TaskStatus = "ready";

  await app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
    const fm = frontmatter as TaskFrontmatter;
    newStatus = fm.status === "done" ? "ready" : "done";
    applyStatus(fm, newStatus);
  });

  return newStatus;
}

/**
 * Change a task's status, unless it already has it
 */
export async function setTaskStatus(
  file: TFile,
  app: App,
  status: TaskStatus
): Promise<void> {
  await app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
    const fm = frontmatter as TaskFrontmatter;
    if (fm.status !== status) applyStatus(fm, status);
  });
}

/**
 * Whether a task has a valid status but the wrong completed-at for it: none on
 * a closed task, or one left on an open task. Invalid statuses never need it,
 * because they may still be being typed.
 */
export function needsCompletedAtSync(
  frontmatter: Record<string, unknown>
): boolean {
  const { status, "completed-at": completedAt } = frontmatter;
  return isValidStatus(status) && isClosedStatus(status) !== !!completedAt;
}

/**
 * Set or clear completed-at to match a status that something else changed
 */
export async function syncCompletedAt(file: TFile, app: App): Promise<void> {
  await app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
    const fm = frontmatter as Record<string, unknown>;
    if (needsCompletedAtSync(fm)) applyStatus(fm, fm.status as TaskStatus);
  });
}

/** Change the status, and the timestamps that go with it */
function applyStatus(fm: TaskFrontmatter, status: TaskStatus): void {
  const today = formatDate(new Date());
  fm.status = status;
  fm["updated-at"] = today;
  if (isClosedStatus(status)) fm["completed-at"] = today;
  else delete fm["completed-at"];
}

/** The dates people plan tasks with */
export type TaskDateField = "scheduled" | "due" | "defer-until";

/**
 * Set one of a task's dates (YYYY-MM-DD), or remove it with null
 */
export async function setTaskDate(
  file: TFile,
  app: App,
  field: TaskDateField,
  date: string | null
): Promise<void> {
  await app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
    const fm = frontmatter as TaskFrontmatter;
    if (date) fm[field] = date;
    else delete fm[field];
    fm["updated-at"] = formatDate(new Date());
  });
}

/**
 * Format a date as YYYY-MM-DD in local time
 */
export function formatDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Parse a date string. A plain YYYY-MM-DD date is read as noon local time.
 */
function parseDateString(dateStr: string): Date | null {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? new Date(`${dateStr}T12:00:00`)
    : new Date(dateStr);
  return isNaN(date.getTime()) ? null : date;
}

/**
 * Get days difference between two dates (ignoring time)
 */
function getDaysDiff(date: Date, today: Date): number {
  const dateOnly = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
  const todayOnly = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate()
  );
  return Math.round(
    (dateOnly.getTime() - todayOnly.getTime()) / (1000 * 60 * 60 * 24)
  );
}

/**
 * Format a date for display with plain English for nearby dates
 * Returns "today", "tomorrow", "yesterday", "next Monday", "last Wednesday"
 * for dates within a week, otherwise "Jan 31" format
 */
export function formatDateForDisplay(dateStr: string): string {
  const date = parseDateString(dateStr);
  if (!date) return dateStr;

  const today = new Date();
  const daysDiff = getDaysDiff(date, today);

  if (daysDiff === 0) return "today";
  if (daysDiff === 1) return "tomorrow";
  if (daysDiff === -1) return "yesterday";

  const dayName = date.toLocaleDateString(undefined, { weekday: "long" });

  // Within next week (2-7 days ahead)
  if (daysDiff >= 2 && daysDiff <= 7) {
    return `next ${dayName}`;
  }

  // Within past week (2-7 days ago)
  if (daysDiff >= -7 && daysDiff <= -2) {
    return `last ${dayName}`;
  }

  // Default format for dates further away
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/**
 * Whether a defer-until date is still in the future. The task becomes
 * available on the day itself.
 */
export function isDeferred(deferUntil: string): boolean {
  const date = parseDateString(deferUntil);
  return date !== null && getDaysDiff(date, new Date()) > 0;
}

/**
 * Describe when a task is due in a few words, for places with little room:
 * "3d overdue", "due today", "due tomorrow", "due in 5d" or "due Jan 31"
 */
export function describeDue(due: string): {
  text: string;
  state: "overdue" | "today" | "upcoming";
} {
  const date = parseDateString(due);
  if (!date) return { text: `due ${due}`, state: "upcoming" };

  const today = new Date();
  const daysDiff = getDaysDiff(date, today);

  if (daysDiff < 0) return { text: `${-daysDiff}d overdue`, state: "overdue" };
  if (daysDiff === 0) return { text: "due today", state: "today" };
  if (daysDiff === 1) return { text: "due tomorrow", state: "upcoming" };
  if (daysDiff <= 7) return { text: `due in ${daysDiff}d`, state: "upcoming" };

  const isThisYear = date.getFullYear() === today.getFullYear();
  const day = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: isThisYear ? undefined : "numeric",
  });
  return { text: `due ${day}`, state: "upcoming" };
}

/**
 * Check if a line is a checklist item
 * Requires a list marker (-, *, or numbered) followed by checkbox
 */
export function isChecklistLine(line: string): boolean {
  return /^\s*([-*]|\d+\.)\s+\[[ xX]\]\s+.+$/.test(line);
}

/**
 * Extract info from a checklist line
 */
export function extractChecklistInfo(line: string): {
  text: string;
  checked: boolean;
  indent: string;
  listMarker: string;
} {
  const match = line.match(/^(\s*)([-*]|\d+\.)\s+\[([ xX])\]\s+(.+)$/);
  const [, indent = "", listMarker = "-", mark = "", text = ""] = match ?? [];
  return {
    indent,
    listMarker,
    checked: mark.toLowerCase() === "x",
    text: text.trim(),
  };
}

/**
 * Sanitize a string for use as a filename
 */
export function sanitizeFilename(text: string): string {
  const sanitized = text
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100);

  return sanitized || "untitled-task";
}

/**
 * Convert a title to kebab-case for use as a filename.
 * - Converts to lowercase
 * - Replaces spaces with hyphens
 * - Removes/replaces special characters
 * - Trims leading/trailing hyphens
 * - Limits length to 100 characters
 *
 * Returns null if the title would result in an empty filename.
 */
export function titleToKebabCase(title: string): string | null {
  const kebab = title
    .toLowerCase()
    .trim()
    // Replace common punctuation and special chars with hyphens
    .replace(/[\]\\/:*?"<>|''"",;:!@#$%^&*()+=[{}]/g, "-")
    // Replace whitespace with hyphens
    .replace(/\s+/g, "-")
    // Collapse multiple hyphens into one
    .replace(/-+/g, "-")
    // Remove leading/trailing hyphens
    .replace(/^-+|-+$/g, "")
    // Limit length
    .slice(0, 100);

  // Return null if empty (would result in invalid filename)
  return kebab.length > 0 ? kebab : null;
}

/**
 * Extract wikilink text from a string (e.g., "[[My Task]]" -> "My Task")
 */
export function extractWikilinkTarget(text: string): string | null {
  const match = text.match(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/);
  return match?.[1] ?? null;
}

/**
 * Escape a string for use in YAML double-quoted string
 */
export function escapeYamlString(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}

/**
 * Check if a task file should be ignored based on ignore patterns.
 *
 * Pattern format:
 * - Lines starting with # are comments
 * - Patterns with / match against path relative to tasks directory
 * - Patterns without / match against filename
 * - * is a wildcard matching any characters
 * - Matching is case-insensitive
 *
 * Examples:
 * - "template" matches any file named "template.md"
 * - "archive/*" matches all files in the archive subfolder
 * - "*-template" matches files ending with "-template.md"
 */
export function isIgnoredFile(
  file: TFile,
  tasksDirectory: string,
  patterns: string[]
): boolean {
  if (patterns.length === 0) return false;

  // Get path relative to tasks directory
  const tasksDir = tasksDirectory.endsWith("/")
    ? tasksDirectory
    : tasksDirectory + "/";
  const relativePath = file.path.startsWith(tasksDir)
    ? file.path.slice(tasksDir.length)
    : file.path;

  const fileName = file.name; // includes .md
  const baseName = file.basename; // without .md

  return patterns.some((pattern) => {
    const trimmed = pattern.trim();
    // Skip empty lines and comments
    if (!trimmed || trimmed.startsWith("#")) return false;

    return matchesIgnorePattern(relativePath, fileName, baseName, trimmed);
  });
}

/**
 * Check if a file matches a single ignore pattern
 */
function matchesIgnorePattern(
  relativePath: string,
  fileName: string,
  baseName: string,
  pattern: string
): boolean {
  // Determine what to match against based on whether pattern contains /
  const hasSlash = pattern.includes("/");

  if (!pattern.includes("*")) {
    // Exact matching (no wildcards)
    if (hasSlash) {
      // Match against relative path
      return (
        relativePath.toLowerCase() === pattern.toLowerCase() ||
        relativePath.toLowerCase() === pattern.toLowerCase() + ".md"
      );
    } else {
      // Match against filename or basename
      return (
        fileName.toLowerCase() === pattern.toLowerCase() ||
        baseName.toLowerCase() === pattern.toLowerCase() ||
        fileName.toLowerCase() === pattern.toLowerCase() + ".md"
      );
    }
  }

  // Wildcard matching - convert glob to regex
  const regexStr = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&") // Escape special regex chars
    .replace(/\*/g, ".*"); // * becomes .*

  const regex = new RegExp(`^${regexStr}$`, "i");

  if (hasSlash) {
    // Match against relative path (with or without .md)
    return (
      regex.test(relativePath) || regex.test(relativePath.replace(/\.md$/, ""))
    );
  } else {
    // Match against filename or basename
    return regex.test(fileName) || regex.test(baseName);
  }
}
