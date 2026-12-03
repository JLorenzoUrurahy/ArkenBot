// Security: the internal calls take the bot and the conversation from the capability, never from a body field.
import type { ServerResponse } from "node:http";

import {
  CHANNEL_IDS, CHANNELS_CONTACTS_ROUTE, CHANNELS_LINK_ROUTE, CHANNELS_LOG_ROUTE, CHANNELS_NOTIFY_INTERNAL, CHANNELS_PENDING_ROUTE, CHANNELS_ROUTE,
  CHANNELS_SEND_INTERNAL, CHANNELS_SETTINGS_ROUTE, CHANNELS_TEST_ROUTE, CHANNELS_WHATSAPP_CHECK_ROUTE, type ChannelSettingsPatch,
  WHATSAPP_HOOK_PREFIX,
} from "../../shared/channels.ts";
import { ChannelsError, type ChannelsHub } from "../channels/hub.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

const CONTACT = /^\/api\/channels\/contacts\/([0-9a-f-]{36})$/;
const DECISION = /^\/api\/channels\/pending\/([0-9a-f-]{36})\/(approve|reject)$/;

type Json = (res: ServerResponse, status: number, body: unknown) => void;

async function answer(res: ServerResponse, json: Json, work: () => unknown): Promise<void> {
  try {
    return json(res, 200, await work());
  } catch (error) {
    if (error instanceof ChannelsError) return json(res, error.status, { error: error.message });
    throw error;
  }
}

export function createChannelsRoutes(deps: { hub: ChannelsHub }): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody, url }: RouteContext): Promise<typeof PASS | void> => {
    if (path !== CHANNELS_ROUTE && !path.startsWith(`${CHANNELS_ROUTE}/`)) return PASS;
    res.setHeader("Cache-Control", "no-store");
    if (!auth.scopes.includes("admin")) return json(res, 403, { error: "Only an admin can see or change the channels." });
    const { hub } = deps;
    const body = async (): Promise<Record<string, unknown>> => {
      if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) throw new ChannelsError("Send JSON.", 415);
      const value = await readBody(req, 16_384);
      return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    };

    if (path === CHANNELS_ROUTE && method === "GET") return json(res, 200, hub.state());
    if (path === CHANNELS_SETTINGS_ROUTE && method === "PUT") {
      return answer(res, json, async () => {
        const input = await body();
        const patch: ChannelSettingsPatch = {};
        if (input.email && typeof input.email === "object") {
          const email = input.email as Record<string, unknown>;
          if (email.provider !== undefined && !["inherit", "resend", "smtp"].includes(String(email.provider))) throw new ChannelsError("Unknown email provider.", 400);
          patch.email = {
            ...(email.provider !== undefined ? { provider: email.provider as "inherit" } : {}),
            ...(typeof email.resendKey === "string" ? { resendKey: email.resendKey } : {}),
            ...(typeof email.smtpUrl === "string" ? { smtpUrl: email.smtpUrl } : {}),
            ...(email.from === null || typeof email.from === "string" ? { from: email.from as string | null } : {}),
          };
        }
        if (input.ownerEmail === null || typeof input.ownerEmail === "string") patch.ownerEmail = input.ownerEmail as string | null;
        if (Array.isArray(input.defaults)) {
          if (!input.defaults.every((one) => (CHANNEL_IDS as readonly unknown[]).includes(one))) throw new ChannelsError("Unknown channel.", 400);
          patch.defaults = input.defaults as ChannelSettingsPatch["defaults"];
        }
        if (typeof input.botsChoose === "boolean") patch.botsChoose = input.botsChoose;
        if (input.telegramToken === null || (typeof input.telegramToken === "string" && input.telegramToken.trim())) await hub.setTelegramToken(input.telegramToken as string | null);
        if (input.whatsapp === null) await hub.setWhatsApp(null);
        else if (input.whatsapp && typeof input.whatsapp === "object") {
          const whatsapp = input.whatsapp as Record<string, unknown>;
          const text = (key: string) => (typeof whatsapp[key] === "string" ? { [key]: whatsapp[key] as string } : {});
          const nullable = (key: string) => (whatsapp[key] === null || typeof whatsapp[key] === "string" ? { [key]: whatsapp[key] as string | null } : {});
          await hub.setWhatsApp({ ...text("serverUrl"), ...text("apiKey"), ...text("instance"), ...nullable("managerUrl"), ...nullable("ownerNumber") });
        }
        return hub.update(patch);
      });
    }
    if (path === CHANNELS_CONTACTS_ROUTE && method === "POST") return answer(res, json, async () => hub.saveContact(await body() as never));
    const contact = CONTACT.exec(path)?.[1];
    if (contact && method === "PUT") return answer(res, json, async () => hub.saveContact({ ...(await body()), id: contact } as never));
    if (contact && method === "DELETE") return hub.removeContact(contact) ? json(res, 200, hub.state()) : json(res, 404, { error: "No such contact." });
    if (path === CHANNELS_LOG_ROUTE && method === "GET") return json(res, 200, { entries: hub.logEntries(Number(url.searchParams.get("limit")) || 100) });
    const decision = DECISION.exec(path);
    if (decision && method === "POST") return answer(res, json, async () => ({ pending: await hub.decide(decision[1]!, decision[2] === "approve"), state: hub.state() }));
    if (path === CHANNELS_TEST_ROUTE && method === "POST") return answer(res, json, async () => (await hub.testEmail(), { ok: true }));
    if (path === CHANNELS_LINK_ROUTE && (method === "POST" || method === "DELETE")) {
      return answer(res, json, async () => {
        const input = await body();
        const contactId = typeof input.contactId === "string" ? input.contactId : null;
        return method === "POST" ? hub.link(contactId) : hub.unlink(contactId);
      });
    }
    if (path === CHANNELS_WHATSAPP_CHECK_ROUTE && method === "POST") return answer(res, json, () => hub.checkWhatsApp());
    if (path === CHANNELS_PENDING_ROUTE && method === "GET") return json(res, 200, { pending: hub.state().pending });
    return json(res, 405, { error: "Method not allowed" });
  };
}

