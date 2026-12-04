// /api/authenticator: a signed-in person sets up an authenticator app for themselves, and an admin chooses the mode and
// removes anyone's. The sign-in steps themselves are public and live in authenticator-sign-in.ts.
import {
  AUTHENTICATOR_CONFIRM_ROUTE, AUTHENTICATOR_ENROL_ROUTE, AUTHENTICATOR_MODE_ROUTE, AUTHENTICATOR_ROUTE,
  type AuthenticatorState,
} from "../../shared/authenticator.ts";
import { AUTHENTICATOR_MODES, AuthenticatorError, type Authenticators, type AuthenticatorMode, type Enrolee } from "../authenticator.ts";
import type { RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

export interface AuthenticatorRouteDeps {
  store: Authenticators;
  /** The name the app shows the entry under, as this server is called. */
  issuer: () => string;
}

const isAdmin = (auth: RequestAuth) => auth.scopes.includes("admin");

/** Who is enrolling: a browser session by its id and its email, or the owner on this computer. */
export function enrolee(auth: RequestAuth): Enrolee {
  if (auth.kind === "session") return { key: `session:${auth.session.id}`, email: auth.session.email ?? null, scopes: [...auth.scopes] };
  return { key: "loopback", email: null, scopes: [...auth.scopes] };
}

const ID = /^\/api\/authenticator\/([0-9a-f-]{36})$/;

export function createAuthenticatorRoutes(deps: AuthenticatorRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }: RouteContext): Promise<typeof PASS | void> => {
    if (path !== AUTHENTICATOR_ROUTE && !path.startsWith(`${AUTHENTICATOR_ROUTE}/`)) return PASS;
    res.setHeader("Cache-Control", "no-store");
    const store = deps.store;
    const mine = enrolee(auth);
    const fail = (error: unknown) => {
      if (error instanceof AuthenticatorError) return json(res, error.status, { error: error.message, problem: error.problem });
      throw error;
    };
    const body = async () => {
      if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) return null;
      return (await readBody(req, 4_096)) as Record<string, unknown> | null;
    };

    if (path === AUTHENTICATOR_ROUTE && method === "GET") {
      const admin = isAdmin(auth);
      const entries = store.list().filter((entry) => admin || (mine.email !== null && entry.email === mine.email.toLowerCase()));
      return json(res, 200, { mode: store.mode(), entries, canManage: admin } satisfies AuthenticatorState);
    }
    if (path === AUTHENTICATOR_MODE_ROUTE && method === "PUT") {
      if (!isAdmin(auth)) return json(res, 403, { error: "Only an admin can change how this server signs in." });
      const mode = (await body())?.mode;
      if (typeof mode !== "string" || !(AUTHENTICATOR_MODES as readonly string[]).includes(mode)) return json(res, 400, { error: "Unknown mode" });
      try {
        store.setMode(mode as AuthenticatorMode);
      } catch (error) {
        return fail(error);
      }
      return json(res, 200, { mode: store.mode() });
    }
    if (path === AUTHENTICATOR_ENROL_ROUTE && method === "POST") {
      return json(res, 200, store.startEnrol(mine, deps.issuer()));
    }
    if (path === AUTHENTICATOR_CONFIRM_ROUTE && method === "POST") {
      const input = await body();
      if (typeof input?.name !== "string" || typeof input.code !== "string") return json(res, 400, { error: "Send a name and the app's code." });
      try {
        return json(res, 200, store.confirmEnrol(mine, { name: input.name, code: input.code }));
      } catch (error) {
        return fail(error);
      }
    }
    const id = ID.exec(path)?.[1];
    if (id && method === "DELETE") {
      const entry = store.list().find((candidate) => candidate.id === id);
      const own = entry !== undefined && mine.email !== null && entry.email === mine.email.toLowerCase();
      if (!entry) return json(res, 404, { error: "No such authenticator." });
      if (!isAdmin(auth) && !own) return json(res, 403, { error: "Only an admin can remove someone else's authenticator." });
      store.remove(id);
      return json(res, 200, { mode: store.mode() });
    }
    return json(res, 405, { error: "Method not allowed" });
  };
}
