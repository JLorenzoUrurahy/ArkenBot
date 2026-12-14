//   GET    /api/flows                       →  {flows}
//   POST   /api/flows        {id?, name, nodes, edges}  →  {flow} | 400 {problems}
//   DELETE /api/flows/:id                   →  {deleted}
//   POST   /api/flows/draft  {botId, description}  →  {draft, problems} | 422 {problems}
//   POST   /api/flows/:id/run   {input}     →  {run} | 400 {problems}
//   GET    /api/flow-runs?flowId=           →  {runs}
//   GET    /api/flow-runs/:id               →  {run}
//   POST   /api/flow-runs/:id/answer  {approved}  →  {run}
//   POST   /api/flow-runs/:id/cancel        →  {run}
import { COPILOT_DESCRIPTION_MAX, copilotPrompt, copilotReply } from "../../shared/flow-copilot.ts";
import { FLOW_LIMITS, flowProblems, type FlowEdge, type FlowNode } from "../../shared/flows.ts";
import type { FlowManager } from "../flows/flow-manager.ts";
import { PASS, type RouteHandler } from "./table.ts";

const BODY_MAX = 512_000;

/** Not in CLIENT_ALLOW (server/request-auth.ts): only the owner and admins build or run flows. */
export function createFlowRoutes(flows: () => FlowManager | null, bots: () => { id: string; name: string }[] = () => []): RouteHandler {
  return async ({ req, res, path, method, url, json, readBody }) => {
    if (!path.startsWith("/api/flow")) return PASS;
    const manager = flows();
    if (!manager) return json(res, 503, { error: "flows are not ready yet" });
    const body = async (): Promise<Record<string, unknown> | null> => {
      try {
        const value = await readBody(req, BODY_MAX);
        return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    };

    if (path === "/api/flows" && method === "GET") return json(res, 200, { flows: manager.listFlows() });
    if (path === "/api/flows" && method === "POST") {
      const draft = await body();
      if (!draft || typeof draft.name !== "string" || !Array.isArray(draft.nodes) || !Array.isArray(draft.edges) || (draft.id !== undefined && typeof draft.id !== "string")) {
        return json(res, 400, { problems: ["expected {name, nodes, edges}"] });
      }
      const nodes = draft.nodes.map(toNode).filter((node) => node !== null);
      const edges = draft.edges.map(toEdge).filter((edge) => edge !== null);
      if (nodes.length !== draft.nodes.length || edges.length !== draft.edges.length) return json(res, 400, { problems: ["a step or an edge is not in a known shape"] });
      const saved = manager.saveFlow({ id: draft.id as string | undefined, name: draft.name, nodes, edges });
      return "flow" in saved ? json(res, 200, saved) : json(res, 400, saved);
    }
    if (path === "/api/flows/draft" && method === "POST") {
      const ask = await body();
      const botId = ask?.botId, description = ask?.description;
      if (typeof botId !== "string" || typeof description !== "string" || !description.trim() || description.length > COPILOT_DESCRIPTION_MAX) {
        return json(res, 400, { problems: [`expected {botId, description} with a description of 1 to ${COPILOT_DESCRIPTION_MAX} characters`] });
      }
      const answer = await manager.ask(botId, copilotPrompt(description.trim(), bots()), "Flow draft");
      if (!answer.ok) return json(res, 422, { problems: [answer.error ?? "the bot did not answer"] });
      const [status, reply] = readDraft(copilotReply(answer.text));
      return json(res, status, reply);
    }
    const flowMatch = path.match(/^\/api\/flows\/([\w-]+)(\/run)?$/);
    if (flowMatch && !flowMatch[2] && method === "DELETE") return json(res, 200, { deleted: manager.deleteFlow(flowMatch[1]) });
    if (flowMatch && flowMatch[2] && method === "POST") {
      const input = (await body())?.input ?? "";
      if (typeof input !== "string") return json(res, 400, { problems: ["input must be text"] });
      const run = manager.start(flowMatch[1], input);
      return "problems" in run ? json(res, 400, run) : json(res, 200, { run });
    }
    if (path === "/api/flow-runs" && method === "GET") return json(res, 200, { runs: manager.listRuns(url.searchParams.get("flowId") ?? undefined) });
    const runMatch = path.match(/^\/api\/flow-runs\/([\w-]+)(?:\/(answer|cancel))?$/);
    if (runMatch && !runMatch[2] && method === "GET") {
      const run = manager.run(runMatch[1]);
      return run ? json(res, 200, { run }) : json(res, 404, { error: "that run is not here" });
    }
    if (runMatch && runMatch[2] === "answer" && method === "POST") {
      const approved = (await body())?.approved;
      if (typeof approved !== "boolean") return json(res, 400, { error: "approved must be true or false" });
      const run = manager.answer(runMatch[1], approved);
      return "problem" in run ? json(res, 409, { error: run.problem }) : json(res, 200, { run });
    }
    if (runMatch && runMatch[2] === "cancel" && method === "POST") {
      const run = manager.cancel(runMatch[1]);
      return "problem" in run ? json(res, 409, { error: run.problem }) : json(res, 200, { run });
    }
    return PASS;
  };
}

function readDraft(value: unknown): [200, { draft: { name: string; nodes: FlowNode[]; edges: FlowEdge[] }; problems: string[] }] | [422, { problems: string[] }] {
  const shape = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!shape || !Array.isArray(shape.nodes) || !Array.isArray(shape.edges)) return [422, { problems: ["the bot's reply had no flow in it"] }];
  const nodes = shape.nodes.slice(0, FLOW_LIMITS.nodes).map(toNode).filter((node) => node !== null);
  const edges = shape.edges.map(toEdge).filter((edge) => edge !== null);
  const name = typeof shape.name === "string" && shape.name.trim() ? shape.name.trim().slice(0, FLOW_LIMITS.name) : "Flow draft";
  const draft = { name, nodes, edges };
  const dropped = nodes.length !== shape.nodes.length || edges.length !== shape.edges.length ? ["some steps or edges were not in a known shape and were left out"] : [];
  return [200, { draft, problems: [...dropped, ...flowProblems(draft)] }];
}

