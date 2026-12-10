// Closed-app alerts for browsers and installed web apps. A signed-in browser registers the subscription its push
// service gave it; when a notification would reach that session and it holds no live event stream, this sends it
// through the push service, encrypted to that browser alone (web-push-crypto.ts). No key pair is made until a browser
// asks for one, and nothing is sent until one subscribes.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

import { plainPreviewText } from "../shared/plain-preview.ts";
import { webPushEndpoint, type WebPushAnswer, type WebPushMessage, type WebPushSubscribeBody } from "../shared/web-push.ts";
import { writeFileAtomic } from "./atomic.ts";
import { encryptWebPush, generateVapidKeys, validVapidKeys, vapidAuthorization, type VapidKeys } from "./web-push-crypto.ts";

export const WEB_PUSH_FILE = "web-push.json";
export const WEB_PUSH_KEY = /^session:[\w-]{1,128}$/;
export const MAX_WEB_PUSH_SUBSCRIPTIONS = 50;
/** One push per browser, kind and conversation in this window. */
export const WEB_PUSH_COALESCE_MS = 10_000;
/** How long a push service keeps a message for a browser that is offline. */
export const WEB_PUSH_TTL_S = 10 * 60;
const BODY_MAX = 600;
const TITLE_MAX = 120;
const REQUEST_TIMEOUT_MS = 10_000;
/** Kinds a person is waiting to answer: the push service is asked to deliver them at once. */
const URGENT_KINDS = new Set(["approval", "question", "sign-in", "secret"]);

const b64uBytes = (length: number) => z.string().regex(/^[\w-]+$/).refine((value) => Buffer.from(value, "base64url").length === length);

export const webPushSubscribeSchema = z.object({
  endpoint: z.string().max(2_048).refine((value) => webPushEndpoint(value) !== null),
  keys: z.object({ p256dh: b64uBytes(65), auth: b64uBytes(16) }).strict(),
  finished: z.boolean(),
  reports: z.boolean(),
}).strict() satisfies z.ZodType<WebPushSubscribeBody>;

const storedSubscription = webPushSubscribeSchema.extend({ key: z.string().regex(WEB_PUSH_KEY), createdAt: z.number() });
type StoredSubscription = z.infer<typeof storedSubscription>;
const storedFile = z.object({
  version: z.literal(1),
  vapid: z.object({ publicKey: z.string(), privateKey: z.string() }).nullable(),
  subscriptions: z.array(storedSubscription).max(MAX_WEB_PUSH_SUBSCRIPTIONS),
});

export interface WebPushOptions {
  dataDir: string;
  /** Whether this session holds a live event stream right now: its page shows the notification itself. */
  live: (key: string) => boolean;
  /** The VAPID contact a push service may use about this server: an https: or mailto: address. */
  subject: () => string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
}

interface Notice {
  kind: string;
  botId: string;
  threadId: string;
  title: string;
  body: string;
  routine: boolean;
}

