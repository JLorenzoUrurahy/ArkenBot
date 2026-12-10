// Security: only an admin reaches the routes. A bot reaches an item only through `use`, which waits for the person's
// Allow on a card each time; every value a bot was given is masked (shared/redact.ts) in what is stored, shown or sent
// afterwards. Known open risk: a bot's own commands could still write a value it was given somewhere we do not read.
import type { ServerResponse } from "node:http";

import {
  SECRETS_ITEMS_ROUTE, SECRETS_LOCK_ROUTE, SECRETS_LOG_ROUTE, SECRETS_PASSWORD_ROUTE, SECRETS_RECOVER_ROUTE, SECRETS_ROUTE,
  SECRETS_SETTINGS_ROUTE, SECRETS_SETUP_ROUTE, SECRETS_UNLOCK_ROUTE, SECRETS_INTERNAL,
} from "../../shared/cofre-secrets.ts";
import { addHeldSecretScrubber } from "../../shared/redact.ts";
import type { OutboundRequestService } from "../outbound-requests.ts";
import { PASS, type RouteContext, type RouteHandler } from "../routes/table.ts";
import { secretForms } from "../vault-store.ts";
import { CofresError } from "./files.ts";
import { CofreSecrets, type SecretPayload } from "./secrets.ts";

export const SECRET_USE_HOLD_MS = 9 * 60_000;
const ITEM = /^\/api\/cofre-secrets\/items\/([0-9a-f-]{36})$/;
const MASK = "••••••";

type Json = (res: ServerResponse, status: number, body: unknown) => void;
type Body = Record<string, unknown>;

export interface SecretCard {
  title: string;
  subtitle: string;
  requestId: string;
  item: string;
}

export interface SecretsServiceDeps {
  dataDir: string;
  outboundRequests: Pick<OutboundRequestService, "open" | "forget">;
  /** Shows the Allow/Deny card in the bot's conversation and tells the person; answers the card message's id. */
  showCard(input: { botId: string; threadId: string; card: SecretCard }): string;
  /** Marks the card as no longer answerable. */
  closeCard(threadId: string, messageId: string): void;
  botName(botId: string): string;
  lines: { title(): string; subtitle(bot: string, item: string, reason: string): string };
  holdMs?: number;
  scrypt?: { N: number; r: number; p: number };
}

export interface SecretsInternalContext {
  method: string;
  path: string;
  res: ServerResponse;
  json: Json;
  botId: string;
  threadId: string;
  readBody(): Promise<unknown>;
}

export class SecretsService {
  readonly vault: CofreSecrets;
  private readonly deps: SecretsServiceDeps;
  private readonly masked = new Set<string>();
  private readonly waiters = new Set<() => void>();
  private pattern: RegExp | null = null;
  private readonly stopScrub: () => void;

  constructor(deps: SecretsServiceDeps) {
    this.deps = deps;
    this.vault = new CofreSecrets({ dataDir: deps.dataDir, ...(deps.scrypt ? { scrypt: deps.scrypt } : {}) });
    this.stopScrub = addHeldSecretScrubber((text) => this.scrub(text));
  }

  close(): void {
    this.stopScrub();
    this.vault.close();
  }

  scrub(text: string): string {
    return this.pattern && text ? text.replace(this.pattern, MASK) : text;
  }

  /** Every item's value is masked from the first time the vault opens until the server stops. */
  private learnAll(): void {
    for (const item of this.vault.state().items) this.learn(this.vault.reveal(item.id, "Arken", false));
    for (const wake of this.waiters) wake();
  }

  private learn(payload: SecretPayload): void {
    const before = this.masked.size;
    for (const form of secretForms(payload.secret)) this.masked.add(form);
    if (this.masked.size === before) return;
    const escaped = [...this.masked].sort((a, b) => b.length - a.length).map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    this.pattern = new RegExp(escaped.join("|"), "g");
  }

  private whenOpen(ms: number): Promise<boolean> {
    if (this.vault.isOpen) return Promise.resolve(true);
    return new Promise((resolve) => {
      const wake = () => { clearTimeout(timer); this.waiters.delete(wake); resolve(true); };
      const timer = setTimeout(() => { this.waiters.delete(wake); resolve(false); }, ms);
      timer.unref();
      this.waiters.add(wake);
    });
  }

