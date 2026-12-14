import type { Flow, FlowRun } from "../../shared/flows.ts";
import type { Notification } from "../../shared/notification.ts";

const REMEMBERED = 500;

/** Builds the `onRun` that asks the person once each time a run stops at an approval, on the conversation of the bot step before it. */
export function flowApprovalNotices(notify: (notification: Notification) => void, botName: (botId: string) => string | undefined): (run: FlowRun, flow: Flow) => void {
  const told = new Set<string>();
  return (run, flow) => {
    if (run.status !== "waiting" || !run.waiting) return;
    const key = `${run.id}:${run.steps.length}`;
    if (told.has(key)) return;
    const step = run.steps.findLast((one) => one.kind === "bot" && one.threadId);
    const node = step && flow.nodes.find((one) => one.id === step.nodeId);
    if (!step?.threadId || node?.kind !== "bot") return;
    told.add(key);
    if (told.size > REMEMBERED) told.delete(told.values().next().value as string);
    notify({ kind: "approval", botId: node.botId, botName: botName(node.botId) ?? run.flowName, threadId: step.threadId, title: run.flowName, body: run.waiting.question });
  };
}