function noticeOf(value: unknown): Notice | null {
  if (!value || typeof value !== "object") return null;
  const { kind, botId, threadId, title, body, routine } = value as Record<string, unknown>;
  if (typeof kind !== "string" || typeof botId !== "string" || typeof threadId !== "string" || typeof title !== "string") return null;
  return { kind, botId, threadId, title, body: typeof body === "string" ? body : "", routine: Boolean(routine) };
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function webPushMessage(notice: Notice): WebPushMessage {
  return {
    title: clip(notice.title, TITLE_MAX),
    body: clip(plainPreviewText(notice.body), BODY_MAX),
    tag: notice.kind === "spend" ? "openarkenbot:spend" : `openarkenbot:${notice.botId}`,
    botId: notice.botId,
    threadId: notice.threadId,
  };
}

export type WebPushOutcome = "sent" | "gone" | "failed";

export class WebPush {
  private readonly file: string;
  private readonly now: () => number;
  private readonly fetchImpl: typeof fetch;
  private readonly log: (line: string) => void;
  private readonly options: WebPushOptions;
  private vapid: VapidKeys | null = null;
  private subscriptions: StoredSubscription[] = [];
  private readonly lastBySlot = new Map<string, number>();
  private readonly inFlight = new Set<Promise<unknown>>();

  constructor(options: WebPushOptions) {
    this.options = options;
    this.file = join(options.dataDir, WEB_PUSH_FILE);
    this.now = options.now ?? Date.now;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.log = options.log ?? ((line) => console.log(line));
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      return;
    }
    const parsed = storedFile.safeParse(raw);
    if (!parsed.success || (parsed.data.vapid && !validVapidKeys(parsed.data.vapid))) {
      this.log("[web-push] the saved browser subscriptions could not be read; browsers subscribe again from Settings");
      return;
    }
    this.vapid = parsed.data.vapid;
    this.subscriptions = this.vapid ? parsed.data.subscriptions : [];
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file, `${JSON.stringify({ version: 1, vapid: this.vapid, subscriptions: this.subscriptions }, null, 2)}\n`, { mode: 0o600 });
  }

  private keys(): VapidKeys {
    if (!this.vapid) {
      this.vapid = generateVapidKeys();
      this.persist();
    }
    return this.vapid;
  }

  answer(key: string): WebPushAnswer {
    return { publicKey: this.keys().publicKey, endpoint: this.subscriptions.find((entry) => entry.key === key)?.endpoint ?? null };
  }

  /** Replaces this session's subscription. A browser that subscribed under another session moves to this one. */
  subscribe(key: string, body: WebPushSubscribeBody): WebPushAnswer {
    if (!WEB_PUSH_KEY.test(key)) throw new Error("invalid web push session");
    this.keys();
    const kept = this.subscriptions.filter((entry) => entry.key !== key && entry.endpoint !== body.endpoint);
    if (kept.length >= MAX_WEB_PUSH_SUBSCRIPTIONS) throw Object.assign(new Error(`This server already alerts ${MAX_WEB_PUSH_SUBSCRIPTIONS} browsers. Turn alerts off on one you no longer use.`), { status: 409 });
    this.subscriptions = [...kept, { ...body, key, createdAt: this.now() }];
    this.persist();
    return this.answer(key);
  }

  remove(key: string): WebPushAnswer {
    this.forget(key);
    return this.answer(key);
  }

  /** Drops a session's subscription: it signed out, or was revoked. */
  forget(key: string): void {
    if (!this.subscriptions.some((entry) => entry.key === key)) return;
    this.subscriptions = this.subscriptions.filter((entry) => entry.key !== key);
    this.persist();
  }

  count(): number {
    return this.subscriptions.length;
  }

  /** Offers one `notify` frame's notification. `reaches` is the stream's own rule for whether that session may see it. */
  offer(notification: unknown, reaches: (key: string) => boolean): void {
    try {
      if (!this.subscriptions.length) return;
      const notice = noticeOf(notification);
      if (!notice) return;
      const now = this.now();
      for (const subscription of this.subscriptions) {
        if (notice.kind === "done" && !(notice.routine ? subscription.reports : subscription.finished)) continue;
        if (this.options.live(subscription.key) || !reaches(subscription.key)) continue;
        const slot = `${subscription.key}|${notice.kind}|${notice.threadId}`;
        if (now - (this.lastBySlot.get(slot) ?? -Infinity) < WEB_PUSH_COALESCE_MS) continue;
        this.lastBySlot.set(slot, now);
        const sending = this.send(subscription, notice).catch((error) => {
          this.log(`[web-push] could not send: ${error instanceof Error ? error.message : String(error)}`);
          return "failed" as const;
        });
        this.inFlight.add(sending);
        void sending.finally(() => this.inFlight.delete(sending));
      }
    } catch (error) {
      this.log(`[web-push] could not queue a push: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Resolves once every push already offered has been answered. */
  async flush(): Promise<void> {
    while (this.inFlight.size) await Promise.all(this.inFlight);
  }

  private async send(subscription: StoredSubscription, notice: Notice): Promise<WebPushOutcome> {
    const endpoint = webPushEndpoint(subscription.endpoint);
    if (!endpoint) {
      this.forget(subscription.key);
      return "gone";
    }
    const message = webPushMessage(notice);
    const body = encryptWebPush(Buffer.from(JSON.stringify(message)), subscription.keys);
    const response = await this.fetchImpl(endpoint, {
      method: "POST",
      headers: {
        authorization: vapidAuthorization(endpoint.origin, this.options.subject(), this.keys(), this.now()),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(WEB_PUSH_TTL_S),
        urgency: URGENT_KINDS.has(notice.kind) ? "high" : "normal",
        // RFC 8030 section 5.4: a newer message with the same topic replaces one the browser has not fetched yet.
        topic: createHash("sha256").update(`${message.tag}|${notice.threadId}`).digest("base64url").slice(0, 32),
      },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 404 || response.status === 410) {
      this.forget(subscription.key);
      return "gone";
    }
    if (!response.ok) {
      this.log(`[web-push] ${endpoint.hostname} answered ${response.status}`);
      return "failed";
    }
    return "sent";
  }
}
