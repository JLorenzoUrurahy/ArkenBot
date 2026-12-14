import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { flowProblems, type FlowRun } from "../../shared/flows.ts";
import { FlowManager, type BotStepResult, type FlowDraft } from "./flow-manager.ts";

function setup(reply: (botId: string, prompt: string) => BotStepResult | Promise<BotStepResult> = (_bot, prompt) => ({ ok: true, text: `done: ${prompt}` })) {
  const file = join(mkdtempSync(join(tmpdir(), "flows-")), "flows.json");
  const prompts: string[] = [];
  const manager = new FlowManager({
    file,
    botExists: (id) => id === "pepper",
    runBot: async (botId, prompt, _title, onThread) => {
      prompts.push(prompt);
      onThread(`thread-${prompts.length}`);
      return reply(botId, prompt);
    },
  });
  return { file, manager, prompts };
}

const review: FlowDraft = {
  name: "Review a draft",
  nodes: [
    { id: "start", kind: "start" },
    { id: "write", kind: "bot", botId: "pepper", prompt: "Write about {{input}}" },
    { id: "check", kind: "condition", text: "{{write}}", contains: "URGENT" },
    { id: "ok", kind: "approval", question: "Send this? {{write}}" },
    { id: "sent", kind: "end", output: "Sent: {{write}}" },
    { id: "held", kind: "end", output: "Held" },
  ],
  edges: [
    { from: "start", to: "write" },
    { from: "write", to: "check" },
    { from: "check", to: "ok", branch: "yes" },
    { from: "check", to: "sent", branch: "no" },
    { from: "ok", to: "sent", branch: "approved" },
    { from: "ok", to: "held", branch: "rejected" },
  ],
};

async function settled(manager: FlowManager, id: string, status: FlowRun["status"]) {
  await vi.waitFor(() => expect(manager.run(id)?.status).toBe(status));
  return manager.run(id)!;
}

describe("flow problems", () => {
  it("accepts a well-formed flow", () => {
    expect(flowProblems(review)).toEqual([]);
  });

  it("refuses a loop, a missing branch and a second start", () => {
    expect(flowProblems({ ...review, edges: [...review.edges.filter((edge) => edge.from !== "write"), { from: "write", to: "start" }] })).toContain("a flow cannot loop back to an earlier step");
    expect(flowProblems({ ...review, edges: review.edges.filter((edge) => edge.branch !== "no") }).join()).toContain('step "check" leaves by yes and no');
    expect(flowProblems({ ...review, nodes: [...review.nodes, { id: "again", kind: "start" }] })).toContain("a flow has exactly one start");
  });
});

describe("FlowManager", () => {
  it("runs a path, filling each step's text from the input and earlier outputs", async () => {
    const { manager, prompts } = setup();
    const saved = manager.saveFlow(review);
    if (!("flow" in saved)) throw new Error(saved.problems.join());
    const started = manager.start(saved.flow.id, "the launch");
    if (!("id" in started)) throw new Error(started.problems.join());
    const run = await settled(manager, started.id, "done");
    expect(prompts).toEqual(["Write about the launch"]);
    expect(run.output).toBe("Sent: done: Write about the launch");
    expect(run.steps.map((step) => [step.nodeId, step.branch])).toEqual([["start", undefined], ["write", undefined], ["check", "no"], ["sent", undefined]]);
    expect(run.steps[1].threadId).toBe("thread-1");
  });

  it("waits on an approval and goes the way it is answered", async () => {
    const { manager } = setup(() => ({ ok: true, text: "URGENT news" }));
    const { flow } = manager.saveFlow(review) as { flow: { id: string } };
    const yes = manager.start(flow.id, "a") as FlowRun;
    const waiting = await settled(manager, yes.id, "waiting");
    expect(waiting.waiting).toEqual({ nodeId: "ok", question: "Send this? URGENT news" });
    manager.answer(yes.id, true);
    expect((await settled(manager, yes.id, "done")).output).toBe("Sent: URGENT news");

    const no = manager.start(flow.id, "b") as FlowRun;
    await settled(manager, no.id, "waiting");
    manager.answer(no.id, false);
    expect((await settled(manager, no.id, "done")).output).toBe("Held");
    expect(manager.answer(no.id, true)).toEqual({ problem: "that run is not waiting for an answer" });
  });

  it("fails the run when a bot step fails, naming why", async () => {
    const { manager } = setup(() => ({ ok: false, text: "", error: "the engine is signed out" }));
    const { flow } = manager.saveFlow(review) as { flow: { id: string } };
    const run = await settled(manager, (manager.start(flow.id, "x") as FlowRun).id, "failed");
    expect(run.error).toBe("the engine is signed out");
    expect(run.steps.at(-1)).toMatchObject({ nodeId: "write", error: "the engine is signed out" });
  });

  it("refuses a flow that names a bot that is not here", () => {
    const { manager } = setup();
    const draft = { ...review, nodes: review.nodes.map((node) => (node.kind === "bot" ? { ...node, botId: "ghost" } : node)) };
    expect(manager.saveFlow(draft)).toEqual({ problems: ['step "write" names a bot that is not here'] });
  });

  it("keeps a cancelled run cancelled when its bot step settles later", async () => {
    let release: (result: BotStepResult) => void = () => {};
    const { manager } = setup(() => new Promise((resolve) => { release = resolve; }));
    const { flow } = manager.saveFlow(review) as { flow: { id: string } };
    const run = manager.start(flow.id, "x") as FlowRun;
    await vi.waitFor(() => expect(manager.run(run.id)?.steps.length).toBe(2));
    manager.cancel(run.id);
    release({ ok: true, text: "late" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(manager.run(run.id)?.status).toBe("cancelled");
  });

  it("reloads flows and a waiting run, and fails a run the server stopped in the middle of", async () => {
    let release: (result: BotStepResult) => void = () => {};
    const { file, manager } = setup(() => new Promise((resolve) => { release = resolve; }));
    const { flow } = manager.saveFlow(review) as { flow: { id: string } };
    const run = manager.start(flow.id, "x") as FlowRun;
    await vi.waitFor(() => expect(manager.run(run.id)?.steps.length).toBe(2));
    const again = new FlowManager({ file, botExists: () => true, runBot: async () => ({ ok: true, text: "" }) });
    expect(again.listFlows().map((one) => one.name)).toEqual(["Review a draft"]);
    expect(again.run(run.id)).toMatchObject({ status: "failed", error: "the server stopped during this run" });
    release({ ok: true, text: "late" });
  });

  it("leaves an unreadable file alone and saves nothing over it", () => {
    const file = join(mkdtempSync(join(tmpdir(), "flows-")), "flows.json");
    writeFileSync(file, "{ not json");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const manager = new FlowManager({ file, botExists: () => true, runBot: async () => ({ ok: true, text: "" }) });
    expect(manager.saveFlow(review)).toEqual({ problems: ["flows.json cannot be read, so nothing can be saved"] });
    expect(readFileSync(file, "utf8")).toBe("{ not json");
    error.mockRestore();
  });
});
