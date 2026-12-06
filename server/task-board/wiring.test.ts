import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { RequestAuth } from "../request-auth.ts";
import { createTaskBoardHost, TASK_BOARD_TOOL_PATH, type TaskBoardBot } from "./wiring.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const BOTS: TaskBoardBot[] = [
  { id: "chief", name: "Arken", chiefOfStaff: true },
  { id: "writer", name: "Writer" },
  { id: "editor", name: "Editor" },
  { id: "filmmaker", name: "Filmmaker", section: "Docs" },
];

function harness() {
  const dir = mkdtempSync(join(tmpdir(), "omb-task-board-host-"));
  dirs.push(dir);
  const sent = { bots: [] as Array<{ to: string; body: string }>, people: [] as Array<{ to: string; body: string }>, frames: [] as unknown[] };
  const host = createTaskBoardHost({
    dataDir: dir,
    bots: () => BOTS,
    people: () => [{ actor: "person:owner", name: "João" }],
    personOf: () => "person:owner",
    personSees: () => true,
    isAdmin: () => true,
    broadcast: (frame) => sent.frames.push(frame),
    noticeBot: (bot, text) => sent.bots.push({ to: bot.id, body: text.body }),
    noticePerson: (person, text) => sent.people.push({ to: person, body: text.body }),
    line: (key, params) => `${key}:${params.card}`,
  });
  const call = async (botId: string, action: string, body: Record<string, unknown> = {}) => {
    let answer: { status: number; body: Record<string, unknown> } = { status: 0, body: {} };
    await host.toolRoutes({
      method: "POST", path: `${TASK_BOARD_TOOL_PATH}/${action}`, botId, readBody: async () => body,
      res: {} as never, json: ((_res: unknown, status: number, out: Record<string, unknown>) => { answer = { status, body: out }; }) as never,
    });
    const parsed = answer.status === 200 ? JSON.parse(String(answer.body.text)) as Record<string, any> : null;
    return { status: answer.status, error: answer.body.error as string | undefined, value: parsed };
  };
  return { host, sent, call };
}

describe("the bots' board tools", () => {
  it("answer every card change with the whole card, names included", async () => {
    const { call } = harness();
    const board = (await call("writer", "create_board", { name: "Content factory" })).value!.board;
    const created = (await call("writer", "create", { board: "Content factory", title: "Reel", assignee: "Editor", fields: { subtasks: [{ text: "Script" }] } })).value!.card;
    expect(created).toMatchObject({ boardId: board.id, assignee: "editor", assigneeName: "Editor", sender: "writer", senderName: "Writer", status: "RESEARCHED" });
    const moved = (await call("editor", "move", { id: created.id, status: "WRITING", note: "On it" })).value!.card;
    expect(moved.history).toHaveLength(2);
    expect(moved.subtasks).toEqual([{ text: "Script", done: false }]);
    const listed = (await call("chief", "list", { board: board.id, assignee: "editor" })).value!.cards;
    expect(listed.map((one: { id: string }) => one.id)).toEqual([created.id]);
  });

  it("keep a team's boards from bots of another team", async () => {
    const { call } = harness();
    const board = (await call("writer", "create_board", { name: "Content factory" })).value!.board;
    const card = (await call("writer", "create", { board: board.id, title: "Reel" })).value!.card;
    expect((await call("filmmaker", "list_boards")).value!.boards).toEqual([]);
    expect((await call("filmmaker", "get", { id: card.id })).status).toBe(404);
    expect((await call("filmmaker", "move", { id: card.id, status: "WRITING" })).status).toBe(404);
    expect((await call("writer", "assign", { id: card.id, assignee: "filmmaker" })).status).toBe(403);
  });

  it("let a Chief reach the departments it manages", async () => {
    const { call } = harness();
    BOTS[0]!.managedSections = ["Docs"];
    try {
      const board = (await call("filmmaker", "create_board", { name: "Documentary studio" })).value!.board;
      expect((await call("chief", "list_boards")).value!.boards.map((one: { id: string }) => one.id)).toContain(board.id);
    } finally {
      delete BOTS[0]!.managedSections;
    }
  });

  it("deliver a blocked card to its sender and the team's Chief, and an ended one to a person who sent it", async () => {
    const { host, sent, call } = harness();
    const board = (await call("writer", "create_board", { name: "Content factory" })).value!.board;
    const card = (await call("writer", "create", { board: board.id, title: "Reel" })).value!.card;
    await call("editor", "move", { id: card.id, status: "BLOCKED", fields: { blockers: "No footage" } });
    expect(sent.bots).toEqual([{ to: "writer", body: "blocked:Reel" }, { to: "chief", body: "blocked:Reel" }]);
    const mine = host.service.cards.create(board.id, { title: "Thumbnail", assignee: "editor" }, "person:owner");
    await call("editor", "move", { id: mine.id, status: "PUBLISHED" });
    expect(sent.people).toEqual([{ to: "person:owner", body: "ended:Thumbnail" }]);
    expect(sent.frames.length).toBeGreaterThan(0);
  });
});

describe("the people's routes", () => {
  it("show only the teams a person can see", async () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-task-board-host-"));
    dirs.push(dir);
    const host = createTaskBoardHost({
      dataDir: dir, bots: () => BOTS, people: () => [], personOf: () => "person:mira@example.com",
      personSees: (_auth, bot) => bot.section === "Docs", isAdmin: () => false,
      broadcast: () => {}, noticeBot: () => {}, noticePerson: () => {}, line: () => "",
    });
    host.service.boards.create({ name: "Main", workspaceId: "section:" });
    host.service.boards.create({ name: "Docs", workspaceId: "section:Docs" });
    let out: { status: number; body: any } = { status: 0, body: null };
    await host.routes({
      req: { resume() {} } as never, res: { setHeader() {} } as never, url: new URL("http://x/api/task-board"), path: "/api/task-board", method: "GET",
      auth: { kind: "session" } as unknown as RequestAuth, json: ((_res: unknown, status: number, body: unknown) => { out = { status, body }; }) as never, readBody: (async () => ({})) as never,
    });
    expect(out.status).toBe(200);
    expect(out.body.boards.map((one: { name: string }) => one.name)).toEqual(["Docs"]);
  });
});

describe("the bots' one task_board tool", () => {
  it("explains itself on help and takes card fields at the top level or in fields", async () => {
    const { host, call } = harness();
    let help = "";
    await host.toolRoutes({
      method: "POST", path: `${TASK_BOARD_TOOL_PATH}/help`, botId: "writer", readBody: async () => ({}),
      res: {} as never, json: ((_res: unknown, _status: number, out: Record<string, unknown>) => { help = String(out.text); }) as never,
    });
    expect(help).toContain("IN_PRODUCTION");
    expect(help).toContain("move {id, status");
    const board = (await call("writer", "create_board", { fields: { name: "Factory", allowedWorkflows: ["content-factory"] } })).value!.board;
    expect(board.allowedWorkflows).toEqual(["content-factory"]);
    const card = (await call("writer", "create", { board: "Factory", title: "Reel", fields: { title: "ignored", priority: "urgent" } })).value!.card;
    expect(card).toMatchObject({ title: "Reel", priority: "urgent", workflow: "content-factory" });
  });
});
