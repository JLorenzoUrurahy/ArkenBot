// Security: channels.json and channels.db are readable by the server's user only, and a saved credential is sealed and
// never leaves the server again, not to the settings page and not to a bot.
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";

import {
  CHANNEL_IDS, type ChannelContact, type ChannelId, type ChannelLink, type ChannelLogEntry, type ChannelSettingsPatch,
  type ChannelsState, type ChatChannel, type EmailProvider, type PendingSend, WHATSAPP_HOOK_PREFIX,
} from "../../shared/channels.ts";
import { scrubHeldSecrets } from "../../shared/redact.ts";
import { writeFileAtomic } from "../atomic.ts";
import { resendTransport, smtpOptions, type MailMessage, type MailTransport } from "../sign-in-mail.ts";
import { sealedSchema, SecretBox } from "./secret-box.ts";
import { serverLine } from "../server-lines.ts";
import { TelegramApi, type TelegramText } from "./telegram.ts";
import { cleanNumber, cleanServerUrl, DEFAULT_MANAGER_URL, EvolutionApi, EvolutionError, readWebhook, sameNumber } from "./whatsapp.ts";

export const CHANNELS_FILE = "channels.json";
export const CHANNELS_KEY_FILE = "channels.key";
export const CHANNELS_DB = "channels.db";
export const MAX_CONTACTS = 500;
export const MAX_PENDING = 100;
export const MESSAGE_MAX = 4_000;
export const SUBJECT_MAX = 200;
const LOG_KEEP = 2_000;
const PREVIEW = 240;
const LINK_MS = 30 * 60_000;
const MAX_LINKS = 50;
const STRANGER_QUIET_MS = 60 * 60_000;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const contactSchema = z.object({
  id: z.string(), name: z.string(), email: z.string().nullable(), telegram: z.string().nullable().default(null), whatsapp: z.string().nullable().default(null),
  canCommand: z.boolean(), sendFreely: z.boolean(),
});
const emptyWhatsApp = () => ({
  serverUrl: null, apiKey: null, instance: null, managerUrl: null, ownerNumber: null, hookSecret: randomBytes(24).toString("base64url"), webhook: false,
});
const linkSchema = z.object({ code: z.string(), channel: z.enum(["telegram"]), contactId: z.string().nullable(), expiresAt: z.number() });
const pendingSchema = z.object({
  id: z.string(), at: z.number(), botId: z.string(), botName: z.string(), threadId: z.string(), contactId: z.string(),
  contactName: z.string(), channel: z.enum(CHANNEL_IDS), subject: z.string().nullable(), message: z.string(),
});
const fileSchema = z.object({
  version: z.literal(1),
  email: z.object({
    provider: z.enum(["inherit", "resend", "smtp"]),
    from: z.string().nullable(),
    resendKey: sealedSchema.nullable(),
    smtpUrl: sealedSchema.nullable(),
  }),
  ownerEmail: z.string().nullable(),
  defaults: z.array(z.enum(CHANNEL_IDS)),
  botsChoose: z.boolean(),
  contacts: z.array(contactSchema).max(MAX_CONTACTS),
  pending: z.array(pendingSchema).max(MAX_PENDING),
  telegram: z.object({
    token: sealedSchema.nullable(), botUsername: z.string().nullable(), ownerChat: z.string().nullable(), offset: z.number(),
  }).default({ token: null, botUsername: null, ownerChat: null, offset: 0 }),
  whatsapp: z.object({
    serverUrl: z.string().nullable(), apiKey: sealedSchema.nullable(), instance: z.string().nullable(), managerUrl: z.string().nullable(),
    ownerNumber: z.string().nullable(), hookSecret: z.string(), webhook: z.boolean(),
  }).default(() => emptyWhatsApp()),
  links: z.array(linkSchema).max(MAX_LINKS).default([]),
  /** "telegram:<chat id>" → the main bot's thread for that chat. */
  threads: z.record(z.string(), z.string()).default({}),
});
type ChannelsFile = z.infer<typeof fileSchema>;

const EMPTY: ChannelsFile = {
  version: 1,
  email: { provider: "inherit", from: null, resendKey: null, smtpUrl: null },
  ownerEmail: null,
  defaults: ["push"],
  botsChoose: false,
  contacts: [],
  pending: [],
  telegram: { token: null, botUsername: null, ownerChat: null, offset: 0 },
  whatsapp: emptyWhatsApp(),
  links: [],
  threads: {},
};

export class ChannelsError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Who is sending, from the internal call's capability, never from what a bot wrote. */
export interface Sender {
  botId: string;
  botName: string;
  threadId: string;
}

/** A message that came in on a chat channel from the person or a contact. */
export interface InboundMessage {
  /** "telegram:<chat id>": where the answer goes. */
  key: string;
  channel: ChatChannel;
  name: string;
  /** Null for the person themself. */
  contact: ChannelContact | null;
  text: string;
}

