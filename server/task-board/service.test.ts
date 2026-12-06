import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createTaskBoards, TaskBoardError, type TaskNotice } from "./service.ts";

const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const TEAM: Record<string, string[]> = { "section:": ["writer", "editor", "chief", "person:owner"], "section:Docs": ["filmmaker"] };

function harness(dir = mkdtempSync(join(tmpdir(), "omb-task-board-"))) {
  if (!dirs.includes(dir)) dirs.push(dir);
  const h = { clock: T0, notices: [] as TaskNotice[], changes: [] as string[] };
  const boards = createTaskBoards({ dataDir: dir, now: () => h.clock, actorIn: (workspaceId, actor) => TEAM[workspaceId]?.includes(actor) ?? false });
  boards.onNotice((notice) => h.notices.push(notice));
  boards.onChange((boardId, cardId) => h.changes.push(cardId ?? boardId));
  const board = boards.boards.list("all")[0] ?? boards.boards.create({ name: "Content factory", workspaceId: "section:" });
  return { h, boards, board, dir };
}

const fails = (run: () => unknown, status = 400): string => {
  try { run(); } catch (error) {
    expect(error).toBeInstanceOf(TaskBoardError);
    expect((error as TaskBoardError).status).toBe(status);
    return (error as Error).message;
  }
  throw new Error("expected a refusal");
};

describe("boards", () => {
  it("creates, renames, restricts workflows, sets an SLA and archives", () => {
    const { boards, board } = harness();
    expect(board).toMatchObject({ name: "Content factory", workspaceId: "section:", sla: {} });
    expect(fails(() => boards.boards.create({ name: "content factory", workspaceId: "section:" }), 409)).toContain("already has a board");
    const changed = boards.boards.update(board.id, { name: "Factory", allowedWorkflows: ["content-factory", "documentary-studio"], sla: { AWAITING_APPROVAL: 48 } });
    expect(changed).toMatchObject({ name: "Factory", allowedWorkflows: ["content-factory", "documentary-studio"], sla: { AWAITING_APPROVAL: 48 } });
    expect(boards.boards.update(board.id, { sla: { AWAITING_APPROVAL: null } }).sla).toEqual({});
    fails(() => boards.boards.update(board.id, { sla: { SOMEWHERE: 2 } }));
    boards.boards.update(board.id, { archived: true });
    expect(boards.boards.list("all")).toEqual([]);
    expect(boards.boards.list(["section:"], true)).toHaveLength(1);
    expect(fails(() => boards.cards.create(board.id, { title: "Late" }, "writer"), 409)).toContain("archived");
  });

  it("keeps each team's boards to itself", () => {
    const { boards } = harness();
    boards.boards.create({ name: "Docs", workspaceId: "section:Docs" });
    expect(boards.boards.list(["section:Docs"]).map((one) => one.name)).toEqual(["Docs"]);
    expect(boards.boards.list(["section:"]).map((one) => one.name)).toEqual(["Content factory"]);
  });
});

describe("cards", () => {
  it("starts researched, held by its creator, with one history line", () => {
    const { boards, board } = harness();
    const card = boards.cards.create(board.id, { title: "  GTA 6   reel ", workflow: "content-factory", subtasks: ["Script", { text: "Cut", done: true }] }, "writer");
    expect(card).toMatchObject({
      title: "GTA 6 reel", status: "RESEARCHED", priority: "normal", sender: "writer", assignee: "writer", enteredColumnAt: T0,
      subtasks: [{ text: "Script", done: false }, { text: "Cut", done: true }], overdue: false, dueAt: null,
    });
    expect(card.history).toEqual([{ at: T0, by: "writer", to: "RESEARCHED" }]);
  });

  it("takes only the board's workflows when it lists some", () => {
    const { boards, board } = harness();
    boards.boards.update(board.id, { allowedWorkflows: ["content-factory"] });
    expect(boards.cards.create(board.id, { title: "A" }, "writer").workflow).toBe("content-factory");
    expect(boards.cards.create(board.id, { title: "B", workflow: "CONTENT-FACTORY" }, "writer").workflow).toBe("content-factory");
    expect(fails(() => boards.cards.create(board.id, { title: "C", workflow: "documentary" }, "writer"))).toContain("content-factory");
  });

  it("refuses an assignee outside the board's team", () => {
    const { boards, board } = harness();
    fails(() => boards.cards.create(board.id, { title: "A", assignee: "filmmaker" }, "writer"), 403);
  });

  it("needs a reason to be blocked, and keeps it while blocked", () => {
    const { boards, board } = harness();
    const card = boards.cards.create(board.id, { title: "A" }, "writer");
    expect(fails(() => boards.cards.move(card.id, { status: "BLOCKED" }, "writer"))).toContain("blockers");
    boards.cards.move(card.id, { status: "BLOCKED", blockers: "Waiting for the client's logo" }, "writer");
    expect(fails(() => boards.cards.update(card.id, { blockers: "" }, "writer"))).toContain("blockers");
    expect(boards.cards.move(card.id, { status: "WRITING" }, "writer").blockers).toBe("");
  });

  it("refuses dependencies that are missing, itself or a loop", () => {
    const { boards, board } = harness();
    const a = boards.cards.create(board.id, { title: "A" }, "writer");
    const b = boards.cards.create(board.id, { title: "B", dependencies: [a.id] }, "writer");
    fails(() => boards.cards.update(a.id, { dependencies: [b.id] }, "writer"));
    fails(() => boards.cards.update(a.id, { dependencies: [a.id] }, "writer"));
    fails(() => boards.cards.update(a.id, { dependencies: ["nope"] }, "writer"));
  });

  it("moves with a history line, a fresh column clock and no old column deadline", () => {
    const { h, boards, board } = harness();
    const card = boards.cards.create(board.id, { title: "A", columnDueAt: T0 + HOUR }, "writer");
    h.clock += 5 * HOUR;
    const moved = boards.cards.move(card.id, { status: "AWAITING_APPROVAL", note: "Draft ready" }, "writer");
    expect(moved).toMatchObject({ status: "AWAITING_APPROVAL", enteredColumnAt: T0 + 5 * HOUR });
    expect(moved.columnDueAt).toBeUndefined();
    expect(moved.history.at(-1)).toEqual({ at: T0 + 5 * HOUR, by: "writer", from: "RESEARCHED", to: "AWAITING_APPROVAL", note: "Draft ready" });
    const commented = boards.cards.comment(card.id, "Client asked for a shorter cut", "editor");
    expect(commented.status).toBe("AWAITING_APPROVAL");
    expect(commented.history.at(-1)).toMatchObject({ by: "editor", note: "Client asked for a shorter cut" });
    expect(commented.history.at(-1)?.to).toBeUndefined();
  });

  it("keeps its cards after a restart", () => {
    const first = harness();
    const card = first.boards.cards.create(first.board.id, { title: "A", files: ["Main/Notes/Plan.md"] }, "writer");
    const again = harness(first.dir);
    expect(again.boards.cards.get(card.id)).toMatchObject({ title: "A", files: ["Main/Notes/Plan.md"] });
    expect(again.boards.boards.list("all").map((one) => one.name)).toContain("Content factory");
  });
});

