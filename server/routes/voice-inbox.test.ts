import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import type { SpokenMessage } from "../channels/inbound.ts";
import { createVoiceInbox, spokenAnswer, VOICE_LINES, voiceInboxFileLog, type VoiceInboxEntry } from "./voice-inbox.ts";

const TOKEN = "t0k3n-abcdefghijklmnopqrstuvwxyz0123456789";
const dir = mkdtempSync(join(tmpdir(), "omb-voice-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function inbox(options: { token?: string | null; answer?: (message: SpokenMessage) => void; listening?: boolean; waitMs?: number; perMinute?: number; late?: boolean } = {}) {
  const logged: VoiceInboxEntry[] = [];
  const late: string[] = [];
  const heard: SpokenMessage[] = [];
  const handle = createVoiceInbox({
    token: () => (options.token === undefined ? TOKEN : options.token),
    listen: async (message) => {
      heard.push(message);
      options.answer?.(message);
      return options.listening ?? true;
    },
    sendLate: async (text) => (late.push(text), options.late ?? true),
    log: (entry) => void logged.push(entry),
    readBody: async (req) => JSON.parse((req as unknown as { body: string }).body),
    waitMs: options.waitMs ?? 50,
    perMinute: options.perMinute,
  });
  const call = async (body: unknown, auth: string | null = `Bearer ${TOKEN}`, method = "POST", path = "/inbox") => {
    const out: { status?: number; json?: { resposta: string } } = {};
    const res = {
      writeHead(status: number) { out.status = status; return res; },
      end(data: string) { out.json = JSON.parse(data); },
    } as unknown as ServerResponse;
    const req = { headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) } as unknown as IncomingMessage;
    const handled = await handle({ req, res, path, method });
    return { handled, ...out };
  };
  return { call, logged, late, heard };
}

describe("voice inbox", () => {
  it("answers in one short sentence and gives the text to the main bot as spoken", async () => {
    const f = inbox({ answer: (message) => setTimeout(() => message.answered(["Marquei a reunião para amanhã às 10h. Te mandei o convite."]), 5) });
    expect(await f.call({ texto: "marca reunião amanhã 10h", origem: "siri" })).toMatchObject({ handled: true, status: 200, json: { resposta: "Marquei a reunião para amanhã às 10h." } });
    expect(f.heard[0]).toMatchObject({ key: "voice:siri", source: "Siri", text: "marca reunião amanhã 10h" });
    expect(f.logged).toEqual([{ at: expect.any(String), origem: "siri", texto: "marca reunião amanhã 10h", resposta: "Marquei a reunião para amanhã às 10h." }]);
    expect(f.late).toEqual([]);
  });

  it("refuses a call without the right token, and never logs the token", async () => {
    const f = inbox();
    expect(await f.call({ texto: "oi", origem: "siri" }, null)).toMatchObject({ status: 401, json: { resposta: VOICE_LINES.unauthorized } });
    expect(await f.call({ texto: "oi", origem: "siri" }, "Bearer wrong")).toMatchObject({ status: 401 });
    expect(await f.call({ texto: "oi", origem: "siri" }, TOKEN)).toMatchObject({ status: 401 });
    expect(f.heard).toEqual([]);
    expect(JSON.stringify(f.logged)).not.toContain(TOKEN);
  });

  it("says it will answer on WhatsApp after the wait, then sends the bot's full answer there", async () => {
    let answer!: SpokenMessage["answered"];
    const f = inbox({ answer: (message) => (answer = message.answered) });
    expect(await f.call({ texto: "pesquisa drones", origem: "anel" })).toMatchObject({ status: 200, json: { resposta: VOICE_LINES.later } });
    answer(["Achei três relatórios.", "O primeiro é de 2025."]);
    await vi.waitFor(() => expect(f.late).toEqual(["Achei três relatórios.\n\nO primeiro é de 2025."]));
    await vi.waitFor(() => expect(f.logged.at(-1)).toMatchObject({ origem: "anel", whatsapp: "sent", resposta: "Achei três relatórios." }));
  });

  it("refuses bad bodies, other methods and calls over the per-minute limit", async () => {
    const f = inbox({ perMinute: 3, answer: (message) => message.answered([]) });
    expect(await f.call({ texto: " ", origem: "siri" })).toMatchObject({ status: 400 });
    expect(await f.call({ texto: "oi", origem: "alexa" })).toMatchObject({ status: 400 });
    expect(await f.call({}, `Bearer ${TOKEN}`, "GET")).toMatchObject({ status: 405 });
    expect(await f.call({ texto: "oi", origem: "siri" })).toMatchObject({ status: 429, json: { resposta: VOICE_LINES.busy } });
  });

  it("stays off without a token, and leaves other paths alone", async () => {
    expect((await inbox({ token: null }).call({ texto: "oi", origem: "siri" })).handled).toBe(false);
    expect((await inbox().call({ texto: "oi", origem: "siri" }, null, "POST", "/inbox/x")).handled).toBe(false);
  });

  it("says so when the turn failed or no main bot took it", async () => {
    expect((await inbox({ answer: (message) => message.answered(null) }).call({ texto: "oi", origem: "siri" })).json?.resposta).toBe(VOICE_LINES.failed);
    expect(await inbox({ listening: false }).call({ texto: "oi", origem: "siri" })).toMatchObject({ status: 503, json: { resposta: VOICE_LINES.noBot } });
  });

  it("cuts an answer to one sentence of at most 20 words, without markdown", () => {
    expect(spokenAnswer([])).toBe(VOICE_LINES.done);
    expect(spokenAnswer(["**Pronto!** Já foi."])).toBe("Pronto!");
    const long = Array.from({ length: 30 }, (_, i) => `p${i}`).join(" ");
    expect(spokenAnswer([long]).split(" ")).toHaveLength(20);
  });

  it("writes one JSON line per call to its log file", () => {
    const file = join(dir, "voice-inbox.log");
    const log = voiceInboxFileLog(file);
    log({ at: "2026-12-14T00:00:00.000Z", origem: "siri", texto: "oi", resposta: "Oi!" });
    log({ at: "2026-12-14T00:00:01.000Z", origem: null, texto: null, resposta: VOICE_LINES.unauthorized });
    expect(readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line).resposta)).toEqual(["Oi!", VOICE_LINES.unauthorized]);
  });
});