export interface HubDeps {
  dataDir: string;
  env?: NodeJS.ProcessEnv;
  /** Shows the person a notice in the app, and as a closed-app alert where one is on. */
  pushNotice(notice: { botId: string; botName: string; threadId: string; title: string; body: string }): void;
  /** For tests: the mail transport to use instead of building one. */
  transport?: (provider: "resend" | "smtp") => MailTransport;
  fetchImpl?: typeof fetch;
  /** The person's language, for the lines they read. */
  language?: () => string | undefined;
  now?: () => number;
  log?: (line: string) => void;
  /** Hands a message that came in to the main bot. */
  inbound?: (message: InboundMessage) => Promise<void>;
  /** Transcribes a voice note, or null when no speech key is set up (or only one the main bot may not use). */
  transcriber?: () => ((audio: Buffer, mimetype: string) => Promise<string>) | null;
  /** This server's address on the internet, where Evolution can post incoming WhatsApp messages. */
  publicUrl?: () => string | null;
  /** Milliseconds between polls after Telegram failed; tests make it short. */
  retryMs?: number;
}

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const cleanEmail = (value: unknown): string | null => {
  if (typeof value !== "string" || !value.trim()) return null;
  const email = value.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) throw new ChannelsError(`${JSON.stringify(value)} is not an email address.`, 400);
  return email;
};

export class ChannelsHub {
  private readonly file: string;
  private readonly box: SecretBox;
  private readonly db: DatabaseSync;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private data: ChannelsFile = { ...structuredClone(EMPTY), whatsapp: emptyWhatsApp() };
  private readonly deps: HubDeps;
  private polling: AbortController | null = null;
  private telegramProblem: string | null = null;
  private whatsappProblem: string | null = null;
  private whatsappConnection: string | null = null;
  private readonly strangers = new Map<string, number>();