  routes(): RouteHandler {
    return async ({ req, res, url, path, method, auth, json, readBody }: RouteContext): Promise<typeof PASS | void> => {
      if (path !== SECRETS_ROUTE && !path.startsWith(`${SECRETS_ROUTE}/`)) return PASS;
      res.setHeader("Cache-Control", "no-store");
      if (!auth.scopes.includes("admin")) { req.resume(); return json(res, 403, { error: "Only an admin can open the Cofre Secrets." }); }
      const { vault } = this;
      try {
        if (path === SECRETS_ROUTE && method === "GET") return json(res, 200, vault.state());
        if (path === SECRETS_LOG_ROUTE && method === "GET") return json(res, 200, { entries: vault.log(Number(url.searchParams.get("limit")) || 200) });
        const item = ITEM.exec(path)?.[1];
        if (item && method === "GET") return json(res, 200, { item: vault.find(item), content: vault.reveal(item, "you") });
        if (item && method === "DELETE") return (vault.remove(item), json(res, 200, vault.state()));
        if (path === SECRETS_LOCK_ROUTE && method === "POST") return (vault.lock(), json(res, 200, vault.state()));
        if (method !== "POST" && method !== "PUT") { req.resume(); return json(res, 405, { error: "Method not allowed" }); }
        const body = Object(await readBody(req, 64 * 1024)) as Body;
        if (path === SECRETS_SETUP_ROUTE) { const recovery = await vault.setUp(body.password); this.learnAll(); return json(res, 200, { recovery, state: vault.state() }); }
        if (path === SECRETS_UNLOCK_ROUTE) { await vault.unlock(body.password); this.learnAll(); return json(res, 200, vault.state()); }
        if (path === SECRETS_RECOVER_ROUTE) { const recovery = await vault.recover(body.recovery, body.password); this.learnAll(); return json(res, 200, { recovery, state: vault.state() }); }
        if (path === SECRETS_PASSWORD_ROUTE) return json(res, 200, { recovery: await vault.changePassword(body.password), state: vault.state() });
        if (path === SECRETS_SETTINGS_ROUTE) return json(res, 200, vault.setLockMinutes(body.lockMinutes));
        if (path === SECRETS_ITEMS_ROUTE && method === "POST") { const saved = vault.saveItem(body); this.learnAll(); return json(res, 201, { item: saved, state: vault.state() }); }
        if (item && method === "PUT") { const saved = vault.saveItem(body, item); this.learnAll(); return json(res, 200, { item: saved, state: vault.state() }); }
        return json(res, 404, { error: "Not found" });
      } catch (error) {
        if (!(error instanceof CofresError)) throw error;
        if (!req.readableEnded) req.resume();
        return json(res, error.status, { error: error.message });
      }
    };
  }

  internal() {
    return async (ctx: SecretsInternalContext): Promise<typeof PASS | void> => {
      if (ctx.path !== SECRETS_INTERNAL) return PASS;
      if (ctx.method !== "POST") return ctx.json(ctx.res, 405, { error: "method not allowed" });
      const input = Object(await ctx.readBody()) as Body;
      try {
        return ctx.json(ctx.res, 200, { text: await this.tool(input, ctx.botId, ctx.threadId) });
      } catch (error) {
        if (error instanceof CofresError) return ctx.json(ctx.res, error.status, { error: error.message });
        throw error;
      }
    };
  }

  private async tool(input: Body, botId: string, threadId: string): Promise<string> {
    const { vault } = this;
    if (!vault.state().set) throw new CofresError("The person has not set up the Cofre Secrets.", 409);
    if (input.action === "list") {
      const items = vault.state().items;
      return items.length ? items.map((one) => `- ${one.name} (${one.kind})`).join("\n") : "The Cofre Secrets is empty.";
    }
    if (input.action !== "use") throw new CofresError("action is list or use.", 400);
    const wanted = typeof input.item === "string" ? input.item : "";
    const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 300) : "";
    if (!reason) throw new CofresError("Say what the item is for, in reason; the person reads it on the card.", 400);
    const item = vault.find(wanted);
    if (!item) throw new CofresError(`No item is called ${JSON.stringify(wanted)}. Call with action list for the names.`, 404);
    const botName = this.deps.botName(botId);
    const holdMs = this.deps.holdMs ?? SECRET_USE_HOLD_MS;
    const held = this.deps.outboundRequests.open({ botId, threadId, tool: "cofre_secret", timeoutMs: holdMs });
    const messageId = this.deps.showCard({
      botId, threadId,
      card: { title: this.deps.lines.title(), subtitle: this.deps.lines.subtitle(botName, item.name, reason), requestId: held.requestId, item: item.name },
    });
    vault.record(botName, "asked", item.name, reason);
    const answer = await held.answer;
    this.deps.outboundRequests.forget(held.requestId);
    if (answer !== "allow") {
      if (answer === "timeout") this.deps.closeCard(threadId, messageId);
      vault.record(botName, "denied", item.name, answer);
      return answer === "timeout"
        ? "Nobody answered the card in time, so the item was not given. Ask the person before trying again."
        : "The person declined. Do not ask again for this; ask them what they would like instead.";
    }
    vault.record(botName, "approved", item.name, reason);
    if (!(await this.whenOpen(holdMs))) return "The person allowed it, but the Cofre Secrets stayed locked. Ask them to open it in Cofres → Secrets, then ask again.";
    const content = vault.reveal(item.id, botName);
    this.learn(content);
    return [
      `The person allowed you to use "${item.name}" for: ${reason}.`,
      "Use it only for that, now. Never write it in a message, file, note, channel or summary, never repeat it to anyone (the person included), and do not keep it in memory; anything you post with it is masked.",
      JSON.stringify(content),
    ].join("\n");
  }
}
