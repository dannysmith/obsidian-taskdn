import { describe, it, expect } from "bun:test";
import type { App, TFile } from "obsidian";
import {
  isValidStatus,
  parseStatus,
  isDoneStatus,
  getDataTaskValue,
  isTaskPath,
  formatDate,
  formatDateForDisplay,
  isDeferred,
  describeDue,
  isChecklistLine,
  extractChecklistInfo,
  sanitizeFilename,
  titleToKebabCase,
  extractWikilinkTarget,
  escapeYamlString,
  setTaskDate,
  setTaskStatus,
  syncCompletedAt,
  toggleTaskStatus,
} from "./task-utils";

describe("isValidStatus", () => {
  it("returns true for valid statuses", () => {
    expect(isValidStatus("inbox")).toBe(true);
    expect(isValidStatus("icebox")).toBe(true);
    expect(isValidStatus("ready")).toBe(true);
    expect(isValidStatus("in-progress")).toBe(true);
    expect(isValidStatus("blocked")).toBe(true);
    expect(isValidStatus("dropped")).toBe(true);
    expect(isValidStatus("done")).toBe(true);
  });

  it("returns false for invalid values", () => {
    expect(isValidStatus("invalid")).toBe(false);
    expect(isValidStatus("")).toBe(false);
    expect(isValidStatus(null)).toBe(false);
    expect(isValidStatus(undefined)).toBe(false);
    expect(isValidStatus(123)).toBe(false);
    expect(isValidStatus("DONE")).toBe(false); // case sensitive
  });
});

describe("parseStatus", () => {
  it("returns the status if valid", () => {
    expect(parseStatus("ready", "inbox")).toBe("ready");
    expect(parseStatus("done", "inbox")).toBe("done");
  });

  it("returns default if invalid", () => {
    expect(parseStatus("invalid", "inbox")).toBe("inbox");
    expect(parseStatus(null, "ready")).toBe("ready");
    expect(parseStatus(undefined, "ready")).toBe("ready");
  });
});

describe("isDoneStatus", () => {
  it("returns true for done", () => {
    expect(isDoneStatus("done")).toBe(true);
  });

  it("returns false for other statuses", () => {
    expect(isDoneStatus("ready")).toBe(false);
    expect(isDoneStatus("dropped")).toBe(false);
    expect(isDoneStatus("inbox")).toBe(false);
  });
});

describe("getDataTaskValue", () => {
  it("returns 'x' for done", () => {
    expect(getDataTaskValue("done")).toBe("x");
  });

  it("returns '-' for dropped", () => {
    expect(getDataTaskValue("dropped")).toBe("-");
  });

  it("returns ' ' for all other statuses", () => {
    expect(getDataTaskValue("inbox")).toBe(" ");
    expect(getDataTaskValue("ready")).toBe(" ");
    expect(getDataTaskValue("in-progress")).toBe(" ");
    expect(getDataTaskValue("blocked")).toBe(" ");
    expect(getDataTaskValue("icebox")).toBe(" ");
  });
});

describe("isTaskPath", () => {
  it("returns true for paths in tasks directory", () => {
    expect(isTaskPath("tasks/my-task.md", "tasks")).toBe(true);
    expect(isTaskPath("tasks/subfolder/task.md", "tasks")).toBe(true);
  });

  it("returns false for paths outside tasks directory", () => {
    expect(isTaskPath("notes/my-note.md", "tasks")).toBe(false);
    expect(isTaskPath("my-task.md", "tasks")).toBe(false);
    expect(isTaskPath("tasksfoo/task.md", "tasks")).toBe(false); // no trailing slash match
  });

  it("handles leading slashes", () => {
    expect(isTaskPath("/tasks/my-task.md", "tasks")).toBe(true);
    expect(isTaskPath("tasks/my-task.md", "/tasks")).toBe(true);
    expect(isTaskPath("/tasks/my-task.md", "/tasks")).toBe(true);
  });

  it("works with custom directory names", () => {
    expect(isTaskPath("my-tasks/task.md", "my-tasks")).toBe(true);
    expect(isTaskPath("folder/subfolder/task.md", "folder/subfolder")).toBe(
      true
    );
  });
});

describe("formatDate", () => {
  it("formats date as YYYY-MM-DD", () => {
    expect(formatDate(new Date("2025-01-15T12:00:00"))).toBe("2025-01-15");
    expect(formatDate(new Date("2025-12-31T23:59:59"))).toBe("2025-12-31");
  });

  it("uses the local date, not the UTC date", () => {
    const originalTZ = process.env.TZ;
    process.env.TZ = "Europe/London";
    try {
      // 00:30 in British Summer Time is still the previous day in UTC
      expect(formatDate(new Date("2025-07-01T00:30:00"))).toBe("2025-07-01");
    } finally {
      process.env.TZ = originalTZ;
    }
  });
});

