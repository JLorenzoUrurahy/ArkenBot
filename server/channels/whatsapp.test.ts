import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { WHATSAPP_HOOK_PREFIX } from "../../shared/channels.ts";
import { CHANNELS_FILE, ChannelsHub, type InboundMessage } from "./hub.ts";
import { cleanNumber, cleanServerUrl, readWebhook, sameNumber } from "./whatsapp.ts";

/** An Evolution API server with one instance, "arken", and one key. */
function fakeEvolution(state = "open") {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(url));
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ path: pathname, body });
    if ((init?.headers as Record<string, string>)?.apikey !== "evo-key") return new Response(JSON.stringify({ response: { message: "Unauthorized" } }), { status: 401 });
    if (!pathname.endsWith("/arken")) return new Response(JSON.stringify({ response: { message: ["instance does not exist"] } }), { status: 404 });
    if (pathname.startsWith("/instance/connectionState/")) return Response.json({ instance: { instanceName: "arken", state } });
    if (pathname.startsWith("/chat/getBase64FromMediaMessage/")) return Response.json({ base64: Buffer.from("OGG-BYTES").toString("base64"), mimetype: "audio/ogg; codecs=opus" });
    return Response.json({ ok: true });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const hubs: ChannelsHub[] = [];
afterEach(() => {
  for (const hub of hubs.splice(0)) hub.close();
});

type Transcriber = (audio: Buffer, mimetype: string) => Promise<string>;

function fixture(publicUrl: string | null = "https://arken.example.com", transcriber: Transcriber | null = null) {
  const dataDir = mkdtempSync(join(tmpdir(), "whatsapp-"));
  const evolution = fakeEvolution();
  const inbound: InboundMessage[] = [];
  const hub = new ChannelsHub({ dataDir, log: () => {}, fetchImpl: evolution.fetchImpl, publicUrl: () => publicUrl, pushNotice: () => {}, inbound: async (message) => void inbound.push(message),
    transcriber: () => transcriber });
  hubs.push(hub);
  return { dataDir, evolution, inbound, hub };
}

const upsert = (jid: string, text: string, extra: Record<string, unknown> = {}) => ({
  event: "messages.upsert", instance: "arken",
  data: { key: { remoteJid: jid, fromMe: false, id: "M1", ...extra }, pushName: "Joao", message: { conversation: text } },
});
const voiceNote = (jid: string) => ({
  event: "messages.upsert", instance: "arken",
  data: { key: { remoteJid: jid, fromMe: false, id: "VOICE1" }, pushName: "Joao", message: { audioMessage: { mimetype: "audio/ogg; codecs=opus", ptt: true, seconds: 4 } } },
});
const secretOf = (f: ReturnType<typeof fixture>) => {
  const hook = f.evolution.calls.find((call) => call.path === "/webhook/set/arken")!.body.webhook as { url: string };
  return hook.url.slice(hook.url.indexOf(WHATSAPP_HOOK_PREFIX) + WHATSAPP_HOOK_PREFIX.length);
};

