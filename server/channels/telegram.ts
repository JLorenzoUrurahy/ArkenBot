// Telegram Bot API 7.x (https://core.telegram.org/bots/api): long polling with getUpdates, so the server needs no
// public webhook. Telegram refuses getUpdates with 409 while a webhook is set or another poller holds the token.
export const TELEGRAM_TEXT_MAX = 4_096;
export const POLL_SECONDS = 25;
const TELEGRAM_BASE = "https://api.telegram.org";

/** Only a loopback http URL is accepted, so a token never reaches anything but Telegram or a local fake. */
export function telegramBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.OMB_TELEGRAM_API_URL?.trim() ?? "";
  return /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(override) ? override : TELEGRAM_BASE;
}

export interface TelegramText {
  updateId: number;
  chatId: string;
  /** Private chats only: a group's messages are never read. */
  name: string;
  text: string;
}

export class TelegramError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type Fetch = typeof fetch;

export class TelegramApi {
  private readonly token: string;
  private readonly fetchImpl: Fetch;

  constructor(token: string, fetchImpl: Fetch = fetch) {
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  private async call(method: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${telegramBaseUrl()}/bot${this.token}/${method}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new TelegramError(`Telegram could not be reached: ${error instanceof Error ? error.message : String(error)}`, 502);
    }
    const json = (await response.json().catch(() => null)) as { ok?: boolean; result?: unknown; description?: string } | null;
    if (!response.ok || !json?.ok) throw new TelegramError(json?.description ?? `Telegram answered ${response.status}.`, response.status);
    return json.result;
  }

  async username(): Promise<string> {
    const me = (await this.call("getMe", {})) as { username?: unknown; is_bot?: unknown };
    if (me.is_bot !== true || typeof me.username !== "string") throw new TelegramError("That token is not a bot's.", 400);
    return me.username;
  }

  async send(chatId: string, text: string): Promise<void> {
    for (const part of splitText(text)) await this.call("sendMessage", { chat_id: chatId, text: part, link_preview_options: { is_disabled: true } });
  }

  async typing(chatId: string): Promise<void> {
    await this.call("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => undefined);
  }

  async updates(offset: number, signal?: AbortSignal): Promise<{ next: number; texts: TelegramText[] }> {
    const result = await this.call("getUpdates", { offset, timeout: POLL_SECONDS, allowed_updates: ["message"] }, signal);
    const updates = Array.isArray(result) ? result : [];
    let next = offset;
    const texts: TelegramText[] = [];
    for (const update of updates as Array<Record<string, unknown>>) {
      const id = Number(update.update_id);
      if (!Number.isSafeInteger(id)) continue;
      next = Math.max(next, id + 1);
      const text = readText(id, update.message);
      if (text) texts.push(text);
    }
    return { next, texts };
  }
}

function readText(updateId: number, message: unknown): TelegramText | null {
  if (!message || typeof message !== "object") return null;
  const { chat, from, text } = message as { chat?: { id?: unknown; type?: unknown }; from?: { first_name?: unknown; last_name?: unknown; is_bot?: unknown }; text?: unknown };
  if (chat?.type !== "private" || typeof text !== "string" || !text.trim() || from?.is_bot === true) return null;
  if (typeof chat.id !== "number" && typeof chat.id !== "string") return null;
  const name = [from?.first_name, from?.last_name].filter((part): part is string => typeof part === "string" && Boolean(part.trim())).join(" ") || "Telegram";
  return { updateId, chatId: String(chat.id), name: name.slice(0, 80), text: text.trim() };
}

export function splitText(text: string, max = TELEGRAM_TEXT_MAX): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const cut = rest.lastIndexOf("\n", max) > max / 2 ? rest.lastIndexOf("\n", max) : max;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}