describe("formatDateForDisplay", () => {
  it("returns 'today' for today's date", () => {
    const today = new Date();
    const dateStr = formatDate(today);
    expect(formatDateForDisplay(dateStr)).toBe("today");
  });

  it("returns 'tomorrow' for tomorrow's date", () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dateStr = formatDate(tomorrow);
    expect(formatDateForDisplay(dateStr)).toBe("tomorrow");
  });

  it("returns 'yesterday' for yesterday's date", () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const dateStr = formatDate(yesterday);
    expect(formatDateForDisplay(dateStr)).toBe("yesterday");
  });

  it("returns 'next <day>' for dates 2-7 days ahead", () => {
    const future = new Date();
    future.setDate(future.getDate() + 3);
    const dateStr = formatDate(future);
    const result = formatDateForDisplay(dateStr);
    expect(result).toMatch(/^next \w+$/);
  });

  it("returns 'last <day>' for dates 2-7 days ago", () => {
    const past = new Date();
    past.setDate(past.getDate() - 3);
    const dateStr = formatDate(past);
    const result = formatDateForDisplay(dateStr);
    expect(result).toMatch(/^last \w+$/);
  });

  it("returns month/day format for dates further away", () => {
    const farFuture = new Date();
    farFuture.setDate(farFuture.getDate() + 30);
    const dateStr = formatDate(farFuture);
    const result = formatDateForDisplay(dateStr);
    // Should be something like "Feb 14" - not "today/tomorrow/next X"
    expect(result).not.toMatch(/^(today|tomorrow|yesterday|next|last)/);
  });

  it("returns original string for invalid dates", () => {
    expect(formatDateForDisplay("not-a-date")).toBe("not-a-date");
    expect(formatDateForDisplay("")).toBe("");
  });
});

describe("isDeferred", () => {
  const daysFromToday = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return formatDate(date);
  };

  it("is true until the day itself", () => {
    expect(isDeferred(daysFromToday(1))).toBe(true);
    expect(isDeferred(daysFromToday(0))).toBe(false);
    expect(isDeferred(daysFromToday(-1))).toBe(false);
  });

  it("ignores invalid dates", () => {
    expect(isDeferred("someday")).toBe(false);
  });
});

describe("describeDue", () => {
  const daysFromToday = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return formatDate(date);
  };

  it("counts the days a task is overdue", () => {
    expect(describeDue(daysFromToday(-1))).toEqual({
      text: "1d overdue",
      state: "overdue",
    });
    expect(describeDue(daysFromToday(-40)).text).toBe("40d overdue");
  });

  it("picks out tasks due today, including ones due at a set time", () => {
    const today = { text: "due today", state: "today" } as const;
    expect(describeDue(daysFromToday(0))).toEqual(today);
    expect(describeDue(`${daysFromToday(0)}T00:01`)).toEqual(today);
    expect(describeDue(`${daysFromToday(0)}T23:59`)).toEqual(today);
  });

  it("counts down the next week", () => {
    expect(describeDue(daysFromToday(1))).toEqual({
      text: "due tomorrow",
      state: "upcoming",
    });
    expect(describeDue(daysFromToday(2)).text).toBe("due in 2d");
    expect(describeDue(daysFromToday(7)).text).toBe("due in 7d");
  });

  it("shows the date after that, with the year when it isn't this year", () => {
    expect(describeDue(daysFromToday(8)).text).not.toContain("due in");
    const nextYear = new Date().getFullYear() + 1;
    expect(describeDue(`${nextYear}-06-15`).text).toContain(`${nextYear}`);
  });

  it("shows invalid dates as they are", () => {
    expect(describeDue("someday")).toEqual({
      text: "due someday",
      state: "upcoming",
    });
  });
});

describe("isChecklistLine", () => {
  it("returns true for valid checklist lines", () => {
    expect(isChecklistLine("- [ ] Task")).toBe(true);
    expect(isChecklistLine("- [x] Done task")).toBe(true);
    expect(isChecklistLine("- [X] Done task")).toBe(true);
    expect(isChecklistLine("* [ ] Task")).toBe(true);
    expect(isChecklistLine("  - [ ] Indented task")).toBe(true);
    expect(isChecklistLine("1. [ ] Numbered task")).toBe(true);
  });

  it("returns false for non-checklist lines", () => {
    expect(isChecklistLine("- Regular list item")).toBe(false);
    expect(isChecklistLine("Just text")).toBe(false);
    expect(isChecklistLine("- [] No space in checkbox")).toBe(false);
    expect(isChecklistLine("- [ ]")).toBe(false); // no text after checkbox
    expect(isChecklistLine("")).toBe(false);
  });
});

