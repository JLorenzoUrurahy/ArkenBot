import { createHash, timingSafeEqual } from "node:crypto";
import { appendFileSync, renameSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { SpokenMessage } from "../channels/inbound.ts";

export const VOICE_INBOX_PATH = "/inbox";
export const VOICE_ORIGINS = ["siri", "anel"] as const;
export type VoiceOrigin = (typeof VOICE_ORIGINS)[number];

const SOURCE_NAMES: Record<VoiceOrigin, string> = { siri: "Siri", anel: "Anel" };
const TEXT_MAX = 4_000;
const BODY_MAX = 16_384;
const SPOKEN_WORDS = 20;

export const VOICE_LINES = {
  later: "Recebido, te retorno no WhatsApp.",
  failed: "Não consegui fazer isso agora.",
  done: "Feito.",
  noBot: "Não há um bot principal para receber isso.",
  busy: "Muitos pedidos agora, tente daqui a um minuto.",
  unauthorized: "Não autorizado.",
  invalid: "Mande um texto.",
} as const;

export interface VoiceInboxEntry {
  at: string;
  origem: VoiceOrigin | null;
  texto: string | null;
  resposta: string;
  /** Set on the later entry for a call that answered before the bot did: whether its answer reached WhatsApp. */
  whatsapp?: "sent" | "not sent";
}

export interface VoiceInboxDeps {
  /** The shared secret from ARK_INBOX_TOKEN, or null when the inbox is off. */
  token(): string | null;
  listen(message: SpokenMessage): Promise<boolean>;
  /** Sends the bot's full answer to the person's own WhatsApp; false when WhatsApp is not set up or the send failed. */
  sendLate(text: string): Promise<boolean>;
  log(entry: VoiceInboxEntry): void;
  readBody(req: IncomingMessage, limit: number): Promise<unknown>;
  now?: () => number;
  waitMs?: number;
  perMinute?: number;
}

const LOG_ROLL_BYTES = 5 * 1024 * 1024;

/** Appends each call to a JSON-lines file readable by the server's user only, keeping one older file beside it. */
export function voiceInboxFileLog(file: string): (entry: VoiceInboxEntry) => void {
  return (entry) => {
    try {
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_ROLL_BYTES) renameSync(file, `${file}.1`);
      appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    } catch (error) {
      console.warn(`voice inbox: could not write the log: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
}

/** The bot's answer cut to one sentence of at most 20 words, for a voice to read aloud. */
export function spokenAnswer(said: string[]): string {
  const text = said.join(" ").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  if (!text) return VOICE_LINES.done;
  const sentence = /^.+?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
  const words = sentence.split(" ");
  return words.length <= SPOKEN_WORDS ? sentence : `${words.slice(0, SPOKEN_WORDS).join(" ").replace(/[,;:]$/, "")}…`;
}

function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** POST /inbox: text spoken to Siri (or a ring) goes to the main bot like a WhatsApp message from the person. Security:
 * public by design, so the bearer token is its only credential; the token is never logged, and every call, refused
 * ones included, counts toward the per-minute limit. */
export function createVoiceInbox(deps: VoiceInboxDeps) {
  const now = deps.now ?? Date.now;
  const waitMs = deps.waitMs ?? 8_000;
  const perMinute = deps.perMinute ?? 30;
  const calls: number[] = [];

  const send = (res: ServerResponse, status: number, resposta: string) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ resposta }));
  };

  return async (ctx: { req: IncomingMessage; res: ServerResponse; path: string; method: string }): Promise<boolean> => {
    if (ctx.path !== VOICE_INBOX_PATH) return false;
    const token = deps.token();
    if (!token) return false;
    const at = now();
    while (calls.length && calls[0]! <= at - 60_000) calls.shift();
    if (calls.length >= perMinute) return (send(ctx.res, 429, VOICE_LINES.busy), true);
    calls.push(at);
    if (ctx.method !== "POST") return (send(ctx.res, 405, VOICE_LINES.invalid), true);
    const header = ctx.req.headers.authorization ?? "";
    const given = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
    const record = (entry: Omit<VoiceInboxEntry, "at">) => deps.log({ at: new Date(now()).toISOString(), ...entry });
    if (!given || !sameSecret(given, token)) {
      record({ origem: null, texto: null, resposta: VOICE_LINES.unauthorized });
      return (send(ctx.res, 401, VOICE_LINES.unauthorized), true);
    }
    let input: Record<string, unknown>;
    try {
      input = Object(await deps.readBody(ctx.req, BODY_MAX)) as Record<string, unknown>;
    } catch {
      return (send(ctx.res, 400, VOICE_LINES.invalid), true);
    }
    const origem = VOICE_ORIGINS.find((one) => one === input.origem) ?? null;
    const texto = typeof input.texto === "string" ? input.texto.trim().slice(0, TEXT_MAX) : "";
    if (!origem || !texto) {
      record({ origem, texto: texto || null, resposta: VOICE_LINES.invalid });
      return (send(ctx.res, 400, VOICE_LINES.invalid), true);
    }

    let settle!: (said: string[] | null) => void;
    const answer = new Promise<string[] | null>((resolve) => (settle = resolve));
    let late = false;
    let listening: boolean;
    try {
      listening = await deps.listen({
        key: `voice:${origem}`, source: SOURCE_NAMES[origem], text: texto,
        answered: (said) => {
          if (!late) return settle(said);
          const full = said?.join("\n\n").trim() || VOICE_LINES.failed;
          void deps.sendLate(full).then((sent) => record({ origem, texto, resposta: spokenAnswer(said ?? [VOICE_LINES.failed]), whatsapp: sent ? "sent" : "not sent" }));
        },
      });
    } catch {
      listening = false;
    }
    if (!listening) {
      record({ origem, texto, resposta: VOICE_LINES.noBot });
      return (send(ctx.res, 503, VOICE_LINES.noBot), true);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const said = await Promise.race([answer, new Promise<"late">((resolve) => (timer = setTimeout(() => { late = true; resolve("late"); }, waitMs)))]);
    clearTimeout(timer);
    const resposta = said === "late" ? VOICE_LINES.later : said === null ? VOICE_LINES.failed : spokenAnswer(said);
    record({ origem, texto, resposta });
    send(ctx.res, 200, resposta);
    return true;
  };
}
