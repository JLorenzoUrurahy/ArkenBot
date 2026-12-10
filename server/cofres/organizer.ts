import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Organizer, Project, ProjectStatus, Reminder, Todo } from "../../shared/cofres.ts";
import { painelLayoutOf, type PainelLayout } from "../../shared/painel.ts";
import { CofresError, cleanPath } from "./files.ts";

export const ORGANIZER_DB = "cofres.db";
const STATUSES: readonly ProjectStatus[] = ["active", "paused", "done"];
const ITEMS_MAX = 5_000;

type Row = Record<string, unknown>;
type Patch = Record<string, unknown>;

const text = (value: unknown, field: string, max: number, required = false): string => {
  if (value === undefined || value === null) {
    if (required) throw new CofresError(`Give a ${field}.`, 400);
    return "";
  }
  if (typeof value !== "string") throw new CofresError(`The ${field} is text.`, 400);
  const clean = value.trim();
  if (required && !clean) throw new CofresError(`Give a ${field}.`, 400);
  if (clean.length > max) throw new CofresError(`The ${field} takes up to ${max} characters.`, 400);
  return clean;
};
const link = (value: unknown): string | null => (value === null || value === undefined || value === "" ? null : cleanPath(value) || null);
const day = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) throw new CofresError("A due day looks like 2026-12-31.", 400);
  return value;
};
const moment = (value: unknown): number => {
  const at = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(at)) throw new CofresError("Give when to remind, like 2026-12-31T09:00:00-03:00.", 400);
  return at;
};

const projectOf = (row: Row): Project => ({ id: String(row.id), name: String(row.name), status: row.status as ProjectStatus, notes: String(row.notes), link: (row.link as string | null) ?? null, created: Number(row.created) });
const todoOf = (row: Row): Todo => ({
  id: String(row.id), title: String(row.title), done: Boolean(row.done), projectId: (row.project_id as string | null) ?? null,
  due: (row.due as string | null) ?? null, link: (row.link as string | null) ?? null, created: Number(row.created),
});
const reminderOf = (row: Row): Reminder => ({
  id: String(row.id), title: String(row.title), notes: String(row.notes), at: Number(row.at), sentAt: row.sent_at === null ? null : Number(row.sent_at),
  done: Boolean(row.done), link: (row.link as string | null) ?? null, created: Number(row.created),
});