const HOOK = new RegExp(`^${WHATSAPP_HOOK_PREFIX.replace(/\//g, "\\/")}([A-Za-z0-9_-]{16,64})$`);

/** Evolution's webhook: public, so the secret in the path is its only credential, and the answer never says why. */
export async function whatsAppWebhook(hub: ChannelsHub, ctx: { req: RouteContext["req"]; res: ServerResponse; path: string; method: string; readBody: RouteContext["readBody"] }): Promise<boolean> {
  const secret = HOOK.exec(ctx.path)?.[1];
  if (!secret) return false;
  const reply = (status: number) => {
    ctx.res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    ctx.res.end(status === 200 ? '{"ok":true}' : '{"error":"Not found"}');
  };
  if (ctx.method !== "POST") return (reply(404), true);
  let body: unknown;
  try {
    body = await ctx.readBody(ctx.req, 262_144);
  } catch {
    return (reply(400), true);
  }
  reply((await hub.receiveWhatsApp(secret, body)) ? 200 : 404);
  return true;
}

export interface ChannelsInternalContext {
  method: string;
  path: string;
  res: ServerResponse;
  json: Json;
  botId: string;
  threadId: string;
  readBody(): Promise<unknown>;
}

export function createChannelsInternal(deps: { hub: ChannelsHub; botName(botId: string): string }) {
  return async (ctx: ChannelsInternalContext): Promise<typeof PASS | void> => {
    if (ctx.path !== CHANNELS_NOTIFY_INTERNAL && ctx.path !== CHANNELS_SEND_INTERNAL) return PASS;
    if (ctx.method !== "POST") return ctx.json(ctx.res, 405, { error: "method not allowed" });
    const sender = { botId: ctx.botId, botName: deps.botName(ctx.botId), threadId: ctx.threadId };
    const input = Object(await ctx.readBody()) as Record<string, unknown>;
    try {
      const text = ctx.path === CHANNELS_NOTIFY_INTERNAL
        ? await deps.hub.notify(sender, { message: input.message, title: input.title, channels: input.channels })
        : await deps.hub.send(sender, { to: input.to, message: input.message, subject: input.subject, channel: input.channel });
      return ctx.json(ctx.res, 200, { text });
    } catch (error) {
      if (error instanceof ChannelsError) return ctx.json(ctx.res, error.status, { error: error.message });
      throw error;
    }
  };
}
