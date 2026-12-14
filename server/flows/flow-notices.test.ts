import { describe, expect, it } from "vitest";
import type { Flow, FlowRun } from "../../shared/flows.ts";
import type { Notification } from "../../shared/notification.ts";
import { flowApprovalNotices } from "./flow-notices.ts";

const flow: Flow = {
  id: "f1",
  name: "Reply",
  nodes: [
    { id: "start", kind: "start" },
    { id: "bot-1", kind: "bot", botId: "b1", prompt: "{{input}}" },
    { id: "ok", kind: "approval", question: "Send it?" },
  ],
  edges: [],
  createdAt: 0,
  updatedAt: 0,
} as Flow;

function waitingRun(steps: FlowRun["steps"]): FlowRun {
  return { id: "r1", flowId: "f1", flowName: "Reply", status: "waiting", input: "hi", startedAt: 0, steps, waiting: { nodeId: "ok", question: "Send it?" } };
}

describe("flowApprovalNotices", () => {
  it("asks once per stop, on the bot step's conversation", () => {
    const sent: Notification[] = [];
    const onRun = flowApprovalNotices((one) => sent.push(one), (id) => (id === "b1" ? "Pepper" : undefined));
    const run = waitingRun([{ nodeId: "start", kind: "start", startedAt: 0 }, { nodeId: "bot-1", kind: "bot", startedAt: 0, threadId: "t1", output: "draft" }, { nodeId: "ok", kind: "approval", startedAt: 0 }]);
    onRun(run, flow);
    onRun(run, flow);
    expect(sent).toEqual([{ kind: "approval", botId: "b1", botName: "Pepper", threadId: "t1", title: "Reply", body: "Send it?" }]);
  });

  it("stays quiet while running or when no bot step has a conversation", () => {
    const sent: Notification[] = [];
    const onRun = flowApprovalNotices((one) => sent.push(one), () => "Pepper");
    onRun({ ...waitingRun([]), status: "running", waiting: undefined }, flow);
    onRun(waitingRun([{ nodeId: "ok", kind: "approval", startedAt: 0 }]), flow);
    expect(sent).toEqual([]);
  });
});
