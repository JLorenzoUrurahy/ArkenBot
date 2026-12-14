import { describe, expect, it } from "vitest";

import type { FlowRun } from "../../../shared/flows";
import { agentState } from "./MissionAgents";
import { sortedRuns } from "./MissionControlPage";

const run = (id: string, status: FlowRun["status"], startedAt: number): FlowRun => ({ id, flowId: "f", flowName: "F", status, input: "", startedAt, steps: [] });

describe("mission control order", () => {
  it("puts runs waiting on you first, then running ones, then the newest", () => {
    const order = sortedRuns([run("a", "done", 5), run("b", "running", 1), run("c", "waiting", 0), run("d", "failed", 9), run("e", "done", 7)]);
    expect(order.map((one) => one.id)).toEqual(["c", "b", "d", "e", "a"]);
  });

  it("reads a bot waiting on you in any of its conversations before a busy one", () => {
    expect(agentState({ busy: true, tasks: [{ threadId: "t", title: "x", createdAt: 0, activity: "waiting-on-you" }] } as never)).toBe("needs-you");
    expect(agentState({ busy: true } as never)).toBe("working");
    expect(agentState({ activity: "dead" } as never)).toBe("offline");
    expect(agentState({} as never)).toBe("idle");
  });
});
