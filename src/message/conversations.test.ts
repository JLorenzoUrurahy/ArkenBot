import { describe, expect, it } from "vitest";
import type { Bot, Group } from "@/state/store";
import { conversations } from "./conversations";

const bot = (id: string, fields: Partial<Bot> = {}) => ({ id, name: id, threadId: `t-${id}`, unread: false, tasks: [], ...fields }) as unknown as Bot;
const room = (id: string, fields: Partial<Group> = {}) => ({ id, name: id, threadId: `r-${id}`, unread: false, createdAt: 1, memberIds: [], ...fields }) as unknown as Group;

describe("the messenger's conversation list", () => {
  it("puts what waits on the person first, then work under way, then unread, then the newest", () => {
    const rows = conversations([
      bot("old", { tasks: [{ threadId: "a", updatedAt: 10 }] as Bot["tasks"] }),
      bot("new", { tasks: [{ threadId: "b", updatedAt: 50 }] as Bot["tasks"] }),
      bot("asks", { tasks: [{ threadId: "c", updatedAt: 1, activity: "waiting-on-you" }] as Bot["tasks"] }),
      bot("busy", { busy: true }),
      bot("unread", { tasks: [{ threadId: "d", updatedAt: 2, unread: true }] as Bot["tasks"] }),
    ], [room("team", { createdAt: 30 })]);
    expect(rows.map((row) => [row.id, row.status])).toEqual([
      ["asks", "needs-you"], ["busy", "working"], ["unread", "unread"], ["new", "idle"], ["team", "idle"], ["old", "idle"],
    ]);
  });

  it("leaves out hidden bots, other computers' places and bot-to-bot channels", () => {
    const rows = conversations([bot("shown"), bot("hidden", { hidden: true })], [room("room"), room("dm", { dm: true })]);
    expect(rows.map((row) => row.id).sort()).toEqual(["room", "shown"]);
  });

  it("finds a conversation by any part of its name, whatever the case", () => {
    const rows = conversations([bot("Scout Finder"), bot("Marketing")], [room("Central de Publicações")], "  publica ");
    expect(rows.map((row) => row.name)).toEqual(["Central de Publicações"]);
  });

  it("marks a room unread or working from the room itself", () => {
    const rows = conversations([], [room("quiet"), room("busy", { working: true }), room("news", { unread: true })]);
    expect(rows.map((row) => [row.id, row.status])).toEqual([["busy", "working"], ["news", "unread"], ["quiet", "idle"]]);
  });
});