describe("notices", () => {
  it("tells the sender and a new assignee when a card moves, never the one who moved it", () => {
    const { h, boards, board } = harness();
    const card = boards.cards.create(board.id, { title: "A", assignee: "editor" }, "writer");
    expect(h.notices.map((one) => [one.kind, one.to])).toEqual([["assigned", ["editor"]]]);
    h.notices.length = 0;
    boards.cards.move(card.id, { status: "WRITING", assignee: "chief" }, "editor");
    expect(h.notices.map((one) => [one.kind, one.to, one.chief])).toEqual([["moved", ["chief", "writer"], false]]);
    h.notices.length = 0;
    boards.cards.move(card.id, { status: "IN_EDITING" }, "writer");
    expect(h.notices).toEqual([]);
  });

  it("tells the sender and the team's Chief when a card is blocked", () => {
    const { h, boards, board } = harness();
    const card = boards.cards.create(board.id, { title: "A" }, "writer");
    boards.cards.move(card.id, { status: "BLOCKED", blockers: "No footage" }, "editor");
    expect(h.notices.map((one) => [one.kind, one.to, one.chief, one.card.blockers])).toEqual([["blocked", ["writer"], true, "No footage"]]);
  });

  it("tells the sender when a card is published, failed or archived", () => {
    const { h, boards, board } = harness();
    for (const status of ["PUBLISHED", "FAILED", "ARCHIVED"] as const) {
      const card = boards.cards.create(board.id, { title: status }, "writer");
      boards.cards.move(card.id, { status }, "editor");
    }
    expect(h.notices.map((one) => [one.kind, one.card.status, one.to])).toEqual([
      ["ended", "PUBLISHED", ["writer"]], ["ended", "FAILED", ["writer"]], ["ended", "ARCHIVED", ["writer"]],
    ]);
  });

  it("tells the new assignee when a card changes hands", () => {
    const { h, boards, board } = harness();
    const card = boards.cards.create(board.id, { title: "A" }, "writer");
    const assigned = boards.cards.assign(card.id, { assignee: "editor", recipient: "person:owner" }, "writer");
    expect(assigned).toMatchObject({ assignee: "editor", recipient: "person:owner" });
    expect(h.notices.map((one) => [one.kind, one.to])).toEqual([["assigned", ["editor"]]]);
    expect(boards.cards.assign(card.id, { recipient: null }, "writer").recipient).toBeUndefined();
  });

  it("reports a card past its column SLA once per deadline, to its assignee and the Chief", () => {
    const { h, boards, board } = harness();
    boards.boards.update(board.id, { sla: { AWAITING_APPROVAL: 48 } });
    const card = boards.cards.create(board.id, { title: "A", status: "AWAITING_APPROVAL", assignee: "editor" }, "writer");
    h.notices.length = 0;
    expect(boards.cards.get(card.id)).toMatchObject({ dueAt: T0 + 48 * HOUR, overdue: false });
    expect(boards.nextDueAt()).toBe(T0 + 48 * HOUR);
    h.clock = T0 + 48 * HOUR + 1;
    expect(boards.cards.get(card.id).overdue).toBe(true);
    expect(boards.cards.list({ boardIds: [board.id], overdue: true }).map((one) => one.id)).toEqual([card.id]);
    expect(boards.sweep()).toBe(1);
    expect(h.notices.map((one) => [one.kind, one.to, one.chief])).toEqual([["overdue", ["editor"], true]]);
    h.clock += HOUR;
    expect(boards.sweep()).toBe(0);
    expect(h.notices).toHaveLength(1);
    boards.cards.update(card.id, { columnDueAt: h.clock + HOUR }, "editor");
    h.clock += 2 * HOUR;
    expect(boards.sweep()).toBe(1);
    expect(h.notices).toHaveLength(2);
  });

  it("stops counting deadlines once a card is published", () => {
    const { h, boards, board } = harness();
    const card = boards.cards.create(board.id, { title: "A", columnDueAt: T0 + HOUR }, "writer");
    boards.cards.move(card.id, { status: "PUBLISHED" }, "writer");
    h.clock += 10 * HOUR;
    expect(boards.cards.get(card.id).overdue).toBe(false);
    expect(boards.sweep()).toBe(0);
  });
});
