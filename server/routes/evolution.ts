// /api/evolution: where the WhatsApp console (Evolution API, deploy/docker-compose.yml profile "whatsapp") is reached,
// and the check Caddy runs before it lets a request through to that console (deploy/Caddyfile, forward_auth).
// Security: the console holds the WhatsApp sessions, so only a signed-in admin's browser session passes the gate.
import { EVOLUTION_GATE_ROUTE, EVOLUTION_ROUTE } from "../../shared/evolution.ts";
import type { RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

export const EVOLUTION_URL_ENV = "OMB_EVOLUTION_URL";

/** The console's address from `OMB_EVOLUTION_URL`: an https URL, or null when this server has none. */
export function evolutionConsoleUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env[EVOLUTION_URL_ENV]?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const isAdmin = (auth: RequestAuth) => auth.scopes.includes("admin");

export interface EvolutionRouteDeps {
  url: () => string | null;
}

export function createEvolutionRoutes(deps: EvolutionRouteDeps): RouteHandler {
  return async ({ res, path, method, auth, json }: RouteContext): Promise<typeof PASS | void> => {
    if (path !== EVOLUTION_ROUTE && path !== EVOLUTION_GATE_ROUTE) return PASS;
    res.setHeader("Cache-Control", "no-store");
    if (method !== "GET") return json(res, 405, { error: "Method not allowed" });
    if (path === EVOLUTION_GATE_ROUTE) {
      if (auth.kind !== "session" || !isAdmin(auth)) return json(res, 403, { error: "Sign in to ArkenBot as an admin to open the WhatsApp console." });
      res.writeHead(204).end();
      return;
    }
    if (!isAdmin(auth)) return json(res, 403, { error: "Only an admin can open the WhatsApp console." });
    return json(res, 200, { url: deps.url() });
  };
}
