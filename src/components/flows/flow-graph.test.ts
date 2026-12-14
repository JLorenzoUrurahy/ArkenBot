import { describe, expect, it } from "vitest";

import { flowProblems } from "../../../shared/flows";
import { arrange, blankFlow, fromCanvas, joinSteps, newStep, toCanvas } from "./flow-graph";

describe("flow graph", () => {
  it("starts a new flow that can already run", () => {
    expect(flowProblems(blankFlow("Daily brief"))).toEqual([]);
  });

  it("keeps steps, branches and moved positions through the canvas and back", () => {
    const flow = {
      id: "f1",
      name: "Check",
      nodes: [
        { id: "start", kind: "start" as const },
        { id: "if", kind: "condition" as const, text: "{{input}}", contains: "ok" },
        { id: "a", kind: "end" as const },
        { id: "b", kind: "end" as const, output: "no" },
      ],
      edges: [{ from: "start", to: "if" }, { from: "if", to: "a", branch: "yes" as const }, { from: "if", to: "b", branch: "no" as const }],
    };
    const canvas = toCanvas(flow);
    expect(canvas.nodes.find((node) => node.id === "start")?.deletable).toBe(false);
    canvas.nodes[1] = { ...canvas.nodes[1], position: { x: 12.4, y: 99.6 } };
    const back = fromCanvas({ id: "f1", name: "Check" }, canvas.nodes, canvas.edges);
    expect(back.edges).toEqual(flow.edges);
    expect(back.nodes[1]).toEqual({ ...flow.nodes[1], at: { x: 12, y: 100 } });
    expect(flowProblems(back)).toEqual([]);
  });

  it("names a new step with an id no other step has", () => {
    expect(newStep("bot", ["bot-1", "bot-2"], { x: 0, y: 0 })).toMatchObject({ id: "bot-3", kind: "bot", botId: "", prompt: "{{input}}" });
  });

  it("lets an exit lead to one step and never to itself", () => {
    const { edges } = toCanvas(blankFlow("x"));
    const moved = joinSteps(edges, "start", null, "bot-1");
    expect(moved.map((edge) => [edge.source, edge.target])).toEqual([["start", "bot-1"]]);
    expect(joinSteps(moved, "bot-1", null, "bot-1")).toBe(moved);
    const branched = joinSteps(joinSteps([], "if", "yes", "a"), "if", "no", "b");
    expect(branched.map((edge) => edge.sourceHandle)).toEqual(["yes", "no"]);
  });
});

describe("arrange", () => {
  it("puts each step a row below the furthest step leading to it, yes before no", () => {
    const placed = arrange(
      [{ id: "start", kind: "start" }, { id: "if", kind: "condition", text: "", contains: "x" }, { id: "late", kind: "end" }, { id: "b", kind: "bot", botId: "p", prompt: "x" }, { id: "lost", kind: "end" }],
      [{ from: "start", to: "if" }, { from: "if", to: "late", branch: "yes" }, { from: "if", to: "b", branch: "no" }, { from: "b", to: "late" }],
    );
    expect(placed.get("start")).toEqual({ x: 0, y: 0 });
    expect(placed.get("if")).toEqual({ x: 0, y: 150 });
    expect(placed.get("b")).toEqual({ x: 0, y: 300 });
    expect(placed.get("late")).toEqual({ x: 0, y: 450 });
    expect(placed.get("lost")).toEqual({ x: 0, y: 600 });
  });

  it("spreads the two branches of a step side by side", () => {
    const placed = arrange(
      [{ id: "start", kind: "start" }, { id: "ok", kind: "approval", question: "?" }, { id: "y", kind: "end" }, { id: "n", kind: "end" }],
      [{ from: "start", to: "ok" }, { from: "ok", to: "n", branch: "rejected" }, { from: "ok", to: "y", branch: "approved" }],
    );
    expect(placed.get("y")).toEqual({ x: -140, y: 300 });
    expect(placed.get("n")).toEqual({ x: 140, y: 300 });
  });
});