describe("WhatsApp through Evolution", () => {
  it("checks the instance, points Evolution's webhook here, and keeps the token sealed", async () => {
    const f = fixture();
    const state = await f.hub.setWhatsApp({ serverUrl: "https://evo.example.com/manager/login", apiKey: "evo-key", instance: "arken", ownerNumber: "+55 (11) 98888-7777" });
    expect(state.whatsapp).toMatchObject({ serverUrl: "https://evo.example.com", instance: "arken", hasApiKey: true, ownerNumber: "5511988887777", connection: "open", webhook: true, problem: null });
    expect(state.whatsapp.managerUrl).toBe("https://evo.hatidefense.com/manager/login");
    const hook = f.evolution.calls.find((call) => call.path === "/webhook/set/arken")!.body.webhook as { url: string; events: string[] };
    expect(hook.url).toMatch(/^https:\/\/arken\.example\.com\/api\/channels\/whatsapp\/hook\/[\w-]{32}$/);
    expect(hook.events).toEqual(["MESSAGES_UPSERT"]);
    expect(readFileSync(join(f.dataDir, CHANNELS_FILE), "utf8")).not.toContain("evo-key");
  });

  it("says what is wrong instead of saving a webhook: a refused token, or no public address", async () => {
    const wrong = fixture();
    const refused = await wrong.hub.setWhatsApp({ serverUrl: "https://evo.example.com", apiKey: "nope", instance: "arken" });
    expect(refused.whatsapp).toMatchObject({ webhook: false, connection: null, problem: "Evolution: the API token was refused." });
    const hidden = fixture(null);
    const state = await hidden.hub.setWhatsApp({ serverUrl: "https://evo.example.com", apiKey: "evo-key", instance: "arken" });
    expect(state.whatsapp).toMatchObject({ connection: "open", webhook: false, problem: expect.stringContaining("no public https address") });
    await expect(hidden.hub.setWhatsApp({ serverUrl: "http://evo.example.com" })).rejects.toThrow("must start with https://");
  });

  it("hands the person's messages to the main bot, answers there, and ignores a wrong secret", async () => {
    const f = fixture();
    await f.hub.setWhatsApp({ serverUrl: "https://evo.example.com", apiKey: "evo-key", instance: "arken", ownerNumber: "5511988887777" });
    expect(await f.hub.receiveWhatsApp("x".repeat(32), upsert("5511988887777@s.whatsapp.net", "oi"))).toBe(false);
    expect(await f.hub.receiveWhatsApp(secretOf(f), upsert("551188887777@s.whatsapp.net", "O que tenho hoje?"))).toBe(true);
    expect(f.inbound).toEqual([{ key: "whatsapp:5511988887777", channel: "whatsapp", name: "Joao", contact: null, text: "O que tenho hoje?" }]);
    await f.hub.reply("whatsapp:5511988887777", "Duas reuniões.", "Arken");
    expect(f.evolution.calls.at(-1)).toEqual({ path: "/message/sendText/arken", body: { number: "5511988887777", text: "Duas reuniões." } });
  });

  it("answers a stranger once and sends write_to_contact to a contact's number", async () => {
    const f = fixture();
    await f.hub.setWhatsApp({ serverUrl: "https://evo.example.com", apiKey: "evo-key", instance: "arken" });
    await f.hub.receiveWhatsApp(secretOf(f), upsert("5521977776666@s.whatsapp.net", "quem é?"));
    await f.hub.receiveWhatsApp(secretOf(f), upsert("5521977776666@s.whatsapp.net", "alô?"));
    expect(f.evolution.calls.filter((call) => call.path === "/message/sendText/arken")).toHaveLength(1);
    expect(f.inbound).toEqual([]);
    f.hub.saveContact({ name: "Ana", whatsapp: "+55 21 97777-6666", sendFreely: true });
    await expect(f.hub.send({ botId: "b", botName: "Scout", threadId: "t" }, { to: "Ana", message: "Chego às 15h." })).resolves.toBe("Sent to Ana by whatsapp.");
    expect(f.evolution.calls.at(-1)!.body).toEqual({ number: "5521977776666", text: "Chego às 15h." });
    expect(() => f.hub.saveContact({ name: "Bia", whatsapp: "123" })).toThrow("8 to 15 digits");
  });

  it("transcribes a voice note from the person or a contact and hands the words to the main bot", async () => {
    const heard: { audio: string; mimetype: string }[] = [];
    const f = fixture(undefined, async (audio, mimetype) => { heard.push({ audio: audio.toString(), mimetype }); return "Marca a reunião às três."; });
    await f.hub.setWhatsApp({ serverUrl: "https://evo.example.com", apiKey: "evo-key", instance: "arken", ownerNumber: "5511988887777" });
    f.hub.saveContact({ name: "Ana", whatsapp: "+55 21 97777-6666", canCommand: true });
    await f.hub.receiveWhatsApp(secretOf(f), voiceNote("5511988887777@s.whatsapp.net"));
    await f.hub.receiveWhatsApp(secretOf(f), voiceNote("5521977776666@s.whatsapp.net"));
    expect(f.evolution.calls.filter((call) => call.path === "/chat/getBase64FromMediaMessage/arken").map((call) => call.body))
      .toEqual([{ message: { key: { id: "VOICE1" } }, convertToMp4: false }, { message: { key: { id: "VOICE1" } }, convertToMp4: false }]);
    expect(heard).toEqual([{ audio: "OGG-BYTES", mimetype: "audio/ogg; codecs=opus" }, { audio: "OGG-BYTES", mimetype: "audio/ogg; codecs=opus" }]);
    expect(f.inbound.map((message) => [message.key, message.text])).toEqual([
      ["whatsapp:5511988887777", "[voice message, transcribed] Marca a reunião às três."],
      ["whatsapp:5521977776666", "[voice message, transcribed] Marca a reunião às três."],
    ]);
  });

  it("tells the sender a voice note was not heard, and never fetches a stranger's", async () => {
    const none = fixture();
    await none.hub.setWhatsApp({ serverUrl: "https://evo.example.com", apiKey: "evo-key", instance: "arken", ownerNumber: "5511988887777" });
    await none.hub.receiveWhatsApp(secretOf(none), voiceNote("5511988887777@s.whatsapp.net"));
    expect(none.evolution.calls.at(-1)!.body.text).toContain("add a Groq or OpenAI key");
    await none.hub.receiveWhatsApp(secretOf(none), voiceNote("5521977776666@s.whatsapp.net"));
    expect(none.evolution.calls.at(-1)!.body.text).toContain("only answers people its owner has linked");
    expect(none.evolution.calls.some((call) => call.path.startsWith("/chat/"))).toBe(false);
    expect(none.inbound).toEqual([]);

    const failing = fixture(undefined, async () => { throw new Error("Groq refused the transcription request (429)."); });
    await failing.hub.setWhatsApp({ serverUrl: "https://evo.example.com", apiKey: "evo-key", instance: "arken", ownerNumber: "5511988887777" });
    await failing.hub.receiveWhatsApp(secretOf(failing), voiceNote("5511988887777@s.whatsapp.net"));
    expect(failing.evolution.calls.at(-1)).toEqual({ path: "/message/sendText/arken", body: { number: "5511988887777", text: "I could not hear that voice message. Please send it again or write it." } });
    expect(failing.inbound).toEqual([]);
  });

  it("forgets everything WhatsApp with Remove", async () => {
    const f = fixture();
    await f.hub.setWhatsApp({ serverUrl: "https://evo.example.com", apiKey: "evo-key", instance: "arken", ownerNumber: "5511988887777" });
    const old = secretOf(f);
    const state = await f.hub.setWhatsApp(null);
    expect(state.whatsapp).toMatchObject({ serverUrl: null, instance: null, hasApiKey: false, ownerNumber: null, webhook: false });
    expect(await f.hub.receiveWhatsApp(old, upsert("5511988887777@s.whatsapp.net", "oi"))).toBe(false);
  });
});

