import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { OwnedFile } from "../atomic.ts";
import { FLOW_LIMITS, fillFlowText, flowProblems, type Flow, type FlowBranch, type FlowNode, type FlowRun, type FlowStep } from "../../shared/flows.ts";

export interface BotStepResult {
  ok: boolean;
  text: string;
  error?: string;
}

export interface FlowManagerOptions {
  file: string;
  /** Runs one bot turn on a conversation of its own and settles with its reply. */
  runBot(botId: string, prompt: string, title: string, onThread: (threadId: string) => void): Promise<BotStepResult>;
  botExists(botId: string): boolean;
  /** Called with a copy of the run and the flow it runs, on every change to the run. */
  onRun?(run: FlowRun, flow: Flow): void;
  now?: () => number;
}

export type FlowDraft = Pick<Flow, "name" | "nodes" | "edges"> & { id?: string };

interface StoredRun {
  run: FlowRun;
  /** The flow as it was when the run began: editing a flow never changes a run already under way. */
  flow: Flow;
}

const KEPT_RUNS = 100;

export class FlowManager {
  private flows: Flow[] = [];
  private runs: StoredRun[] = [];
  private readonly disk: OwnedFile;
  private readonly now: () => number;
  private unreadable = false;

  private readonly options: FlowManagerOptions;

  constructor(options: FlowManagerOptions) {
    this.options = options;
    this.disk = new OwnedFile(options.file, { mode: 0o600 });
    this.now = options.now ?? Date.now;
    this.load();
  }

  listFlows(): Flow[] {
    return structuredClone(this.flows);
  }

  flow(id: string): Flow | undefined {
    const found = this.flows.find((flow) => flow.id === id);
    return found && structuredClone(found);
  }

  listRuns(flowId?: string): FlowRun[] {
    return this.runs.filter((stored) => !flowId || stored.run.flowId === flowId).map((stored) => structuredClone(stored.run)).reverse();
  }

  run(id: string): FlowRun | undefined {
    const found = this.runs.find((stored) => stored.run.id === id);
    return found && structuredClone(found.run);
  }

  /** One bot turn outside any run, on a conversation of its own titled `title`. */
  ask(botId: string, prompt: string, title: string): Promise<BotStepResult> {
    if (!this.options.botExists(botId)) return Promise.resolve({ ok: false, text: "", error: "that bot is not here" });
    return this.options.runBot(botId, prompt, title, () => {});
  }

  /** Saves a new flow, or replaces the one with `draft.id`; the problems that stop it otherwise. */
  saveFlow(draft: FlowDraft): { flow: Flow } | { problems: string[] } {
    if (this.unreadable) return { problems: ["flows.json cannot be read, so nothing can be saved"] };
    const problems = flowProblems(draft);
    for (const node of draft.nodes) if (node.kind === "bot" && node.botId && !this.options.botExists(node.botId)) problems.push(`step "${node.id}" names a bot that is not here`);
    if (problems.length) return { problems };
    const at = this.now();
    const existing = draft.id ? this.flows.find((flow) => flow.id === draft.id) : undefined;
    if (draft.id && !existing) return { problems: ["that flow is not here"] };
    const flow: Flow = { id: existing?.id ?? randomUUID(), name: draft.name.trim(), nodes: structuredClone(draft.nodes), edges: structuredClone(draft.edges), createdAt: existing?.createdAt ?? at, updatedAt: at };
    this.flows = existing ? this.flows.map((one) => (one.id === flow.id ? flow : one)) : [...this.flows, flow];
    this.save();
    return { flow: structuredClone(flow) };
  }

  deleteFlow(id: string): boolean {
    const before = this.flows.length;
    this.flows = this.flows.filter((flow) => flow.id !== id);
    if (this.flows.length === before) return false;
    this.save();
    return true;
  }

  /** Begins a run and returns it as it stands once it starts working; the rest happens in the background. */
  start(flowId: string, input: string): FlowRun | { problems: string[] } {
    const flow = this.flows.find((one) => one.id === flowId);
    if (!flow) return { problems: ["that flow is not here"] };
    const problems = flowProblems(flow);
    if (problems.length) return { problems };
    if (input.length > FLOW_LIMITS.text) return { problems: [`the input is over ${FLOW_LIMITS.text} characters`] };
    const stored: StoredRun = {
      flow: structuredClone(flow),
      run: { id: randomUUID(), flowId, flowName: flow.name, status: "running", input, startedAt: this.now(), steps: [] },
    };
    this.runs.push(stored);
    this.evict();
    const start = flow.nodes.find((node) => node.kind === "start")!;
    void this.walk(stored, start.id);
    return structuredClone(stored.run);
  }

  /** Answers the approval a run waits on. */
  answer(runId: string, approved: boolean): FlowRun | { problem: string } {
    const stored = this.runs.find((one) => one.run.id === runId);
    if (!stored) return { problem: "that run is not here" };
    const { run } = stored;
    if (run.status !== "waiting" || !run.waiting) return { problem: "that run is not waiting for an answer" };
    const step = run.steps.at(-1)!;
    const branch: FlowBranch = approved ? "approved" : "rejected";
    Object.assign(step, { endedAt: this.now(), branch, output: branch });
    const next = this.nextNode(stored.flow, run.waiting.nodeId, branch);
    run.waiting = undefined;
    run.status = "running";
    this.changed(stored);
    void this.walk(stored, next);
    return structuredClone(run);
  }

