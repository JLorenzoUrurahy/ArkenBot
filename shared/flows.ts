/** A flow: a path of steps from one start to an end, kept in DATA_DIR/flows.json. */
export interface Flow {
  id: string;
  name: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  createdAt: number;
  updatedAt: number;
}

/** Where the Flow Studio draws a step; a run ignores it. */
export interface FlowPoint {
  x: number;
  y: number;
}

/** `{{input}}` is the run's input and `{{<node id>}}` a finished step's output, in every text a step takes. */
export type FlowNode = (
  | { id: string; kind: "start" }
  | { id: string; kind: "bot"; botId: string; prompt: string }
  | { id: string; kind: "condition"; text: string; contains: string }
  | { id: string; kind: "approval"; question: string }
  | { id: string; kind: "end"; output?: string }
) & { at?: FlowPoint };

export type FlowNodeKind = FlowNode["kind"];

/** A condition leaves by "yes" or "no", an approval by "approved" or "rejected"; every other step by one unlabelled edge. */
export interface FlowEdge {
  from: string;
  to: string;
  branch?: FlowBranch;
}

export type FlowBranch = "yes" | "no" | "approved" | "rejected";

export type FlowRunStatus = "running" | "waiting" | "done" | "failed" | "cancelled";

export interface FlowStep {
  nodeId: string;
  kind: FlowNodeKind;
  startedAt: number;
  endedAt?: number;
  output?: string;
  branch?: FlowBranch;
  error?: string;
  threadId?: string;
}

export interface FlowRun {
  id: string;
  flowId: string;
  flowName: string;
  status: FlowRunStatus;
  input: string;
  startedAt: number;
  endedAt?: number;
  steps: FlowStep[];
  /** The approval the run is parked on while `waiting`. */
  waiting?: { nodeId: string; question: string };
  output?: string;
  error?: string;
}

export const FLOW_LIMITS = { nodes: 50, text: 20_000, name: 120, runSteps: 100 } as const;

const BRANCHES: Record<FlowNodeKind, readonly (FlowBranch | undefined)[]> = {
  start: [undefined],
  bot: [undefined],
  condition: ["yes", "no"],
  approval: ["approved", "rejected"],
  end: [],
};

const ID = /^[\w-]{1,64}$/;

/** The reasons a flow cannot run, empty when it can. Cycles are refused: a run walks forward only. */
export function flowProblems(flow: Pick<Flow, "name" | "nodes" | "edges">): string[] {
  const problems: string[] = [];
  if (!flow.name.trim() || flow.name.length > FLOW_LIMITS.name) problems.push(`the name must be 1 to ${FLOW_LIMITS.name} characters`);
  if (flow.nodes.length === 0 || flow.nodes.length > FLOW_LIMITS.nodes) problems.push(`a flow has 1 to ${FLOW_LIMITS.nodes} steps`);
  const byId = new Map<string, FlowNode>();
  for (const node of flow.nodes) {
    if (!ID.test(node.id)) problems.push(`step id "${node.id}" must be letters, digits, - or _`);
    else if (byId.has(node.id) || node.id === "input") problems.push(`step id "${node.id}" is used twice or reserved`);
    byId.set(node.id, node);
    for (const text of nodeTexts(node)) if (text.length > FLOW_LIMITS.text) problems.push(`step "${node.id}" has a text over ${FLOW_LIMITS.text} characters`);
    if (node.kind === "bot" && (!node.botId || !node.prompt.trim())) problems.push(`step "${node.id}" needs a bot and a prompt`);
    if (node.kind === "condition" && !node.contains) problems.push(`step "${node.id}" needs the words to look for`);
    if (node.kind === "approval" && !node.question.trim()) problems.push(`step "${node.id}" needs a question`);
  }
  if (flow.nodes.filter((node) => node.kind === "start").length !== 1) problems.push("a flow has exactly one start");
  for (const edge of flow.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) problems.push(`an edge joins a step that is not there (${edge.from} → ${edge.to})`);
  }
  for (const node of byId.values()) {
    const out = flow.edges.filter((edge) => edge.from === node.id).map((edge) => edge.branch);
    const want = BRANCHES[node.kind];
    if (out.length !== want.length || !want.every((branch) => out.includes(branch))) {
      problems.push(node.kind === "end" ? `the end "${node.id}" leads nowhere` : `step "${node.id}" leaves by ${want.map((branch) => branch ?? "one edge").join(" and ")}`);
    }
  }
  if (problems.length === 0 && hasCycle(flow.nodes, flow.edges)) problems.push("a flow cannot loop back to an earlier step");
  return problems;
}

function nodeTexts(node: FlowNode): string[] {
  if (node.kind === "bot") return [node.prompt];
  if (node.kind === "condition") return [node.text, node.contains];
  if (node.kind === "approval") return [node.question];
  if (node.kind === "end") return node.output ? [node.output] : [];
  return [];
}

function hasCycle(nodes: FlowNode[], edges: FlowEdge[]): boolean {
  const state = new Map<string, "open" | "closed">();
  const visit = (id: string): boolean => {
    if (state.get(id) === "open") return true;
    if (state.get(id) === "closed") return false;
    state.set(id, "open");
    const looped = edges.filter((edge) => edge.from === id).some((edge) => visit(edge.to));
    state.set(id, "closed");
    return looped;
  };
  return nodes.some((node) => visit(node.id));
}

/** Fills `{{input}}` and `{{<step id>}}`; a name with no value yet stays as written. */
export function fillFlowText(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? values[name] : whole));
}
