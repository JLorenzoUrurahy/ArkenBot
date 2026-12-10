// The public steps of authenticator sign-in, served before the auth gate like the emailed-code routes: the app's code
// after an emailed one, or a name and the app's code when the app is the only way in. Either ends in an ordinary session.
// Security: JSON only, so a cross-site form cannot post here; each address is limited by the same lockout as pairing,
// and each enrolment by its own (authenticator.ts), so spreading guesses over many addresses does not help.
import type { IncomingMessage, ServerResponse } from "node:http";

import { AUTHENTICATOR_SIGN_IN_ROUTE, AUTHENTICATOR_VERIFY_ROUTE } from "../../shared/authenticator.ts";
import type { Authenticators, CodeResult } from "../authenticator.ts";
import { json, readBody } from "../harness/http.ts";
import { labelFromUserAgent, requestOrigin, requestSource, serializeSessionCookie } from "../request-auth.ts";
import { cookieMaxAgeSeconds, type Scope, type SessionRegistry } from "../sessions.ts";
import { userError } from "../user-errors.ts";

export interface AuthenticatorSignInDeps {
  store: Authenticators;
  sessions: Pick<SessionRegistry, "attemptAllowed" | "noteFailure" | "clearFailures" | "issue">;
  cookieName: string;
  environment(): unknown;
  /** What the email sign-in list allows an email now: an authenticator enrolled from an email session signs in only
   * while that email is welcome, with what the list gives it today. */
  emailScopes(email: string): Scope[] | null;
}

const utcClock = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC`;

export async function authenticatorSignInRoute(deps: AuthenticatorSignInDeps, req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (method !== "POST" || (path !== AUTHENTICATOR_VERIFY_ROUTE && path !== AUTHENTICATOR_SIGN_IN_ROUTE)) return false;
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) {
    json(res, 415, { error: "send the sign-in request as JSON (content-type: application/json)" });
    return true;
  }
  const { store, sessions } = deps;
  if (path === AUTHENTICATOR_SIGN_IN_ROUTE && store.mode() !== "only") {
    json(res, 404, userError("serverError.authenticator.notSetUp"));
    return true;
  }
  const source = requestSource(req);
  const allowed = sessions.attemptAllowed(source);
  if (!allowed.ok) {
    json(res, 429, userError("serverError.signIn.tooMany", { seconds: Math.ceil(allowed.retryAfterMs / 1000) }));
    return true;
  }
  const body = (await readBody(req)) as Record<string, unknown> | null;
  const code = typeof body?.code === "string" ? body.code : "";
  const label = typeof body?.label === "string" ? body.label : "";
  let result: (CodeResult & { email?: string }) | { ok: false; reason: "expired" };
  if (path === AUTHENTICATOR_VERIFY_ROUTE) {
    result = store.redeem(typeof body?.ticket === "string" ? body.ticket : "", code);
  } else {
    result = store.signIn(typeof body?.name === "string" ? body.name : "", code);
  }
  if (!result.ok) {
    sessions.noteFailure(source);
    if (result.reason === "expired") json(res, 410, userError("serverError.authenticator.expired"));
    else if (result.reason === "locked") json(res, 429, userError("serverError.authenticator.locked", { time: utcClock(result.until ?? Date.now()) }));
    else json(res, 401, userError("serverError.authenticator.codeWrong"));
    return true;
  }
  const email = "email" in result && result.email ? result.email : result.entry.email ?? undefined;
  const scopes = path === AUTHENTICATOR_SIGN_IN_ROUTE && email ? deps.emailScopes(email) : (result.scopes as Scope[]);
  if (!scopes) {
    json(res, 403, userError("serverError.email.notAllowed"));
    return true;
  }
  sessions.clearFailures(source);
  const issued = sessions.issue({
    label: label.trim() || labelFromUserAgent(req.headers["user-agent"]),
    scopes,
    userId: email ? `email:${email}` : `authenticator:${result.entry.id}`,
    ...(email ? { email } : {}),
  });
  const secure = requestOrigin(req)?.startsWith("https://") === true;
  res.setHeader("set-cookie", serializeSessionCookie(deps.cookieName, issued.token, { secure, maxAgeSeconds: cookieMaxAgeSeconds(issued.session) }));
  json(res, 200, { session: issued.session, environment: deps.environment() });
  return true;
}