export class OrganizerStore {
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(dataDir: string, now: () => number = Date.now) {
    this.now = now;
    this.db = new DatabaseSync(join(dataDir, ORGANIZER_DB));
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, notes TEXT NOT NULL, link TEXT, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, done INTEGER NOT NULL, project_id TEXT, due TEXT, link TEXT, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS painel (person TEXT PRIMARY KEY, layout TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reminders (id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL, at INTEGER NOT NULL, sent_at INTEGER, done INTEGER NOT NULL, link TEXT, created INTEGER NOT NULL);
    `);
  }

  close(): void {
    this.db.close();
  }

  /** `person`: whose layout, so each person who opens the panel keeps their own. */
  layout(person: string): PainelLayout {
    const row = this.db.prepare("SELECT layout FROM painel WHERE person = ?").get(person) as { layout: string } | undefined;
    let stored: unknown = null;
    try { stored = row ? JSON.parse(row.layout) : null; } catch { stored = null; }
    return painelLayoutOf(stored);
  }

  saveLayout(person: string, value: unknown): PainelLayout {
    const layout = painelLayoutOf(value);
    this.db.prepare("INSERT INTO painel (person, layout) VALUES (?, ?) ON CONFLICT(person) DO UPDATE SET layout = excluded.layout").run(person, JSON.stringify(layout));
    return layout;
  }

  all(): Organizer {
    return {
      projects: (this.db.prepare("SELECT * FROM projects ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, created").all() as Row[]).map(projectOf),
      todos: (this.db.prepare("SELECT * FROM todos ORDER BY done, due IS NULL, due, created").all() as Row[]).map(todoOf),
      reminders: (this.db.prepare("SELECT * FROM reminders ORDER BY done, at").all() as Row[]).map(reminderOf),
    };
  }

  private room(table: "projects" | "todos" | "reminders"): void {
    const { count } = this.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
    if (count >= ITEMS_MAX) throw new CofresError(`There are already ${ITEMS_MAX} of these; remove some first.`, 409);
  }

  private project(id: string): Project {
    const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new CofresError("No project has that id.", 404);
    return projectOf(row);
  }

  private projectId(value: unknown): string | null {
    if (value === null || value === undefined || value === "") return null;
    return this.project(String(value)).id;
  }

  addProject(input: Patch): Project {
    this.room("projects");
    const status = input.status === undefined ? "active" : input.status;
    if (!STATUSES.includes(status as ProjectStatus)) throw new CofresError("A project is active, paused or done.", 400);
    const project: Project = { id: randomUUID(), name: text(input.name, "name", 200, true), status: status as ProjectStatus, notes: text(input.notes, "notes", 4_000), link: link(input.link), created: this.now() };
    this.db.prepare("INSERT INTO projects (id, name, status, notes, link, created) VALUES (?, ?, ?, ?, ?, ?)").run(project.id, project.name, project.status, project.notes, project.link, project.created);
    return project;
  }

  updateProject(id: string, input: Patch): Project {
    const old = this.project(id);
    if (input.status !== undefined && !STATUSES.includes(input.status as ProjectStatus)) throw new CofresError("A project is active, paused or done.", 400);
    const next: Project = {
      ...old,
      ...(input.name !== undefined ? { name: text(input.name, "name", 200, true) } : {}),
      ...(input.status !== undefined ? { status: input.status as ProjectStatus } : {}),
      ...(input.notes !== undefined ? { notes: text(input.notes, "notes", 4_000) } : {}),
      ...(input.link !== undefined ? { link: link(input.link) } : {}),
    };
    this.db.prepare("UPDATE projects SET name = ?, status = ?, notes = ?, link = ? WHERE id = ?").run(next.name, next.status, next.notes, next.link, id);
    return next;
  }

  /** Removes the project; its to-dos stay, without a project. */
  removeProject(id: string): void {
    this.project(id);
    this.db.prepare("UPDATE todos SET project_id = NULL WHERE project_id = ?").run(id);
    this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
  }

  private todo(id: string): Todo {
    const row = this.db.prepare("SELECT * FROM todos WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new CofresError("No to-do has that id.", 404);
    return todoOf(row);
  }

  addTodo(input: Patch): Todo {
    this.room("todos");
    const todo: Todo = { id: randomUUID(), title: text(input.title, "title", 500, true), done: false, projectId: this.projectId(input.projectId), due: day(input.due), link: link(input.link), created: this.now() };
    this.db.prepare("INSERT INTO todos (id, title, done, project_id, due, link, created) VALUES (?, ?, 0, ?, ?, ?, ?)").run(todo.id, todo.title, todo.projectId, todo.due, todo.link, todo.created);
    return todo;
  }

  updateTodo(id: string, input: Patch): Todo {
    const old = this.todo(id);
    const next: Todo = {
      ...old,
      ...(input.title !== undefined ? { title: text(input.title, "title", 500, true) } : {}),
      ...(typeof input.done === "boolean" ? { done: input.done } : {}),
      ...(input.projectId !== undefined ? { projectId: this.projectId(input.projectId) } : {}),
      ...(input.due !== undefined ? { due: day(input.due) } : {}),
      ...(input.link !== undefined ? { link: link(input.link) } : {}),
    };
    this.db.prepare("UPDATE todos SET title = ?, done = ?, project_id = ?, due = ?, link = ? WHERE id = ?").run(next.title, next.done ? 1 : 0, next.projectId, next.due, next.link, id);
    return next;
  }

  removeTodo(id: string): void {
    this.todo(id);
    this.db.prepare("DELETE FROM todos WHERE id = ?").run(id);
  }

  private reminder(id: string): Reminder {
    const row = this.db.prepare("SELECT * FROM reminders WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new CofresError("No reminder has that id.", 404);
    return reminderOf(row);
  }

  addReminder(input: Patch): Reminder {
    this.room("reminders");
    const reminder: Reminder = { id: randomUUID(), title: text(input.title, "title", 500, true), notes: text(input.notes, "notes", 4_000), at: moment(input.at), sentAt: null, done: false, link: link(input.link), created: this.now() };
    this.db.prepare("INSERT INTO reminders (id, title, notes, at, sent_at, done, link, created) VALUES (?, ?, ?, ?, NULL, 0, ?, ?)").run(reminder.id, reminder.title, reminder.notes, reminder.at, reminder.link, reminder.created);
    return reminder;
  }

  /** A new time sends the reminder again when it comes. */
  updateReminder(id: string, input: Patch): Reminder {
    const old = this.reminder(id);
    const at = input.at !== undefined ? moment(input.at) : old.at;
    const next: Reminder = {
      ...old,
      ...(input.title !== undefined ? { title: text(input.title, "title", 500, true) } : {}),
      ...(input.notes !== undefined ? { notes: text(input.notes, "notes", 4_000) } : {}),
      ...(typeof input.done === "boolean" ? { done: input.done } : {}),
      ...(input.link !== undefined ? { link: link(input.link) } : {}),
      at, sentAt: at !== old.at ? null : old.sentAt,
    };
    this.db.prepare("UPDATE reminders SET title = ?, notes = ?, at = ?, sent_at = ?, done = ?, link = ? WHERE id = ?").run(next.title, next.notes, next.at, next.sentAt, next.done ? 1 : 0, next.link, id);
    return next;
  }

  removeReminder(id: string): void {
    this.reminder(id);
    this.db.prepare("DELETE FROM reminders WHERE id = ?").run(id);
  }

  /** The reminders whose time has come and that have not gone out, marked as sent. */
  takeDue(): Reminder[] {
    const now = this.now();
    const due = (this.db.prepare("SELECT * FROM reminders WHERE done = 0 AND sent_at IS NULL AND at <= ? ORDER BY at LIMIT 50").all(now) as Row[]).map(reminderOf);
    for (const one of due) this.db.prepare("UPDATE reminders SET sent_at = ? WHERE id = ?").run(now, one.id);
    return due.map((one) => ({ ...one, sentAt: now }));
  }

  /** One call for the bots and the routes: kind is project, todo or reminder. */
  apply(action: "add" | "update" | "remove", kind: "project" | "todo" | "reminder", id: string | null, input: Patch): Project | Todo | Reminder | null {
    if (action !== "add" && !id) throw new CofresError(`Give the ${kind}'s id.`, 400);
    if (kind === "project") return action === "add" ? this.addProject(input) : action === "update" ? this.updateProject(id!, input) : (this.removeProject(id!), null);
    if (kind === "todo") return action === "add" ? this.addTodo(input) : action === "update" ? this.updateTodo(id!, input) : (this.removeTodo(id!), null);
    return action === "add" ? this.addReminder(input) : action === "update" ? this.updateReminder(id!, input) : (this.removeReminder(id!), null);
  }
}