describe("reading Evolution's deliveries", () => {
  it("keeps private text messages from others, with the number behind a linked-device id", () => {
    expect(readWebhook(upsert("5511988887777@s.whatsapp.net", "oi"), "arken")).toEqual([{ number: "5511988887777", name: "Joao", text: "oi" }]);
    expect(readWebhook(upsert("123456789012345@lid", "oi", { senderPn: "5511988887777@s.whatsapp.net" }), "arken")[0]?.number).toBe("5511988887777");
    expect(readWebhook(upsert("5511988887777@s.whatsapp.net", "oi", { fromMe: true }), "arken")).toEqual([]);
    expect(readWebhook(upsert("120363000000000000@g.us", "oi"), "arken")).toEqual([]);
    expect(readWebhook(upsert("5511988887777@s.whatsapp.net", "oi"), "other")).toEqual([]);
    expect(readWebhook({ ...upsert("5511988887777@s.whatsapp.net", ""), event: "MESSAGES_UPSERT" }, "arken")).toEqual([]);
    expect(readWebhook(voiceNote("5511988887777@s.whatsapp.net"), "arken")).toEqual([{ number: "5511988887777", name: "Joao", voiceId: "VOICE1" }]);
  });

  it("matches Brazilian mobiles with and without the ninth digit, and cleans what people type", () => {
    expect(sameNumber("5511988887777", "551188887777")).toBe(true);
    expect(sameNumber("5511988887777", "5511988887778")).toBe(false);
    expect(cleanNumber("+1 (555) 010-9999")).toBe("15550109999");
    expect(cleanNumber("12")).toBeNull();
    expect(cleanServerUrl("https://evo.example.com/manager/login")).toBe("https://evo.example.com");
    expect(cleanServerUrl("https://example.com/evolution/")).toBe("https://example.com/evolution");
  });
});