function toNode(value: unknown): FlowNode | null {
  const node = toStep(value);
  if (!node) return null;
  const at = (value as { at?: unknown }).at;
  if (at && typeof at === "object") {
    const { x, y } = at as Record<string, unknown>;
    if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)) return { ...node, at: { x, y } };
  }
  return node;
}

function toStep(value: unknown): FlowNode | null {
  if (!value || typeof value !== "object") return null;
  const node = value as Record<string, unknown>;
  const id = node.id;
  if (typeof id !== "string") return null;
  switch (node.kind) {
    case "start": return { id, kind: "start" };
    case "bot": return typeof node.botId === "string" && typeof node.prompt === "string" ? { id, kind: "bot", botId: node.botId, prompt: node.prompt } : null;
    case "condition": return typeof node.text === "string" && typeof node.contains === "string" ? { id, kind: "condition", text: node.text, contains: node.contains } : null;
    case "approval": return typeof node.question === "string" ? { id, kind: "approval", question: node.question } : null;
    case "end":
      if (node.output === undefined) return { id, kind: "end" };
      return typeof node.output === "string" ? { id, kind: "end", output: node.output } : null;
    default: return null;
  }
}

const BRANCHES = new Set(["yes", "no", "approved", "rejected"]);

function toEdge(value: unknown): FlowEdge | null {
  if (!value || typeof value !== "object") return null;
  const edge = value as Record<string, unknown>;
  if (typeof edge.from !== "string" || typeof edge.to !== "string") return null;
  if (edge.branch === undefined) return { from: edge.from, to: edge.to };
  return typeof edge.branch === "string" && BRANCHES.has(edge.branch) ? { from: edge.from, to: edge.to, branch: edge.branch as FlowEdge["branch"] } : null;
}
