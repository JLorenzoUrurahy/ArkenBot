import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { FlowManager } from "../flows/flow-manager.ts";
import type { RequestAuth } from "../request-auth.ts";
import { callRoute } from "./call-route.ts";
import { createFlowRoutes } from "./flows.ts";

const auth: RequestAuth = { kind: "loopback", scopes: ["admin", "client"] };

function routes(reply: (prompt: string) => string = (prompt) => `reply to ${prompt}`) {
  const manager = new FlowManager({
    file: join(mkdtempSync(join(tmpdir(), "flow-routes-")), "flows.json"),
    botExists: (id) => id === "pepper",
    runBot: async (_bot, prompt) => ({ ok: true, text: reply(prompt) }),
  });
  return createFlowRoutes(() => manager, () => [{ id: "pepper", name: "Pepper" }]);
}

const flow = {
  name: "Ask Pepper",
  nodes: [{ id: "start", kind: "start" }, { id: "ask", kind: "bot", botId: "pepper", prompt: "{{input}}", extra: "dropped" }, { id: "end", kind: "end", at: { x: 40, y: 200 } }],
  edges: [{ from: "start", to: "ask" }, { from: "ask", to: "end" }],
};

describe("flow routes", () => {
  it("saves a flow without fields it does not know, runs it and lists the run", async () => {
    const handler = routes();
    const saved = await callRoute(handler, { auth, method: "POST", path: "/api/flows", body: flow });
    expect(saved.status).toBe(200);
    const id = (saved.body as { flow: { id: string; nodes: object[] } }).flow.id;
    expect((saved.body as { flow: { nodes: object[] } }).flow.nodes[1]).toEqual({ id: "ask", kind: "bot", botId: "pepper", prompt: "{{input}}" });
    expect((saved.body as { flow: { nodes: object[] } }).flow.nodes[2]).toEqual({ id: "end", kind: "end", at: { x: 40, y: 200 } });
    const started = await callRoute(handler, { auth, method: "POST", path: `/api/flows/${id}/run`, body: { input: "hi" } });
    const runId = (started.body as { run: { id: string } }).run.id;
    await vi.waitFor(async () => expect(((await callRoute(handler, { auth, method: "GET", path: `/api/flow-runs/${runId}` })).body as { run: { output?: string } }).run.output).toBe("reply to hi"));
    expect(((await callRoute(handler, { auth, method: "GET", path: `/api/flow-runs?flowId=${id}` })).body as { runs: unknown[] }).runs).toHaveLength(1);
  });

  it("drops a position that is not two finite numbers", async () => {
    const handler = routes();
    const saved = await callRoute(handler, { auth, method: "POST", path: "/api/flows", body: { ...flow, nodes: [{ id: "start", kind: "start", at: { x: "1", y: 2 } }, ...flow.nodes.slice(1)] } });
    expect((saved.body as { flow: { nodes: object[] } }).flow.nodes[0]).toEqual({ id: "start", kind: "start" });
  });

  it("answers a malformed flow, an unknown step kind and a bad answer with what is wrong", async () => {
    const handler = routes();
    expect(await callRoute(handler, { auth, method: "POST", path: "/api/flows", body: { name: "x" } })).toMatchObject({ status: 400 });
    expect(await callRoute(handler, { auth, method: "POST", path: "/api/flows", body: { ...flow, nodes: [...flow.nodes, { id: "s", kind: "shell" }] } }))
      .toMatchObject({ status: 400, body: { problems: ["a step or an edge is not in a known shape"] } });
    expect(await callRoute(handler, { auth, method: "POST", path: "/api/flow-runs/none/answer", body: { approved: "yes" } })).toMatchObject({ status: 400 });
    expect(await callRoute(handler, { auth, method: "GET", path: "/api/flow-runs/none" })).toMatchObject({ status: 404 });
  });

  it("drafts a flow from a description through a bot and checks it", async () => {
    let asked = "";
    const handler = routes((prompt) => {
      asked = prompt;
      return "```json\n" + JSON.stringify({ ...flow, name: "Rascunho", nodes: [...flow.nodes, { id: "x", kind: "shell" }] }) + "\n```";
    });
    const drafted = await callRoute(handler, { auth, method: "POST", path: "/api/flows/draft", body: { botId: "pepper", description: "Pergunte ao Pepper" } });
    expect(asked).toContain("- pepper: Pepper");
    expect(drafted.status).toBe(200);
    expect(drafted.body).toMatchObject({ draft: { name: "Rascunho" }, problems: ["some steps or edges were not in a known shape and were left out"] });
    expect((drafted.body as { draft: { nodes: unknown[] } }).draft.nodes).toHaveLength(3);
  });

  it("answers a draft the bot could not give with what went wrong", async () => {
    expect(await callRoute(routes(() => "no idea"), { auth, method: "POST", path: "/api/flows/draft", body: { botId: "pepper", description: "x" } }))
      .toMatchObject({ status: 422, body: { problems: ["the bot's reply had no flow in it"] } });
    expect(await callRoute(routes(), { auth, method: "POST", path: "/api/flows/draft", body: { botId: "ghost", description: "x" } }))
      .toMatchObject({ status: 422, body: { problems: ["that bot is not here"] } });
    expect(await callRoute(routes(), { auth, method: "POST", path: "/api/flows/draft", body: { botId: "pepper", description: "" } })).toMatchObject({ status: 400 });
  });
});