  constructor(deps: HubDeps) {
    this.deps = deps;
    this.file = join(deps.dataDir, CHANNELS_FILE);
    this.box = new SecretBox(join(deps.dataDir, CHANNELS_KEY_FILE));
    this.env = deps.env ?? process.env;
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((line) => console.log(line));
    mkdirSync(deps.dataDir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(deps.dataDir, CHANNELS_DB));
    this.db.exec(`CREATE TABLE IF NOT EXISTS channel_log (
      id TEXT PRIMARY KEY, at INTEGER NOT NULL, direction TEXT NOT NULL, channel TEXT NOT NULL, recipient TEXT NOT NULL,
      bot_name TEXT, subject TEXT, preview TEXT NOT NULL, status TEXT NOT NULL, detail TEXT)`);
    this.db.exec("CREATE INDEX IF NOT EXISTS channel_log_at ON channel_log (at)");
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      return;
    }
    const parsed = fileSchema.safeParse(raw);
    if (parsed.success) this.data = parsed.data;
    else this.log("[channels] the saved channel settings could not be read; they start empty");
  }

  close(): void {
    this.stopPolling();
    this.db.close();
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
  }

  /** The sign-in code sender in this server's settings file, which "inherit" reuses. */
  private inherited(): { provider: "resend" | "smtp"; secret: string; from: string | null } | null {
    const from = this.env.OMB_SIGNIN_MAIL_FROM?.trim() || this.env.OMB_SIGNIN_SMTP_FROM?.trim() || null;
    const resend = this.env.OMB_SIGNIN_RESEND_KEY?.trim();
    if (resend) return { provider: "resend", secret: resend, from };
    const smtp = this.env.OMB_SIGNIN_SMTP_URL?.trim();
    return smtp ? { provider: "smtp", secret: smtp, from } : null;
  }

  private mailer(): { transport: MailTransport; from: string } | null {
    const email = this.data.email;
    let provider: "resend" | "smtp";
    let secret: string | null;
    let from = email.from;
    if (email.provider === "inherit") {
      const inherited = this.inherited();
      if (!inherited) return null;
      ({ provider, secret } = inherited);
      from ??= inherited.from;
    } else {
      provider = email.provider;
      const sealed = provider === "resend" ? email.resendKey : email.smtpUrl;
      secret = sealed ? this.box.open(sealed) : null;
    }
    if (!secret) return null;
    if (!from && provider === "smtp") {
      try {
        from = smtpOptions(secret).auth?.user ?? null;
      } catch {
        return null;
      }
    }
    if (!from) return null;
    if (this.deps.transport) return { transport: this.deps.transport(provider), from };
    if (provider === "resend") return { transport: resendTransport(secret, this.deps.fetchImpl), from };
    const url = secret;
    let made: Promise<MailTransport> | undefined;
    return {
      from,
      transport: {
        async sendMail(message: MailMessage) {
          made ??= import("nodemailer").then(({ createTransport }) => createTransport(smtpOptions(url)) as unknown as MailTransport);
          return (await made).sendMail(message);
        },
      },
    };
  }

  private telegram(): TelegramApi | null {
    const sealed = this.data.telegram.token;
    const token = sealed ? this.box.open(sealed) : null;
    return token ? new TelegramApi(token, this.deps.fetchImpl) : null;
  }

  private evolution(): EvolutionApi | null {
    const { serverUrl, apiKey, instance } = this.data.whatsapp;
    const key = apiKey ? this.box.open(apiKey) : null;
    return serverUrl && key && instance ? new EvolutionApi(serverUrl, key, instance, this.deps.fetchImpl) : null;
  }

  private ready(channel: ChannelId): boolean {
    if (channel === "push") return true;
    if (channel === "telegram") return this.telegram() !== null;
    if (channel === "whatsapp") return this.evolution() !== null;
    return this.mailer() !== null;
  }

  state(): ChannelsState {
    const email = this.data.email;
    return {
      email: {
        provider: email.provider, from: email.from, hasResendKey: email.resendKey !== null, hasSmtpUrl: email.smtpUrl !== null,
        inheritsFrom: this.inherited()?.provider ?? null, ready: this.mailer() !== null,
      },
      telegram: {
        hasToken: this.data.telegram.token !== null, botUsername: this.data.telegram.botUsername,
        ownerLinked: this.data.telegram.ownerChat !== null, problem: this.data.telegram.token ? this.telegramProblem : null,
      },
      whatsapp: {
        serverUrl: this.data.whatsapp.serverUrl, instance: this.data.whatsapp.instance, hasApiKey: this.data.whatsapp.apiKey !== null,
        managerUrl: this.data.whatsapp.managerUrl ?? DEFAULT_MANAGER_URL, ownerNumber: this.data.whatsapp.ownerNumber,
        connection: this.whatsappConnection, webhook: this.data.whatsapp.webhook, problem: this.whatsappProblem,
      },
      ownerEmail: this.data.ownerEmail,
      defaults: [...this.data.defaults],
      botsChoose: this.data.botsChoose,
      contacts: this.data.contacts.map((contact) => ({ ...contact })),
      pending: this.data.pending.map((pending) => ({ ...pending })),
    };
  }

  update(patch: ChannelSettingsPatch): ChannelsState {
    const next = structuredClone(this.data);
    if (patch.email) {
      const { provider, resendKey, smtpUrl, from } = patch.email;
      if (provider !== undefined) next.email.provider = provider as EmailProvider;
      if (typeof resendKey === "string" && resendKey.trim()) next.email.resendKey = this.box.seal(resendKey.trim());
      if (typeof smtpUrl === "string" && smtpUrl.trim()) {
        try {
          smtpOptions(smtpUrl.trim());
        } catch (error) {
          throw new ChannelsError(error instanceof Error ? error.message : "That SMTP address cannot be read.", 400);
        }
        next.email.smtpUrl = this.box.seal(smtpUrl.trim());
      }
      if (from !== undefined) {
        const clean = from?.trim() || null;
        if (clean && !/@/.test(clean)) throw new ChannelsError("The sender must contain an email address.", 400);
        next.email.from = clean;
      }
    }
    if (patch.ownerEmail !== undefined) next.ownerEmail = cleanEmail(patch.ownerEmail);
    if (patch.defaults !== undefined) next.defaults = [...new Set(patch.defaults)];
    if (patch.botsChoose !== undefined) next.botsChoose = patch.botsChoose;
    this.data = next;
    this.persist();
    return this.state();
  }

  saveContact(input: { id?: string; name: unknown; email?: unknown; whatsapp?: unknown; canCommand?: unknown; sendFreely?: unknown }): ChannelContact {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > 80) throw new ChannelsError("A contact needs a name of up to 80 characters.", 400);
    const email = cleanEmail(input.email);
    const others = this.data.contacts.filter((contact) => contact.id !== input.id);
    if (others.some((contact) => contact.name.toLowerCase() === name.toLowerCase())) throw new ChannelsError("Another contact has that name.", 409);
    if (email && others.some((contact) => contact.email === email)) throw new ChannelsError("Another contact has that email.", 409);
    const whatsapp = cleanNumber(input.whatsapp);
    if (typeof input.whatsapp === "string" && input.whatsapp.trim() && !whatsapp) throw new ChannelsError("A WhatsApp number has 8 to 15 digits, with the country code.", 400);
    if (whatsapp && others.some((contact) => contact.whatsapp && sameNumber(contact.whatsapp, whatsapp))) throw new ChannelsError("Another contact has that WhatsApp number.", 409);
    const existing = input.id ? this.data.contacts.find((contact) => contact.id === input.id) : undefined;
    if (input.id && !existing) throw new ChannelsError("No such contact.", 404);
    if (!existing && this.data.contacts.length >= MAX_CONTACTS) throw new ChannelsError(`There are already ${MAX_CONTACTS} contacts.`, 409);
    const contact: ChannelContact = {
      id: existing?.id ?? randomUUID(), name, email, telegram: existing?.telegram ?? null, whatsapp,
      canCommand: input.canCommand === true, sendFreely: input.sendFreely === true,
    };
    this.data.contacts = existing ? this.data.contacts.map((one) => (one.id === contact.id ? contact : one)) : [...this.data.contacts, contact];
    this.persist();
    return contact;
  }

  removeContact(id: string): boolean {
    if (!this.data.contacts.some((contact) => contact.id === id)) return false;
    this.data.contacts = this.data.contacts.filter((contact) => contact.id !== id);
    this.data.pending = this.data.pending.filter((pending) => pending.contactId !== id);
    this.data.links = this.data.links.filter((link) => link.contactId !== id);
    this.persist();
    return true;
  }

  logEntries(limit = 100): ChannelLogEntry[] {
    const rows = this.db.prepare("SELECT * FROM channel_log ORDER BY at DESC, rowid DESC LIMIT ?").all(Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id), at: Number(row.at), direction: row.direction as "out" | "in", channel: row.channel as ChannelId,
      recipient: String(row.recipient), botName: row.bot_name === null ? null : String(row.bot_name),
      subject: row.subject === null ? null : String(row.subject), preview: String(row.preview),
      status: row.status as ChannelLogEntry["status"], detail: row.detail === null ? null : String(row.detail),
    }));
  }

  private record(entry: Omit<ChannelLogEntry, "id" | "at">): void {
    this.db.prepare("INSERT INTO channel_log (id, at, direction, channel, recipient, bot_name, subject, preview, status, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), this.now(), entry.direction, entry.channel, entry.recipient, entry.botName, entry.subject, entry.preview, entry.status, entry.detail);
    this.db.prepare("DELETE FROM channel_log WHERE rowid NOT IN (SELECT rowid FROM channel_log ORDER BY at DESC, rowid DESC LIMIT ?)").run(LOG_KEEP);
  }

  private async mail(to: string, subject: string, text: string): Promise<void> {
    const mailer = this.mailer();
    if (!mailer) throw new ChannelsError("Email is not set up: add a sender in Settings → Channels.", 409);
    await mailer.transport.sendMail({ from: mailer.from, to, subject, text });
  }

  private channelsFor(asked: unknown): ChannelId[] {
    const wanted = Array.isArray(asked) && this.data.botsChoose
      ? asked.filter((one): one is ChannelId => (CHANNEL_IDS as readonly string[]).includes(String(one)))
      : [];
    const chosen = wanted.length ? wanted : this.data.defaults.length ? this.data.defaults : ["push" as const];
    return [...new Set(chosen)];
  }

  /** A notice for the person themself, through the channels the bot chose (when bots may) or the defaults. Never asks. */
  async notify(sender: Sender, input: { message: unknown; title?: unknown; channels?: unknown }): Promise<string> {
    const message = typeof input.message === "string" ? scrubHeldSecrets(input.message.trim()) : "";
    if (!message) throw new ChannelsError("notify needs message.", 400);
    if (message.length > MESSAGE_MAX) throw new ChannelsError(`notify takes up to ${MESSAGE_MAX} characters.`, 400);
    const title = typeof input.title === "string" && input.title.trim() ? oneLine(scrubHeldSecrets(input.title), SUBJECT_MAX) : sender.botName;
    const results: string[] = [];
    for (const channel of this.channelsFor(input.channels)) {
      if (channel === "push") {
        this.deps.pushNotice({ botId: sender.botId, botName: sender.botName, threadId: sender.threadId, title, body: message });
        this.record({ direction: "out", channel, recipient: "you", botName: sender.botName, subject: title, preview: oneLine(message, PREVIEW), status: "sent", detail: null });
        results.push("in the app");
        continue;
      }
      if (channel === "telegram") {
        results.push(await this.notifyTelegram(sender, title, message));
        continue;
      }
      if (channel === "whatsapp") {
        results.push(await this.notifyWhatsApp(sender, title, message));
        continue;
      }
      const to = this.data.ownerEmail;
      if (!to) {
        results.push("not by email: the person has no email for notices in Settings → Channels");
        continue;
      }
      try {
        await this.mail(to, title, message);
        this.record({ direction: "out", channel, recipient: to, botName: sender.botName, subject: title, preview: oneLine(message, PREVIEW), status: "sent", detail: null });
        results.push("by email");
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.record({ direction: "out", channel, recipient: to, botName: sender.botName, subject: title, preview: oneLine(message, PREVIEW), status: "failed", detail });
        results.push(`not by email (${detail})`);
      }
    }
    return `Notice sent: ${results.join("; ")}.`;
  }

  private async notifyTelegram(sender: Sender, title: string, message: string): Promise<string> {
    const api = this.telegram();
    const chat = this.data.telegram.ownerChat;
    if (!api || !chat) return "not on Telegram: the person has not linked their Telegram in Settings → Channels";
    const text = title === sender.botName ? `${title}: ${message}` : `${title}\n\n${message}`;
    try {
      await api.send(chat, text);
      this.record({ direction: "out", channel: "telegram", recipient: "you", botName: sender.botName, subject: title, preview: oneLine(message, PREVIEW), status: "sent", detail: null });
      return "on Telegram";
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.record({ direction: "out", channel: "telegram", recipient: "you", botName: sender.botName, subject: title, preview: oneLine(message, PREVIEW), status: "failed", detail });
      return `not on Telegram (${detail})`;
    }
  }

  private async notifyWhatsApp(sender: Sender, title: string, message: string): Promise<string> {
    const api = this.evolution();
    const number = this.data.whatsapp.ownerNumber;
    if (!api || !number) return "not on WhatsApp: the person has not set up WhatsApp with their number in Settings → Channels";
    const text = title === sender.botName ? `*${title}*: ${message}` : `*${title}*\n\n${message}`;
    try {
      await api.send(number, text);
      this.record({ direction: "out", channel: "whatsapp", recipient: "you", botName: sender.botName, subject: title, preview: oneLine(message, PREVIEW), status: "sent", detail: null });
      return "on WhatsApp";
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.record({ direction: "out", channel: "whatsapp", recipient: "you", botName: sender.botName, subject: title, preview: oneLine(message, PREVIEW), status: "failed", detail });
      return `not on WhatsApp (${detail})`;
    }
  }

  private contactFor(to: unknown): ChannelContact {
    const wanted = typeof to === "string" ? to.trim().toLowerCase() : "";
    if (!wanted) throw new ChannelsError("send needs to: a contact's name or email from Settings → Channels.", 400);
    const contact = this.data.contacts.find((one) => one.name.toLowerCase() === wanted || one.email === wanted);
    if (!contact) {
      const names = this.data.contacts.slice(0, 20).map((one) => one.name).join(", ");
      throw new ChannelsError(`No contact is called ${JSON.stringify(oneLine(String(to), 80))}. Contacts: ${names || "none yet; the person adds them in Settings → Channels"}.`, 404);
    }
    return contact;
  }

  private channelForContact(contact: ChannelContact, asked: unknown): ChannelId {
    const reachable: ChannelId[] = [
      ...(contact.email ? ["email" as const] : []), ...(contact.whatsapp ? ["whatsapp" as const] : []), ...(contact.telegram ? ["telegram" as const] : []),
    ];
    const wanted = this.data.botsChoose && typeof asked === "string" ? asked : null;
    const channel = wanted && (reachable as string[]).includes(wanted) ? (wanted as ChannelId) : reachable[0];
    if (!channel) throw new ChannelsError(`${contact.name} has no address on a channel that can carry messages yet.`, 409);
    if (!this.ready(channel)) throw new ChannelsError(`The ${channel} channel is not set up: the person sets it up in Settings → Channels.`, 409);
    return channel;
  }

  private async deliver(pending: Omit<PendingSend, "id" | "at">): Promise<void> {
    const contact = this.data.contacts.find((one) => one.id === pending.contactId);
    if (pending.channel === "telegram") return this.deliverTelegram(pending, contact);
    if (pending.channel === "whatsapp") return this.deliverWhatsApp(pending, contact);
    if (!contact?.email) throw new ChannelsError("That contact has no email any more.", 409);
    const subject = pending.subject ?? `A message from ${pending.botName}`;
    try {
      await this.mail(contact.email, subject, pending.message);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.record({ direction: "out", channel: pending.channel, recipient: contact.email, botName: pending.botName, subject, preview: oneLine(pending.message, PREVIEW), status: "failed", detail });
      throw error instanceof ChannelsError ? error : new ChannelsError(`It could not be sent: ${detail}`, 502);
    }
    this.record({ direction: "out", channel: pending.channel, recipient: contact.email, botName: pending.botName, subject, preview: oneLine(pending.message, PREVIEW), status: "sent", detail: null });
  }

  private async deliverTelegram(pending: Omit<PendingSend, "id" | "at">, contact: ChannelContact | undefined): Promise<void> {
    const api = this.telegram();
    if (!contact?.telegram) throw new ChannelsError("That contact has no Telegram linked any more.", 409);
    if (!api) throw new ChannelsError("Telegram is not set up: the person adds the bot's token in Settings → Channels.", 409);
    const text = pending.subject ? `${pending.subject}\n\n${pending.message}` : pending.message;
    try {
      await api.send(contact.telegram, text);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.record({ direction: "out", channel: "telegram", recipient: contact.name, botName: pending.botName, subject: pending.subject, preview: oneLine(pending.message, PREVIEW), status: "failed", detail });
      throw new ChannelsError(`It could not be sent: ${detail}`, 502);
    }
    this.record({ direction: "out", channel: "telegram", recipient: contact.name, botName: pending.botName, subject: pending.subject, preview: oneLine(pending.message, PREVIEW), status: "sent", detail: null });
  }

  private async deliverWhatsApp(pending: Omit<PendingSend, "id" | "at">, contact: ChannelContact | undefined): Promise<void> {
    const api = this.evolution();
    if (!contact?.whatsapp) throw new ChannelsError("That contact has no WhatsApp number any more.", 409);
    if (!api) throw new ChannelsError("WhatsApp is not set up: the person adds the Evolution server in Settings → Channels.", 409);
    const text = pending.subject ? `*${pending.subject}*\n\n${pending.message}` : pending.message;
    try {
      await api.send(contact.whatsapp, text);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.record({ direction: "out", channel: "whatsapp", recipient: contact.name, botName: pending.botName, subject: pending.subject, preview: oneLine(pending.message, PREVIEW), status: "failed", detail });
      throw new ChannelsError(`It could not be sent: ${detail}`, 502);
    }
    this.record({ direction: "out", channel: "whatsapp", recipient: contact.name, botName: pending.botName, subject: pending.subject, preview: oneLine(pending.message, PREVIEW), status: "sent", detail: null });
  }

  /** A message for one of the person's contacts. It goes at once to a contact the person lets bots send to freely;
   * anything else waits for the person's approval, and the person is told. */
  async send(sender: Sender, input: { to: unknown; message: unknown; subject?: unknown; channel?: unknown }): Promise<string> {
    const message = typeof input.message === "string" ? scrubHeldSecrets(input.message.trim()) : "";
    if (!message) throw new ChannelsError("send needs message.", 400);
    if (message.length > MESSAGE_MAX) throw new ChannelsError(`send takes up to ${MESSAGE_MAX} characters.`, 400);
    const contact = this.contactFor(input.to);
    const channel = this.channelForContact(contact, input.channel);
    const subject = typeof input.subject === "string" && input.subject.trim() ? oneLine(scrubHeldSecrets(input.subject), SUBJECT_MAX) : null;
    const item = { botId: sender.botId, botName: sender.botName, threadId: sender.threadId, contactId: contact.id, contactName: contact.name, channel, subject, message };
    if (contact.sendFreely) {
      await this.deliver(item);
      return `Sent to ${contact.name} by ${channel}.`;
    }
    if (this.data.pending.length >= MAX_PENDING) throw new ChannelsError("Too many sends are already waiting for the person's approval.", 429);
    const pending: PendingSend = { id: randomUUID(), at: this.now(), ...item };
    this.data.pending = [...this.data.pending, pending];
    this.persist();
    this.record({ direction: "out", channel, recipient: channel === "email" ? contact.email ?? contact.name : contact.name, botName: sender.botName, subject, preview: oneLine(message, PREVIEW), status: "pending", detail: null });
    this.deps.pushNotice({
      botId: sender.botId, botName: sender.botName, threadId: sender.threadId,
      title: serverLine(this.deps.language?.(), "server.channels.wantsToMessage", { bot: sender.botName, contact: contact.name }),
      body: `${oneLine(message, PREVIEW)}\n\n${serverLine(this.deps.language?.(), "server.channels.approveIn")}`,
    });
    return `Waiting for the person's approval: it goes to ${contact.name} once they approve it in Settings → Channels. Do not send it another way.`;
  }

  async decide(id: string, approve: boolean): Promise<PendingSend> {
    const pending = this.data.pending.find((one) => one.id === id);
    if (!pending) throw new ChannelsError("That send is no longer waiting.", 404);
    this.data.pending = this.data.pending.filter((one) => one.id !== id);
    this.persist();
    if (!approve) {
      this.record({ direction: "out", channel: pending.channel, recipient: pending.contactName, botName: pending.botName, subject: pending.subject, preview: oneLine(pending.message, PREVIEW), status: "rejected", detail: null });
      return pending;
    }
    try {
      await this.deliver(pending);
    } catch (error) {
      this.data.pending = [...this.data.pending, pending];
      this.persist();
      throw error;
    }
    return pending;
  }

  /** A test message to the person's own email, from the settings page. */
  async testEmail(): Promise<void> {
    const to = this.data.ownerEmail;
    if (!to) throw new ChannelsError("Add your email for notices first.", 409);
    try {
      await this.mail(to, "ArkenBot: test message", "This is a test from Settings → Channels. Email notices work.");
      this.record({ direction: "out", channel: "email", recipient: to, botName: null, subject: "ArkenBot: test message", preview: "Test message", status: "sent", detail: null });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.record({ direction: "out", channel: "email", recipient: to, botName: null, subject: "ArkenBot: test message", preview: "Test message", status: "failed", detail });
      throw error instanceof ChannelsError ? error : new ChannelsError(`It could not be sent: ${detail}`, 502);
    }
  }

  /** Saves a BotFather token once Telegram confirms it is a bot's, or with null forgets it and every linked chat. */
  async setTelegramToken(token: string | null): Promise<ChannelsState> {
    if (token === null) {
      this.stopPolling();
      this.data.telegram = { token: null, botUsername: null, ownerChat: null, offset: 0 };
      this.data.contacts = this.data.contacts.map((contact) => ({ ...contact, telegram: null }));
      this.data.links = this.data.links.filter((link) => link.channel !== "telegram");
      this.data.threads = Object.fromEntries(Object.entries(this.data.threads).filter(([key]) => !key.startsWith("telegram:")));
      this.persist();
      return this.state();
    }
    const clean = token.trim();
    if (!/^\d+:[\w-]{20,}$/.test(clean)) throw new ChannelsError("That is not a Telegram bot token: BotFather gives one like 123456:ABC-DEF…", 400);
    let username: string;
    try {
      username = await new TelegramApi(clean, this.deps.fetchImpl).username();
    } catch (error) {
      throw new ChannelsError(`Telegram refused that token: ${error instanceof Error ? error.message : String(error)}`, 400);
    }
    this.data.telegram = { ...this.data.telegram, token: this.box.seal(clean), botUsername: username, offset: 0 };
    this.telegramProblem = null;
    this.persist();
    this.startPolling();
    return this.state();
  }

  /** A one-time link that ties the Telegram chat that opens it to the person (contactId null) or to a contact. */
  link(contactId: string | null): ChannelLink {
    const username = this.data.telegram.botUsername;
    if (!this.data.telegram.token || !username) throw new ChannelsError("Add the Telegram bot's token first.", 409);
    if (contactId !== null && !this.data.contacts.some((contact) => contact.id === contactId)) throw new ChannelsError("No such contact.", 404);
    const now = this.now();
    const code = randomBytes(12).toString("base64url");
    const expiresAt = now + LINK_MS;
    const kept = this.data.links.filter((link) => link.expiresAt > now && link.contactId !== contactId);
    this.data.links = [...kept.slice(-(MAX_LINKS - 1)), { code, channel: "telegram", contactId, expiresAt }];
    this.persist();
    return { url: `https://t.me/${username}?start=${code}`, expiresAt };
  }

  unlink(contactId: string | null): ChannelsState {
    if (contactId === null) {
      const chat = this.data.telegram.ownerChat;
      this.data.telegram = { ...this.data.telegram, ownerChat: null };
      if (chat) delete this.data.threads[`telegram:${chat}`];
    } else {
      const contact = this.data.contacts.find((one) => one.id === contactId);
      if (!contact) throw new ChannelsError("No such contact.", 404);
      if (contact.telegram) delete this.data.threads[`telegram:${contact.telegram}`];
      this.data.contacts = this.data.contacts.map((one) => (one.id === contactId ? { ...one, telegram: null } : one));
    }
    this.persist();
    return this.state();
  }

  threadFor(key: string): string | undefined {
    return this.data.threads[key];
  }

  setThread(key: string, threadId: string): void {
    this.data.threads = { ...this.data.threads, [key]: threadId };
    this.persist();
  }

  keyOfThread(threadId: string): string | undefined {
    return Object.entries(this.data.threads).find(([, id]) => id === threadId)?.[0];
  }

  /** Sends text to the person's own WhatsApp number; false when WhatsApp or the number is not set up, or the send failed. */
  async tellOwnerOnWhatsApp(text: string, botName: string | null): Promise<boolean> {
    const owner = this.data.whatsapp.ownerNumber;
    return Boolean(owner) && this.reply(`whatsapp:${owner}`, text, botName);
  }

  /** Writes to a chat a message came in on: the main bot's answer, or the server's own line. True once it was sent. */
  async reply(key: string, text: string, botName: string | null = null): Promise<boolean> {
    const [channel, address] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    if (!address || !text.trim()) return false;
    let send: ((text: string) => Promise<void>) | null = null;
    let who = address;
    if (channel === "telegram") {
      const api = this.telegram();
      send = api && ((value) => api.send(address, value));
      who = address === this.data.telegram.ownerChat ? "you" : this.data.contacts.find((one) => one.telegram === address)?.name ?? address;
    } else if (channel === "whatsapp") {
      const api = this.evolution();
      send = api && ((value) => api.send(address, value));
      const owner = this.data.whatsapp.ownerNumber;
      who = owner && sameNumber(owner, address) ? "you" : this.data.contacts.find((one) => one.whatsapp && sameNumber(one.whatsapp, address))?.name ?? address;
    }
    if (!send) return false;
    const logged = { direction: "out" as const, channel: channel as ChatChannel, recipient: who, botName, subject: null, preview: oneLine(text, PREVIEW) };
    try {
      await send(text);
      this.record({ ...logged, status: "sent", detail: null });
      return true;
    } catch (error) {
      this.record({ ...logged, status: "failed", detail: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  startPolling(): void {
    this.stopPolling();
    if (!this.data.telegram.token) return;
    const controller = new AbortController();
    this.polling = controller;
    void this.pollLoop(controller.signal);
  }

  stopPolling(): void {
    this.polling?.abort();
    this.polling = null;
  }

  private async pollLoop(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const api = this.telegram();
      if (!api) return;
      try {
        const { next, texts } = await api.updates(this.data.telegram.offset, signal);
        this.telegramProblem = null;
        if (next !== this.data.telegram.offset) {
          this.data.telegram = { ...this.data.telegram, offset: next };
          this.persist();
        }
        for (const text of texts) await this.receiveTelegram(api, text);
      } catch (error) {
        if (signal.aborted) return;
        this.telegramProblem = error instanceof Error ? error.message : String(error);
        this.log(`[channels] Telegram: ${this.telegramProblem}`);
        await new Promise((resolve) => setTimeout(resolve, this.deps.retryMs ?? 15_000));
      }
    }
  }

  private async receiveTelegram(api: TelegramApi, message: TelegramText): Promise<void> {
    const language = this.deps.language?.();
    const started = /^\/start(?:\s+(\S+))?$/.exec(message.text);
    if (started) {
      await api.send(message.chatId, this.claimLink(message.chatId, started[1]) ?? serverLine(language, "server.channels.telegram.unknown"));
      return;
    }
    const owner = message.chatId === this.data.telegram.ownerChat;
    const contact = owner ? null : this.data.contacts.find((one) => one.telegram === message.chatId) ?? null;
    void api.typing(message.chatId);
    await this.receiveChat("telegram", message.chatId, message.name, message.text, owner, contact, (text) => api.send(message.chatId, text));
  }

  /** A message on a chat channel: the person's or a contact's goes on to the main bot; a stranger gets one line an hour. */
  private async receiveChat(channel: ChatChannel, address: string, name: string, text: string, owner: boolean, contact: ChannelContact | null,
    answer: (text: string) => Promise<void>): Promise<void> {
    const language = this.deps.language?.();
    const from = owner ? "you" : contact?.name ?? `${name} (${address})`;
    this.record({ direction: "in", channel, recipient: from, botName: null, subject: null, preview: oneLine(text, PREVIEW), status: "sent", detail: null });
    if (!owner && !contact) {
      const quietUntil = this.strangers.get(`${channel}:${address}`) ?? 0;
      if (quietUntil <= this.now()) {
        this.strangers.set(`${channel}:${address}`, this.now() + STRANGER_QUIET_MS);
        await answer(serverLine(language, "server.channels.telegram.unknown")).catch(() => undefined);
      }
      return;
    }
    if (!this.deps.inbound) return;
    try {
      await this.deps.inbound({ key: `${channel}:${address}`, channel, name: owner ? name : contact!.name, contact, text: text.slice(0, MESSAGE_MAX) });
    } catch (error) {
      this.log(`[channels] a ${channel} message could not reach the main bot: ${error instanceof Error ? error.message : String(error)}`);
      await answer(serverLine(language, "server.channels.telegram.notDelivered")).catch(() => undefined);
    }
  }

  /** Saves the Evolution API settings, checks them, and tells Evolution where to post incoming messages. With null,
   * forgets them. */
  async setWhatsApp(patch: NonNullable<ChannelSettingsPatch["whatsapp"]> | null): Promise<ChannelsState> {
    if (patch === null) {
      this.data.whatsapp = emptyWhatsApp();
      this.data.threads = Object.fromEntries(Object.entries(this.data.threads).filter(([key]) => !key.startsWith("whatsapp:")));
      this.whatsappConnection = null;
      this.whatsappProblem = null;
      this.persist();
      return this.state();
    }
    const next = { ...this.data.whatsapp };
    try {
      if (typeof patch.serverUrl === "string" && patch.serverUrl.trim()) next.serverUrl = cleanServerUrl(patch.serverUrl);
    } catch (error) {
      throw new ChannelsError(error instanceof Error ? error.message : String(error), 400);
    }
    if (typeof patch.apiKey === "string" && patch.apiKey.trim()) next.apiKey = this.box.seal(patch.apiKey.trim());
    if (typeof patch.instance === "string" && patch.instance.trim()) next.instance = patch.instance.trim().slice(0, 100);
    if (patch.managerUrl !== undefined) {
      const url = patch.managerUrl?.trim() || null;
      if (url && !/^https:\/\/\S+$/.test(url)) throw new ChannelsError("The manager link must start with https://.", 400);
      next.managerUrl = url;
    }
    if (patch.ownerNumber !== undefined) {
      const number = cleanNumber(patch.ownerNumber);
      if (patch.ownerNumber && !number) throw new ChannelsError("A WhatsApp number has 8 to 15 digits, with the country code.", 400);
      next.ownerNumber = number;
    }
    const changedServer = next.serverUrl !== this.data.whatsapp.serverUrl || next.apiKey !== this.data.whatsapp.apiKey || next.instance !== this.data.whatsapp.instance;
    if (changedServer) next.webhook = false;
    this.data.whatsapp = next;
    this.persist();
    if (changedServer || !next.webhook) await this.checkWhatsApp();
    return this.state();
  }

  /** Asks Evolution whether a phone is connected, and points its webhook here when that is not done yet. */
  async checkWhatsApp(): Promise<ChannelsState> {
    const api = this.evolution();
    if (!api) return this.state();
    try {
      this.whatsappConnection = await api.state();
      this.whatsappProblem = null;
      if (!this.data.whatsapp.webhook) {
        const origin = this.deps.publicUrl?.()?.replace(/\/+$/, "");
        if (!origin?.startsWith("https://")) {
          this.whatsappProblem = "This server has no public https address, so WhatsApp messages cannot come in yet.";
        } else {
          await api.watch(`${origin}${WHATSAPP_HOOK_PREFIX}${this.data.whatsapp.hookSecret}`);
          this.data.whatsapp = { ...this.data.whatsapp, webhook: true };
          this.persist();
        }
      }
    } catch (error) {
      this.whatsappConnection = null;
      this.whatsappProblem = error instanceof EvolutionError || error instanceof Error ? error.message : String(error);
    }
    return this.state();
  }

  /** One delivery from Evolution's webhook. False when the secret is wrong, so the caller answers 404. */
  async receiveWhatsApp(secret: string, body: unknown): Promise<boolean> {
    const expected = Buffer.from(this.data.whatsapp.hookSecret);
    const given = Buffer.from(secret);
    if (!this.data.whatsapp.instance || expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
    const api = this.evolution();
    if (!api) return true;
    for (const message of readWebhook(body, this.data.whatsapp.instance)) {
      const ownerNumber = this.data.whatsapp.ownerNumber;
      const owner = Boolean(ownerNumber && sameNumber(ownerNumber, message.number));
      const contact = owner ? null : this.data.contacts.find((one) => one.whatsapp && sameNumber(one.whatsapp, message.number)) ?? null;
      const address = owner ? ownerNumber! : contact?.whatsapp ?? message.number;
      const answer = (text: string) => api.send(address, text);
      const text = "text" in message ? message.text : owner || contact ? await this.hear(api, message.voiceId, owner) : { line: "server.channels.voice.unheard" as const };
      if (typeof text !== "string" && (owner || contact)) {
        await answer(serverLine(this.deps.language?.(), text.line)).catch(() => undefined);
        continue;
      }
      await this.receiveChat("whatsapp", address, message.name, typeof text === "string" ? text : "🎤", owner, contact, answer);
    }
    return true;
  }

  /** A voice note's words, marked as heard; or the line telling the sender why it was not. */
  private async hear(api: EvolutionApi, voiceId: string, owner: boolean): Promise<string | { line: "server.channels.voice.unheard" | "server.channels.voice.noTranscriber" }> {
    const transcribe = this.deps.transcriber?.() ?? null;
    if (!transcribe) return { line: owner ? "server.channels.voice.noTranscriber" : "server.channels.voice.unheard" };
    try {
      const { audio, mimetype } = await api.media(voiceId);
      const words = await transcribe(audio, mimetype);
      return words ? `[voice message, transcribed] ${words}` : { line: "server.channels.voice.unheard" };
    } catch (error) {
      this.log(`[channels] a WhatsApp voice note could not be transcribed: ${error instanceof Error ? error.message : String(error)}`);
      return { line: "server.channels.voice.unheard" };
    }
  }

  /** The line to answer a /start with, or null when its code is unknown or expired. */
  private claimLink(chatId: string, code: string | undefined): string | null {
    const link = code ? this.data.links.find((one) => one.code === code && one.expiresAt > this.now()) : undefined;
    if (!link) return null;
    const language = this.deps.language?.();
    this.data.links = this.data.links.filter((one) => one !== link);
    this.data.contacts = this.data.contacts.map((one) => (one.telegram === chatId ? { ...one, telegram: null } : one));
    if (link.contactId === null) {
      this.data.telegram = { ...this.data.telegram, ownerChat: chatId };
      this.persist();
      return serverLine(language, "server.channels.telegram.linkedYou");
    }
    if (this.data.telegram.ownerChat === chatId) this.data.telegram = { ...this.data.telegram, ownerChat: null };
    const contact = this.data.contacts.find((one) => one.id === link.contactId);
    if (!contact) {
      this.persist();
      return null;
    }
    this.data.contacts = this.data.contacts.map((one) => (one.id === contact.id ? { ...one, telegram: chatId } : one));
    this.persist();
    return serverLine(language, "server.channels.telegram.linkedContact", { name: contact.name });
  }
}
