import { describe, expect, it } from "vitest";

import type { RequestAuth } from "../request-auth.ts";
import { createEvolutionRoutes, evolutionConsoleUrl } from "./evolution.ts";
import { PASS, type RouteContext } from "./table.ts";

const session = (scopes: string[]) => ({ kind: "session", session: { id: "s1" }, via: "cookie", scopes }) as unknown as RequestAuth;
const loopback = { kind: "loopback", scopes: ["admin", "client"] } as unknown as RequestAuth;

async function call(path: string, auth: RequestAuth, method = "GET", url: string | null = "https://arken.example:8443/manager") {
  let status = 0;
  let body: unknown;
  const res = {
    setHeader() {},
    writeHead(code: number) {
      status = code;
      return { end() {} };
    },
  };
  const json = (_res: unknown, code: number, value: unknown) => {
    status = code;
    body = value;
  };
  const answered = await createEvolutionRoutes({ url: () => url })({ res, path, method, auth, json } as unknown as RouteContext);
  return answered === PASS ? "pass" : { status, body };
}

describe("the WhatsApp console routes", () => {
  it("let a signed-in admin's browser through the gate, and no one else", async () => {
    expect(await call("/api/evolution/gate", session(["admin", "client"]))).toEqual({ status: 204, body: undefined });
    expect((await call("/api/evolution/gate", session(["client"])) as { status: number }).status).toBe(403);
    expect((await call("/api/evolution/gate", loopback) as { status: number }).status).toBe(403);
  });

  it("tell an admin where the console is, and a member nothing", async () => {
    expect(await call("/api/evolution", session(["admin", "client"]))).toEqual({ status: 200, body: { url: "https://arken.example:8443/manager" } });
    expect(await call("/api/evolution", loopback, "GET", null)).toEqual({ status: 200, body: { url: null } });
    expect((await call("/api/evolution", session(["client"])) as { status: number }).status).toBe(403);
  });

  it("answer only GET, and leave other paths alone", async () => {
    expect((await call("/api/evolution/gate", session(["admin"]), "POST") as { status: number }).status).toBe(405);
    expect(await call("/api/evolution/other", session(["admin"]))).toBe("pass");
  });
});

describe("evolutionConsoleUrl", () => {
  it("takes an https address and refuses anything else", () => {
    expect(evolutionConsoleUrl({ OMB_EVOLUTION_URL: " https://arken.example:8443/manager " })).toBe("https://arken.example:8443/manager");
    expect(evolutionConsoleUrl({})).toBeNull();
    expect(evolutionConsoleUrl({ OMB_EVOLUTION_URL: "http://arken.example:8443/manager" })).toBeNull();
    expect(evolutionConsoleUrl({ OMB_EVOLUTION_URL: "https://user:pass@arken.example/manager" })).toBeNull();
    expect(evolutionConsoleUrl({ OMB_EVOLUTION_URL: "javascript:alert(1)" })).toBeNull();
  });
});
