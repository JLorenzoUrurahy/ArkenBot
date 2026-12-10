// Evolution API v2 (https://doc.evolution-api.com/v2): an instance's apikey header authorizes every call. Incoming
// messages arrive at the webhook set with /webhook/set as "messages.upsert" events. WhatsApp may name a sender by a
// linked-device id (…@lid) instead of a number; Evolution 2.3 then gives the number in key.senderPn or key.remoteJidAlt.
// A voice note arrives as message.audioMessage without its bytes; /chat/getBase64FromMediaMessage returns them by key.id.
export const DEFAULT_MANAGER_URL = "https://evo.hatidefense.com/manager/login";

export class EvolutionError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** A message the main bot can read: its text, or the id of a voice note to fetch and transcribe. */
export type WhatsAppMessage = { number: string; name: string } & ({ text: string } | { voiceId: string });

/** WhatsApp's own limit for a voice note is 16 MB; transcription APIs take up to 25 MB. */
export const VOICE_NOTE_MAX_BYTES = 16 * 1024 * 1024;

type Fetch = typeof fetch;

export function cleanServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new EvolutionError("That is not a web address.", 400);
  }
  const loopback = url.hostname === "127.0.0.1" && url.protocol === "http:";
  if (url.protocol !== "https:" && !loopback) throw new EvolutionError("The Evolution server's address must start with https://.", 400);
  return `${url.origin}${url.pathname.replace(/\/manager(\/.*)?$/, "").replace(/\/+$/, "")}`;
}

/** Digits only, 8 to 15 of them, or null. */
export function cleanNumber(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** Brazilian mobiles are written with a ninth digit that WhatsApp's older numbers leave out. */
export function sameNumber(a: string, b: string): boolean {
  if (a === b) return true;
  const short = (n: string) => (n.length === 13 && n.startsWith("55") && n[4] === "9" ? `${n.slice(0, 4)}${n.slice(5)}` : n);
  return short(a) === short(b);
}

export class EvolutionApi {
  private readonly base: string;
  private readonly key: string;
  private readonly instance: string;
  private readonly fetchImpl: Fetch;

  constructor(base: string, key: string, instance: string, fetchImpl: Fetch = fetch) {
    this.base = base;
    this.key = key;
    this.instance = instance;
    this.fetchImpl = fetchImpl;
  }

  private async call(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}${path}/${encodeURIComponent(this.instance)}`, {
        method, headers: { apikey: this.key, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (error) {
      throw new EvolutionError(`The Evolution server could not be reached: ${error instanceof Error ? error.message : String(error)}`, 502);
    }
    const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok) {
      const said = json?.response && typeof json.response === "object" ? JSON.stringify((json.response as { message?: unknown }).message ?? json.response) : json?.message ?? json?.error;
      const why = response.status === 401 ? "the API token was refused" : response.status === 404 ? "no instance has that name" : String(said ?? `it answered ${response.status}`);
      throw new EvolutionError(`Evolution: ${why}.`, response.status === 401 || response.status === 404 ? 400 : 502);
    }
    return json;
  }

  /** "open" once a phone is connected; "connecting" or "close" until then. */
  async state(): Promise<string> {
    const answer = (await this.call("GET", "/instance/connectionState")) as { instance?: { state?: unknown }; state?: unknown };
    return String(answer.instance?.state ?? answer.state ?? "unknown");
  }

  async watch(url: string): Promise<void> {
    await this.call("POST", "/webhook/set", { webhook: { enabled: true, url, webhookByEvents: false, webhookBase64: false, events: ["MESSAGES_UPSERT"] } });
  }

  async send(number: string, text: string): Promise<void> {
    await this.call("POST", "/message/sendText", { number, text });
  }

  async media(messageId: string): Promise<{ audio: Buffer; mimetype: string }> {
    const answer = (await this.call("POST", "/chat/getBase64FromMediaMessage", { message: { key: { id: messageId } }, convertToMp4: false })) as { base64?: unknown; mimetype?: unknown } | null;
    if (typeof answer?.base64 !== "string" || !answer.base64) throw new EvolutionError("Evolution returned no audio for that voice note.", 502);
    const audio = Buffer.from(answer.base64, "base64");
    if (audio.length > VOICE_NOTE_MAX_BYTES) throw new EvolutionError("That voice note is too long to transcribe.", 413);
    return { audio, mimetype: typeof answer.mimetype === "string" ? answer.mimetype : "audio/ogg" };
  }
}

/** The text and voice messages in one webhook delivery: private chats only, never the instance's own messages. */
export function readWebhook(body: unknown, instance: string): WhatsAppMessage[] {
  if (!body || typeof body !== "object") return [];
  const event = body as { event?: unknown; instance?: unknown; data?: unknown };
  if (String(event.event).toLowerCase().replace("_", ".") !== "messages.upsert" || event.instance !== instance) return [];
  const items = Array.isArray(event.data) ? event.data : [event.data];
  const texts: WhatsAppMessage[] = [];
  for (const item of items as Array<Record<string, unknown> | null>) {
    const key = item?.key as { id?: unknown; remoteJid?: unknown; remoteJidAlt?: unknown; senderPn?: unknown; fromMe?: unknown } | undefined;
    if (!key || key.fromMe === true || typeof key.remoteJid !== "string") continue;
    const jid = key.remoteJid.endsWith("@lid") ? String(key.senderPn ?? key.remoteJidAlt ?? "") : key.remoteJid;
    if (!jid.endsWith("@s.whatsapp.net")) continue;
    const number = cleanNumber(jid.split("@")[0]!.split(":")[0]!);
    const message = item?.message as { conversation?: unknown; extendedTextMessage?: { text?: unknown }; audioMessage?: unknown } | undefined;
    if (!number) continue;
    const name = typeof item?.pushName === "string" && item.pushName.trim() ? item.pushName.trim().slice(0, 80) : number;
    if (message?.audioMessage && typeof key.id === "string" && key.id) {
      texts.push({ number, name, voiceId: key.id });
      continue;
    }
    const text = typeof message?.conversation === "string" ? message.conversation : message?.extendedTextMessage?.text;
    if (typeof text !== "string" || !text.trim()) continue;
    texts.push({ number, name, text: text.trim() });
  }
  return texts;
}