  cancel(runId: string): FlowRun | { problem: string } {
    const stored = this.runs.find((one) => one.run.id === runId);
    if (!stored) return { problem: "that run is not here" };
    if (stored.run.status !== "running" && stored.run.status !== "waiting") return { problem: "that run has already ended" };
    stored.run.waiting = undefined;
    this.finish(stored, "cancelled");
    return structuredClone(stored.run);
  }

  private async walk(stored: StoredRun, from: string | undefined): Promise<void> {
    const { run, flow } = stored;
    let nodeId = from;
    try {
      while (nodeId && run.status === "running") {
        if (run.steps.length >= FLOW_LIMITS.runSteps) throw new Error(`the run passed ${FLOW_LIMITS.runSteps} steps`);
        const node = flow.nodes.find((one) => one.id === nodeId);
        if (!node) throw new Error(`step "${nodeId}" is not in the flow`);
        const step: FlowStep = { nodeId: node.id, kind: node.kind, startedAt: this.now() };
        run.steps.push(step);
        this.changed(stored);
        const branch = await this.perform(stored, node, step);
        if (run.status !== "running") return;
        if (node.kind === "approval") return;
        step.endedAt = this.now();
        step.branch = branch;
        if (node.kind === "end") {
          run.output = step.output;
          this.finish(stored, "done");
          return;
        }
        nodeId = this.nextNode(flow, node.id, branch);
      }
      if (run.status === "running") throw new Error("the run reached a step with no way on");
    } catch (error) {
      if (run.status !== "running") return;
      const step = run.steps.at(-1);
      const message = error instanceof Error ? error.message : String(error);
      if (step && step.endedAt === undefined) Object.assign(step, { endedAt: this.now(), error: message });
      run.error = message;
      this.finish(stored, "failed");
    }
  }

  private async perform(stored: StoredRun, node: FlowNode, step: FlowStep): Promise<FlowBranch | undefined> {
    const values = this.values(stored.run);
    switch (node.kind) {
      case "start":
        step.output = stored.run.input;
        return undefined;
      case "bot": {
        if (!this.options.botExists(node.botId)) throw new Error(`step "${node.id}" names a bot that is not here`);
        const result = await this.options.runBot(node.botId, fillFlowText(node.prompt, values), `${stored.run.flowName} · ${node.id}`, (threadId) => {
          step.threadId = threadId;
          this.changed(stored);
        });
        if (!result.ok) throw new Error(result.error || `the bot in step "${node.id}" did not finish`);
        step.output = result.text;
        return undefined;
      }
      case "condition": {
        const met = fillFlowText(node.text, values).toLocaleLowerCase().includes(fillFlowText(node.contains, values).toLocaleLowerCase());
        step.output = met ? "yes" : "no";
        return met ? "yes" : "no";
      }
      case "approval":
        stored.run.status = "waiting";
        stored.run.waiting = { nodeId: node.id, question: fillFlowText(node.question, values) };
        this.changed(stored);
        return undefined;
      case "end":
        step.output = node.output ? fillFlowText(node.output, values) : this.lastOutput(stored.run);
        return undefined;
    }
  }

  private values(run: FlowRun): Record<string, string> {
    const values: Record<string, string> = { input: run.input };
    for (const step of run.steps) if (step.output !== undefined) values[step.nodeId] = step.output;
    return values;
  }

  private lastOutput(run: FlowRun): string {
    return [...run.steps].reverse().find((step) => step.kind === "bot" && step.output !== undefined)?.output ?? run.input;
  }

  private nextNode(flow: Flow, from: string, branch: FlowBranch | undefined): string | undefined {
    return flow.edges.find((edge) => edge.from === from && edge.branch === branch)?.to;
  }

  private finish(stored: StoredRun, status: "done" | "failed" | "cancelled"): void {
    stored.run.status = status;
    stored.run.endedAt = this.now();
    this.changed(stored);
  }

  private changed(stored: StoredRun): void {
    this.save();
    this.options.onRun?.(structuredClone(stored.run), stored.flow);
  }

  private evict(): void {
    while (this.runs.length > KEPT_RUNS) {
      const index = this.runs.findIndex((stored) => stored.run.status !== "running" && stored.run.status !== "waiting");
      if (index < 0) return;
      this.runs.splice(index, 1);
    }
  }

  private load(): void {
    if (!existsSync(this.options.file)) return;
    const text = readFileSync(this.options.file, "utf8");
    let parsed: { flows?: Flow[]; runs?: StoredRun[] };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      this.unreadable = true;
      console.error(`flows: ${this.options.file} cannot be read, so it is left as it is and nothing is saved over it`);
      return;
    }
    this.flows = Array.isArray(parsed.flows) ? parsed.flows : [];
    this.runs = Array.isArray(parsed.runs) ? parsed.runs : [];
    this.disk.loaded(text);
    for (const stored of this.runs) {
      if (stored.run.status !== "running") continue;
      const step = stored.run.steps.at(-1);
      if (step && step.endedAt === undefined) Object.assign(step, { endedAt: this.now(), error: "the server stopped during this step" });
      stored.run.error = "the server stopped during this run";
      stored.run.status = "failed";
      stored.run.endedAt = this.now();
    }
    this.save();
  }

  private save(): void {
    if (this.unreadable) return;
    this.disk.write(`${JSON.stringify({ flows: this.flows, runs: this.runs }, null, 2)}\n`);
  }
}
