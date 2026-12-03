import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { Authenticators, fromBase32, hotp } from "../authenticator.ts";
import type { EmailSignIn } from "../account-signin.ts";
import type { Scope } from "../sessions.ts";
import { authenticatorSignInRoute } from "./authenticator-sign-in.ts";
import { emailSignInRoute } from "./email-sign-in.ts";

const code = (secret: string, step: number) => hotp(fromBase32(secret), step);

function harness(allowed: Record<string, Scope[]>) {
  let now = 1_800_000_000_000;
  const store = new Authenticators({ dataDir: mkdtempSync(join(tmpdir(), "authenticator-route-")), now: () => now, log: () => {} });
  const issued: { scopes: Scope[]; email?: string; userId?: string }[] = [];
  const sessions = {
    attemptAllowed: () => ({ ok: true as const }),
    noteFailure: () => {},
    clearFailures: () => {},
    issue: (input: { label: string; scopes: Scope[]; userId?: string; email?: string }) => {
      issued.push(input);
      return { token: "token", session: { id: `s${issued.length}`, scopes: input.scopes, expiresAt: now + 1e9 } };
    },
  };
  const emailSignIn: EmailSignIn = {
    enabled: () => true,
    start: async () => ({ ok: true }),
    verify: async (email, entered) => entered === "12345678" && allowed[email]
      ? { ok: true, email, userId: `email:${email}`, scopes: allowed[email]! }
      : { ok: false, status: 401, error: "wrong", errorKey: "serverError.email.codeWrong" },
  };
  const server: Server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const method = req.method ?? "GET";
    const common = { sessions: sessions as never, cookieName: "omb_session", environment: () => ({}) };
    if (await emailSignInRoute({ ...common, cloudHome: false, emailSignIn, target: () => null, authenticator: store }, req, res, path, method)) return;
    if (await authenticatorSignInRoute({ ...common, store, emailScopes: (email) => allowed[email] ?? null }, req, res, path, method)) return;
    res.writeHead(404).end();
  });
  const post = async (path: string, body: unknown) => {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() as Record<string, unknown>, cookie: res.headers.get("set-cookie") };
  };
  return { store, issued, server, post, advance: (ms: number) => { now += ms; }, now: () => now };
}

let running: Server | undefined;
afterEach(() => new Promise<void>((done) => (running ? running.close(() => done()) : done())));

async function started(allowed: Record<string, Scope[]>) {
  const h = harness(allowed);
  running = h.server;
  await new Promise<void>((done) => h.server.listen(0, "127.0.0.1", done));
  return h;
}

function enrol(h: Awaited<ReturnType<typeof started>>, email: string | null, scopes: Scope[]) {
  const enrolee = { key: `session:${email}`, email, scopes };
  const { secret } = h.store.startEnrol(enrolee, "server");
  const step = Math.floor(h.now() / 30_000);
  h.store.confirmEnrol(enrolee, { name: email ? email.split("@")[0]! : "Owner", code: code(secret, step) });
  return { secret, step };
}

describe("authenticator after the emailed code", () => {
  it("answers a right emailed code with a ticket instead of a session, and the app's code then signs in", async () => {
    const h = await started({ "joao@example.com": ["admin", "client"] });
    const { secret, step } = enrol(h, "joao@example.com", ["admin", "client"]);
    h.store.setMode("second-factor");
    const first = await h.post("/api/auth/email/verify", { email: "joao@example.com", code: "12345678" });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ needsAuthenticator: true, ticket: expect.any(String) });
    expect(first.cookie).toBeNull();
    expect(h.issued).toEqual([]);
    expect((await h.post("/api/auth/authenticator/verify", { ticket: first.body.ticket, code: "000000" })).status).toBe(401);
    const second = await h.post("/api/auth/authenticator/verify", { ticket: first.body.ticket, code: code(secret, step + 1), label: "Laptop" });
    expect(second.status).toBe(200);
    expect(second.cookie).toMatch(/^omb_session=token;/);
    expect(h.issued).toEqual([{ label: "Laptop", scopes: ["admin", "client"], userId: "email:joao@example.com", email: "joao@example.com" }]);
  });

  it("signs an email without an authenticator straight in, as before", async () => {
    const h = await started({ "ana@example.com": ["client"] });
    enrol(h, "joao@example.com", ["admin", "client"]);
    h.store.setMode("second-factor");
    const answer = await h.post("/api/auth/email/verify", { email: "ana@example.com", code: "12345678" });
    expect(answer.status).toBe(200);
    expect(answer.body).not.toHaveProperty("ticket");
    expect(h.issued).toHaveLength(1);
  });
});

describe("authenticator as the only way in", () => {
  it("refuses an enrolment whose email left the sign-in list, and gives one still on it today's scopes", async () => {
    const allowed: Record<string, Scope[]> = { "ana@example.com": ["client"] };
    const h = await started(allowed);
    const owner = enrol(h, null, ["admin", "client"]);
    const ana = enrol(h, "ana@example.com", ["admin", "client"]);
    h.store.setMode("only");
    const welcome = await h.post("/api/auth/authenticator/sign-in", { name: "ana", code: code(ana.secret, ana.step + 1) });
    expect(welcome.status).toBe(200);
    expect(h.issued.at(-1)).toMatchObject({ scopes: ["client"], email: "ana@example.com" });
    delete allowed["ana@example.com"];
    expect((await h.post("/api/auth/authenticator/sign-in", { name: "ana", code: code(ana.secret, ana.step + 1) })).status).toBe(401);
    h.advance(30_000);
    expect((await h.post("/api/auth/authenticator/sign-in", { name: "ana", code: code(ana.secret, ana.step + 2) })).status).toBe(403);
    const ownerIn = await h.post("/api/auth/authenticator/sign-in", { name: "Owner", code: code(owner.secret, owner.step + 1) });
    expect(ownerIn.status).toBe(200);
    expect(h.issued.at(-1)).toMatchObject({ scopes: ["admin", "client"], userId: expect.stringMatching(/^authenticator:/) });
  });

  it("refuses emailed codes while the app is the only way in", async () => {
    const h = await started({ "joao@example.com": ["admin", "client"] });
    enrol(h, null, ["admin", "client"]);
    h.store.setMode("only");
    const answer = await h.post("/api/auth/email/start", { email: "joao@example.com" });
    expect(answer).toMatchObject({ status: 404, body: { errorKey: "serverError.authenticator.only" } });
  });
});