describe("extractChecklistInfo", () => {
  it("extracts info from unchecked item", () => {
    const result = extractChecklistInfo("- [ ] My task");
    expect(result.text).toBe("My task");
    expect(result.checked).toBe(false);
    expect(result.indent).toBe("");
    expect(result.listMarker).toBe("-");
  });

  it("extracts info from checked item", () => {
    const result = extractChecklistInfo("- [x] Done task");
    expect(result.text).toBe("Done task");
    expect(result.checked).toBe(true);
  });

  it("handles uppercase X", () => {
    const result = extractChecklistInfo("- [X] Done task");
    expect(result.checked).toBe(true);
  });

  it("preserves indentation", () => {
    const result = extractChecklistInfo("    - [ ] Indented");
    expect(result.indent).toBe("    ");
  });

  it("handles different list markers", () => {
    expect(extractChecklistInfo("* [ ] Task").listMarker).toBe("*");
    expect(extractChecklistInfo("1. [ ] Task").listMarker).toBe("1.");
  });

  it("returns defaults for non-matching lines", () => {
    const result = extractChecklistInfo("not a checklist");
    expect(result.text).toBe("");
    expect(result.checked).toBe(false);
    expect(result.listMarker).toBe("-");
  });
});

describe("sanitizeFilename", () => {
  it("replaces invalid characters with hyphens", () => {
    expect(sanitizeFilename('file:name/test*"foo')).toBe("file-name-test-foo");
  });

  it("replaces spaces with hyphens", () => {
    expect(sanitizeFilename("my task name")).toBe("my-task-name");
  });

  it("collapses multiple hyphens", () => {
    expect(sanitizeFilename("foo---bar")).toBe("foo-bar");
    expect(sanitizeFilename("foo   bar")).toBe("foo-bar");
  });

  it("removes leading and trailing hyphens", () => {
    expect(sanitizeFilename("-foo-")).toBe("foo");
    expect(sanitizeFilename("  foo  ")).toBe("foo");
  });

  it("truncates to 100 characters", () => {
    const longText = "a".repeat(150);
    expect(sanitizeFilename(longText).length).toBe(100);
  });

  it("returns 'untitled-task' for empty result", () => {
    expect(sanitizeFilename("")).toBe("untitled-task");
    expect(sanitizeFilename("---")).toBe("untitled-task");
    expect(sanitizeFilename("***")).toBe("untitled-task");
  });
});

describe("extractWikilinkTarget", () => {
  it("extracts target from simple wikilink", () => {
    expect(extractWikilinkTarget("[[My Task]]")).toBe("My Task");
  });

  it("extracts target from wikilink with alias", () => {
    expect(extractWikilinkTarget("[[My Task|Display Text]]")).toBe("My Task");
  });

  it("returns null for non-wikilink text", () => {
    expect(extractWikilinkTarget("plain text")).toBeNull();
    expect(extractWikilinkTarget("[single bracket]")).toBeNull();
    expect(extractWikilinkTarget("")).toBeNull();
  });

  it("handles wikilinks in surrounding text", () => {
    expect(extractWikilinkTarget("Check out [[task]] here")).toBe("task");
  });
});

describe("escapeYamlString", () => {
  it("escapes backslashes", () => {
    expect(escapeYamlString("foo\\bar")).toBe("foo\\\\bar");
  });

  it("escapes double quotes", () => {
    expect(escapeYamlString('say "hello"')).toBe('say \\"hello\\"');
  });

  it("escapes newlines", () => {
    expect(escapeYamlString("line1\nline2")).toBe("line1\\nline2");
  });

  it("escapes carriage returns", () => {
    expect(escapeYamlString("line1\rline2")).toBe("line1\\rline2");
  });

  it("escapes tabs", () => {
    expect(escapeYamlString("col1\tcol2")).toBe("col1\\tcol2");
  });

  it("handles multiple escapes", () => {
    expect(escapeYamlString('a\\b"c\nd')).toBe('a\\\\b\\"c\\nd');
  });

  it("returns unchanged string if no escaping needed", () => {
    expect(escapeYamlString("normal text")).toBe("normal text");
  });
});

