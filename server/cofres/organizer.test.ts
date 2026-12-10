import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { OrganizerStore } from "./organizer.ts";

describe("reminders, to-dos and projects", () => {
  it("links to-dos to projects and files, and keeps them when a project goes", () => {
    const store = new OrganizerStore(mkdtempSync(join(tmpdir(), "organizer-")));
    const project = store.addProject({ name: "Mudança", link: "Main/Projects/Mudança" });
    const todo = store.addTodo({ title: "Orçar caminhão", projectId: project.id, due: "2026-02-10" });
    expect(() => store.addTodo({ title: "x", projectId: "nope" })).toThrow("No project");
    expect(() => store.addTodo({ title: "x", due: "amanhã" })).toThrow("2026-12-31");
    expect(store.updateTodo(todo.id, { done: true }).done).toBe(true);
    store.removeProject(project.id);
    expect(store.all()).toMatchObject({ projects: [], todos: [{ title: "Orçar caminhão", projectId: null, done: true }] });
    store.close();
  });

  it("hands each reminder out once when its time comes, and again after it moves", () => {
    let now = Date.UTC(2026, 0, 1, 12);
    const store = new OrganizerStore(mkdtempSync(join(tmpdir(), "organizer-")), () => now);
    const reminder = store.apply("add", "reminder", null, { title: "Pagar IPVA", at: "2026-01-01T13:00:00Z" })!;
    expect(store.takeDue()).toEqual([]);
    now += 2 * 3_600_000;
    expect(store.takeDue().map((one) => one.title)).toEqual(["Pagar IPVA"]);
    expect(store.takeDue()).toEqual([]);
    store.apply("update", "reminder", reminder.id, { at: now - 1 });
    expect(store.takeDue()).toHaveLength(1);
    expect(() => store.apply("remove", "todo", null, {})).toThrow("id");
    store.close();
  });
});
