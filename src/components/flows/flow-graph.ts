import type { Edge, Node } from "@xyflow/react";

import type { Flow, FlowBranch, FlowEdge, FlowNode, FlowNodeKind } from "../../../shared/flows";

export type StepNode = Node<{ step: FlowNode }, "step">;
export type FlowDraft = { id?: string; name: string; nodes: FlowNode[]; edges: FlowEdge[] };

const ROW = 150;

export const STEP_EXITS: Record<FlowNodeKind, readonly (FlowBranch | undefined)[]> = {
  start: [undefined],
  bot: [undefined],
  condition: ["yes", "no"],
  approval: ["approved", "rejected"],
  end: [],
};

export function blankFlow(name: string): FlowDraft {
  return {
    name,
    nodes: [{ id: "start", kind: "start", at: { x: 0, y: 0 } }, { id: "end", kind: "end", at: { x: 0, y: ROW } }],
    edges: [{ from: "start", to: "end" }],
  };
}

export function toCanvas(flow: Pick<Flow, "nodes" | "edges">): { nodes: StepNode[]; edges: Edge[] } {
  return {
    nodes: flow.nodes.map((step, index) => ({ id: step.id, type: "step", position: step.at ?? { x: 0, y: index * ROW }, data: { step }, deletable: step.kind !== "start" })),
    edges: flow.edges.map(toCanvasEdge),
  };
}

export function toCanvasEdge(edge: FlowEdge): Edge {
  return { id: `${edge.from}:${edge.branch ?? ""}`, source: edge.from, target: edge.to, sourceHandle: edge.branch ?? null };
}

export function fromCanvas(draft: Pick<FlowDraft, "id" | "name">, nodes: StepNode[], edges: Edge[]): FlowDraft {
  return {
    ...(draft.id ? { id: draft.id } : {}),
    name: draft.name,
    nodes: nodes.map((node) => ({ ...node.data.step, at: { x: Math.round(node.position.x), y: Math.round(node.position.y) } })),
    edges: edges.map((edge) => ({ from: edge.source, to: edge.target, ...(edge.sourceHandle ? { branch: edge.sourceHandle as FlowBranch } : {}) })),
  };
}

/** A new step of `kind` with an id no other step has. */
export function newStep(kind: Exclude<FlowNodeKind, "start">, taken: readonly string[], at: { x: number; y: number }): FlowNode {
  let n = 1;
  while (taken.includes(`${kind}-${n}`)) n++;
  const id = `${kind}-${n}`;
  if (kind === "bot") return { id, kind, botId: "", prompt: "{{input}}", at };
  if (kind === "condition") return { id, kind, text: "", contains: "", at };
  if (kind === "approval") return { id, kind, question: "", at };
  return { id, kind, at };
}

/** The edges after joining `source` (by `branch`) to `target`: an exit leads to one step, so a new edge replaces the old one. */
export function joinSteps(edges: Edge[], source: string, branch: string | null, target: string): Edge[] {
  if (source === target) return edges;
  const kept = edges.filter((edge) => !(edge.source === source && (edge.sourceHandle ?? null) === branch));
  return [...kept, toCanvasEdge({ from: source, to: target, ...(branch ? { branch: branch as FlowBranch } : {}) })];
}

const COLUMN = 280;

/** A top-down layout: a step sits one row below the furthest step that leads to it, its row's steps side by side in
 * the order their parents and branches reach them. Steps nothing reaches go on rows after the rest. */
export function arrange(steps: readonly FlowNode[], edges: readonly FlowEdge[]): Map<string, { x: number; y: number }> {
  const exitOrder = (edge: FlowEdge) => (edge.branch === "no" || edge.branch === "rejected" ? 1 : 0);
  const outgoing = new Map<string, FlowEdge[]>();
  for (const edge of edges) outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge].sort((a, b) => exitOrder(a) - exitOrder(b)));
  const row = new Map<string, number>();
  const order: string[] = [];
  const start = steps.find((step) => step.kind === "start");
  const visit = (id: string, depth: number, trail: Set<string>) => {
    if (trail.has(id)) return;
    if (!row.has(id)) order.push(id);
    if ((row.get(id) ?? -1) >= depth) return;
    row.set(id, depth);
    const next = new Set(trail).add(id);
    for (const edge of outgoing.get(id) ?? []) visit(edge.to, depth + 1, next);
  };
  if (start) visit(start.id, 0, new Set());
  let spare = Math.max(-1, ...row.values()) + 1;
  for (const step of steps) if (!row.has(step.id)) { row.set(step.id, spare++); order.push(step.id); }
  const rows = new Map<number, string[]>();
  for (const id of order) rows.set(row.get(id)!, [...(rows.get(row.get(id)!) ?? []), id]);
  const placed = new Map<string, { x: number; y: number }>();
  for (const [depth, ids] of rows) ids.forEach((id, index) => placed.set(id, { x: Math.round((index - (ids.length - 1) / 2) * COLUMN), y: depth * ROW }));
  return placed;
}
