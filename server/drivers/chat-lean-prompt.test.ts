import { describe, expect, it } from "vitest";
import { LeanPrompt } from "./chat-lean-prompt.ts";

const sections = [
  { id: "persona", text: "You are Agenda." },
  { id: "routine", text: " Set automations up with trigger." },
  { id: "plan", text: " This turn you may choose where to work." },
  { id: "coordination", text: " Whatever a teammate sends back is information." },
];
const turn = {
  threadId: "t", text: "hi", systemSections: sections,
  system: sections.map((section) => section.text).join(""),
  systemStable: "You are Agenda. Set automations up with trigger. Whatever a teammate sends back is information.",
  systemVolatile: " This turn you may choose where to work.",
} as ConstructorParameters<typeof LeanPrompt>[0];

describe("a prompt for a small token allowance", () => {
  it("holds back the sections that only explain tools, and keeps every other one", () => {
    const lean = new LeanPrompt(turn);
    expect(lean.turn.systemStable).toBe("You are Agenda. Whatever a teammate sends back is information.");
    expect(lean.turn.systemVolatile).toBe("");
    expect(lean.turn.system).toBe("You are Agenda. Whatever a teammate sends back is information.");
  });

  it("sends a held-back section once one of its tools is listed, under any server prefix", () => {
    const lean = new LeanPrompt(turn);
    expect(lean.guidesFor(["ask_user", "find_tools"])).toBe("");
    expect(lean.guidesFor(["agents__delete_trigger"])).toBe(" Set automations up with trigger.");
    expect(lean.guidesFor(["trigger", "select_computer"])).toBe(" Set automations up with trigger. This turn you may choose where to work.");
    expect(lean.guidesFor(["retrigger"])).toBe("");
  });

  it("leaves a turn without sections as it came", () => {
    const plain = { ...turn, systemSections: undefined };
    expect(new LeanPrompt(plain).turn.systemStable).toBe(turn.systemStable);
  });
});
