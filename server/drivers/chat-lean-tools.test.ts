import { describe, expect, it } from "vitest";

import type { ChatToolDefinition } from "./chat-mcp-tools.ts";
import { FIND_TOOLS, LeanTools } from "./chat-lean-tools.ts";

const tool = (name: string, description: string): ChatToolDefinition => ({ type: "function", function: { name, description: `${description} ${"detail ".repeat(60)}`,
  parameters: { type: "object", properties: { text: { type: "string", description: "What to send. ".repeat(20) } }, required: ["text"] } } });
const ask = tool("ask_user", "Ask the person.");
const all = [ask, tool("calendar_create_event", "Create a calendar event."), tool("send_email", "Send an email message."), tool("task_board", "Team task boards."),
  ...Array.from({ length: 40 }, (_, index) => tool(`other_${index}`, "Something else."))];
const names = (definitions: ChatToolDefinition[]) => definitions.map((definition) => definition.function.name);
const bytes = (definitions: ChatToolDefinition[]) => Buffer.byteLength(JSON.stringify(definitions));

describe("lean tools", () => {
  it("lists every tool that fits", () => {
    expect(new LeanTools().shown(all.slice(0, 2), 100_000, [ask])).toEqual(all.slice(0, 2));
  });

  it("lists only the search and what a search found, under the budget", async () => {
    const lean = new LeanTools();
    expect(names(lean.shown(all, 3_000, [ask]))).toEqual(["ask_user", FIND_TOOLS]);
    expect(await lean.find("calendar event", all)).toContain("calendar_create_event");
    const shown = lean.shown(all, 3_000, [ask]);
    expect(names(shown)).toEqual(["ask_user", FIND_TOOLS, "calendar_create_event"]);
    expect(bytes(shown)).toBeLessThanOrEqual(3_000);
    expect(shown[2]!.function.parameters).toMatchObject({ required: ["text"] });
  });

  it("lets go of the oldest found tool when the newest no longer fits", async () => {
    const lean = new LeanTools();
    await lean.find("calendar", all);
    await lean.find("email", all);
    await lean.find("board", all);
    const shown = names(lean.shown(all, 1_700, [ask]));
    expect(shown.slice(0, 2)).toEqual(["ask_user", FIND_TOOLS]);
    expect(shown).toContain("task_board");
    expect(shown).not.toContain("calendar_create_event");
  });

  it("names the tools when nothing matches", async () => {
    expect(await new LeanTools().find("zzz", all)).toContain("send_email");
  });
});