describe("titleToKebabCase", () => {
  it("converts simple title to kebab-case", () => {
    expect(titleToKebabCase("Buy New Faceplate")).toBe("buy-new-faceplate");
    expect(titleToKebabCase("My Task")).toBe("my-task");
  });

  it("handles already lowercase text", () => {
    expect(titleToKebabCase("simple task")).toBe("simple-task");
  });

  it("replaces special characters with hyphens", () => {
    expect(titleToKebabCase("What's next?")).toBe("what-s-next");
    expect(titleToKebabCase("Task: Do something!")).toBe("task-do-something");
    expect(titleToKebabCase('Say "hello"')).toBe("say-hello");
  });

  it("collapses multiple spaces and hyphens", () => {
    expect(titleToKebabCase("foo   bar")).toBe("foo-bar");
    expect(titleToKebabCase("foo---bar")).toBe("foo-bar");
    expect(titleToKebabCase("foo - bar")).toBe("foo-bar");
  });

  it("trims leading and trailing whitespace and hyphens", () => {
    expect(titleToKebabCase("  My Task  ")).toBe("my-task");
    expect(titleToKebabCase("---task---")).toBe("task");
  });

  it("returns null for empty or whitespace-only input", () => {
    expect(titleToKebabCase("")).toBeNull();
    expect(titleToKebabCase("   ")).toBeNull();
  });

  it("returns null for input that becomes empty after sanitization", () => {
    expect(titleToKebabCase("???")).toBeNull();
    expect(titleToKebabCase("---")).toBeNull();
    expect(titleToKebabCase("!@#$%")).toBeNull();
  });

  it("truncates to 100 characters", () => {
    const longTitle = "a".repeat(150);
    const result = titleToKebabCase(longTitle);
    expect(result).not.toBeNull();
    expect(result!.length).toBe(100);
  });

  it("handles mixed case and punctuation", () => {
    expect(titleToKebabCase("Buy new faceplate for pub Cajon")).toBe(
      "buy-new-faceplate-for-pub-cajon"
    );
  });

  it("handles numbers", () => {
    expect(titleToKebabCase("Task 123")).toBe("task-123");
    expect(titleToKebabCase("2024 Goals")).toBe("2024-goals");
  });
});

describe("changing tasks", () => {
  const today = formatDate(new Date());
  const file = {} as TFile;

  /** Run an update on some frontmatter and return what it became */
  async function update(
    frontmatter: Record<string, unknown>,
    change: (app: App) => Promise<unknown>
  ) {
    const processFrontMatter = (
      _file: TFile,
      edit: (frontmatter: unknown) => void
    ) => {
      edit(frontmatter);
      return Promise.resolve();
    };
    await change({ fileManager: { processFrontMatter } } as unknown as App);
    return frontmatter;
  }

  it("sets completed-at when a task is done or dropped", async () => {
    for (const status of ["done", "dropped"] as const) {
      const result = await update({ status: "ready" }, (app) =>
        setTaskStatus(file, app, status)
      );
      expect(result).toEqual({
        status,
        "updated-at": today,
        "completed-at": today,
      });
    }
  });

  it("clears completed-at when a task is reopened", async () => {
    const result = await update(
      { status: "done", "completed-at": "2026-01-01" },
      (app) => setTaskStatus(file, app, "in-progress")
    );
    expect(result).toEqual({ status: "in-progress", "updated-at": today });
  });

  it("leaves a task alone when it already has the status", async () => {
    const done = { status: "done", "completed-at": "2026-01-01" };
    const result = await update({ ...done }, (app) =>
      setTaskStatus(file, app, "done")
    );
    expect(result).toEqual(done);
  });

  it("toggles between ready and done", async () => {
    const task = { status: "blocked" };
    await update(task, (app) => toggleTaskStatus(file, app));
    expect(task.status).toBe("done");
    await update(task, (app) => toggleTaskStatus(file, app));
    expect(task.status).toBe("ready");
  });

  it("fixes completed-at when it doesn't match the status", async () => {
    const closed = await update({ status: "dropped" }, (app) =>
      syncCompletedAt(file, app)
    );
    expect(closed).toEqual({
      status: "dropped",
      "updated-at": today,
      "completed-at": today,
    });

    const reopened = await update(
      { status: "ready", "completed-at": "2026-01-01" },
      (app) => syncCompletedAt(file, app)
    );
    expect(reopened).toEqual({ status: "ready", "updated-at": today });
  });

  it("leaves completed-at alone when it already matches", async () => {
    for (const task of [
      { status: "done", "completed-at": "2026-01-01" },
      { status: "ready" },
      { status: "don", "completed-at": "2026-01-01" }, // Still being typed
    ]) {
      const result = await update({ ...task }, (app) =>
        syncCompletedAt(file, app)
      );
      expect(result).toEqual(task);
    }
  });

  it("sets and clears dates", async () => {
    const task: Record<string, unknown> = { status: "ready" };
    await update(task, (app) => setTaskDate(file, app, "due", "2027-01-01"));
    expect(task).toEqual({
      status: "ready",
      due: "2027-01-01",
      "updated-at": today,
    });
    await update(task, (app) => setTaskDate(file, app, "due", null));
    expect(task).toEqual({ status: "ready", "updated-at": today });
  });
});
