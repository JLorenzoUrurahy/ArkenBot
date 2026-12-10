// /api/web-push: a signed-in browser reads the server's push key and registers, replaces or removes its own
// subscription. The browser is known by its session, never by the body.
import { WEB_PUSH_ROUTE } from "../../shared/web-push.ts";
import type { RequestAuth } from "../request-auth.ts";
import { webPushSubscribeSchema, type WebPush } from "../web-push.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

const SESSION_ONLY = "Only a signed-in browser can turn on alerts, and only for itself.";

export interface WebPushRouteDeps {
  push: WebPush;
  live: (auth: RequestAuth) => boolean;
}

export function webPushKey(auth: RequestAuth): string | null {
  return auth.kind === "session" ? `session:${auth.session.id}` : null;
}

export function createWebPushRoutes(deps: WebPushRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }: RouteContext): Promise<typeof PASS | void> => {
    if (path !== WEB_PUSH_ROUTE) return PASS;
    res.setHeader("Cache-Control", "no-store");
    if (!deps.live(auth)) return json(res, 401, { error: "Session expired" });
    const key = webPushKey(auth);
    if (!key) return json(res, 403, { error: SESSION_ONLY });
    if (method === "GET") return json(res, 200, deps.push.answer(key));
    if (method === "DELETE") return json(res, 200, deps.push.remove(key));
    if (method !== "PUT") return json(res, 405, { error: "Method not allowed" });
    if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) return json(res, 415, { error: "JSON required" });
    const parsed = webPushSubscribeSchema.safeParse(await readBody(req, 8_192));
    if (!deps.live(auth)) return json(res, 401, { error: "Session expired" });
    if (!parsed.success) return json(res, 400, { error: "Invalid push subscription" });
    try {
      return json(res, 200, deps.push.subscribe(key, parsed.data));
    } catch (error) {
      const status = (error as { status?: unknown }).status === 409 ? 409 : 500;
      return json(res, status, { error: error instanceof Error ? error.message : "Could not save the subscription" });
    }
  };
}
