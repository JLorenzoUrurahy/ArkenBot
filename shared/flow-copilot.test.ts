import { describe, expect, it } from "vitest";

import { copilotPrompt, copilotReply } from "./flow-copilot.ts";

describe("flow copilot", () => {
  it("names only the bots it may use and ends with the request", () => {
    const prompt = copilotPrompt("Resuma e peça aprovação", [{ id: "pepper", name: "Pepper" }]);
    expect(prompt).toContain("- pepper: Pepper");
    expect(prompt.endsWith("Request:\nResuma e peça aprovação")).toBe(true);
  });

  it("reads the flow from a fenced or bare reply and nothing from prose", () => {
    expect(copilotReply('Here it is:\n```json\n{"name": "A", "nodes": [], "edges": []}\n```')).toEqual({ name: "A", nodes: [], edges: [] });
    expect(copilotReply('Sure. {"name": "B", "nodes": [], "edges": []} Done.')).toEqual({ name: "B", nodes: [], edges: [] });
    expect(copilotReply("I can't do that.")).toBeNull();
    expect(copilotReply("{not json}")).toBeNull();
  });
});
