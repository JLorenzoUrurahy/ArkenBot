import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHANNELS_FILE, ChannelsHub, type InboundMessage } from "./hub.ts";
import { createInbound } from "./inbound.ts";
import { splitText } from "./telegram.ts";

const TOKEN = "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** A Telegram Bot API that hands out queued updates and records what was sent. */
function fakeTelegram() {
  const queue: unknown[] = [];
  const sent: { chat: string; text: string }[] = [];
  let nextId = 1;
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const method = String(url).split("/").pop();
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
    if (!String(url).includes(`/bot${TOKEN}/`)) return new Response(JSON.stringify({ ok: false, description: "Unauthorized" }), { status: 401 });
    if (method === "getMe") return ok({ is_bot: true, username: "arken_test_bot" });
    if (method === "sendMessage") {
      sent.push({ chat: String(body.chat_id), text: String(body.text) });
      return ok({});
    }
    if (method === "sendChatAction") return ok(true);
    if (method === "getUpdates") {
      const offset = Number(body.offset);
      const ready = queue.splice(0).filter((one) => (one as { update_id: number }).update_id >= offset);
      if (!ready.length) await new Promise((resolve) => setTimeout(resolve, 5));
      return ok(ready);
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const write = (chatId: number, text: string, first = "Ana") => {
    queue.push({ update_id: nextId++, message: { chat: { id: chatId, type: "private" }, from: { first_name: first }, text } });
  };
  return { fetchImpl, sent, write, queue };
}

const hubs: ChannelsHub[] = [];
afterEach(() => {
  for (const hub of hubs.splice(0)) hub.close();
});

function fixture() {
  const dataDir = mkdtempSync(join(tmpdir(), "telegram-"));
  const telegram = fakeTelegram();
  const inbound: InboundMessage[] = [];
  const notices: string[] = [];
  const hub = new ChannelsHub({
    dataDir, log: () => {}, fetchImpl: telegram.fetchImpl, retryMs: 5,
    pushNotice: (notice) => notices.push(notice.title),
    inbound: async (message) => void inbound.push(message),
  });
  hubs.push(hub);
  return { dataDir, telegram, inbound, notices, hub };
}

const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 2_000, interval: 5 });

describe("Telegram in the channels hub", () => {
  it("checks the token with Telegram, seals it, and refuses one that is not a bot's", async () => {
    const f = fixture();
    await expect(f.hub.setTelegramToken("not a token")).rejects.toThrow("not a Telegram bot token");
    await expect(f.hub.setTelegramToken("999:ZZZZZZZZZZZZZZZZZZZZZZZZZ")).rejects.toThrow("Telegram refused");
    const state = await f.hub.setTelegramToken(TOKEN);
    expect(state.telegram).toMatchObject({ hasToken: true, botUsername: "arken_test_bot", ownerLinked: false });
    expect(readFileSync(join(f.dataDir, CHANNELS_FILE), "utf8")).not.toContain(TOKEN);
  });

  it("links the person's chat with a one-time link, then hands their messages to the main bot", async () => {
    const f = fixture();
    await f.hub.setTelegramToken(TOKEN);
    const link = f.hub.link(null);
    const code = new URL(link.url).searchParams.get("start")!;
    expect(link.url).toBe(`https://t.me/arken_test_bot?start=${code}`);
    f.telegram.write(42, `/start ${code}`, "Joao");
    await until(() => f.hub.state().telegram.ownerLinked);
    expect(f.telegram.sent.at(-1)).toMatchObject({ chat: "42", text: expect.stringContaining("Linked") });
    f.telegram.write(42, "What is on my calendar today?", "Joao");
    await until(() => f.inbound.length === 1);
    expect(f.inbound[0]).toMatchObject({ key: "telegram:42", contact: null, text: "What is on my calendar today?" });
    f.telegram.write(43, `/start ${code}`);
    await until(() => f.telegram.sent.some((one) => one.chat === "43"));
    expect(f.hub.state().telegram.ownerLinked).toBe(true);
  });

  it("answers a stranger once an hour and never hands them to a bot", async () => {
    const f = fixture();
    await f.hub.setTelegramToken(TOKEN);
    f.telegram.write(77, "hello");
    f.telegram.write(77, "hello again");
    await until(() => f.hub.logEntries().filter((entry) => entry.direction === "in").length === 2);
    expect(f.telegram.sent.filter((one) => one.chat === "77")).toHaveLength(1);
    expect(f.inbound).toEqual([]);
  });

  it("links a contact, carries their messages in, and sends them write_to_contact by Telegram", async () => {
    const f = fixture();
    await f.hub.setTelegramToken(TOKEN);
    const ana = f.hub.saveContact({ name: "Ana", canCommand: false, sendFreely: true });
    const code = new URL(f.hub.link(ana.id).url).searchParams.get("start")!;
    f.telegram.write(55, `/start ${code}`);
    await until(() => f.hub.state().contacts[0]!.telegram === "55");
    f.telegram.write(55, "Can we move the meeting?");
    await until(() => f.inbound.length === 1);
    expect(f.inbound[0]!.contact?.name).toBe("Ana");
    await expect(f.hub.send({ botId: "b", botName: "Scout", threadId: "t" }, { to: "ana", message: "Moved to 3pm." })).resolves.toBe("Sent to Ana by telegram.");
    expect(f.telegram.sent.at(-1)).toEqual({ chat: "55", text: "Moved to 3pm." });
  });

  it("forgets the token and every linked chat together", async () => {
    const f = fixture();
    await f.hub.setTelegramToken(TOKEN);
    const ana = f.hub.saveContact({ name: "Ana" });
    f.telegram.write(55, `/start ${new URL(f.hub.link(ana.id).url).searchParams.get("start")}`);
    await until(() => f.hub.state().contacts[0]!.telegram === "55");
    const state = await f.hub.setTelegramToken(null);
    expect(state.telegram).toMatchObject({ hasToken: false, botUsername: null, ownerLinked: false });
    expect(state.contacts[0]!.telegram).toBeNull();
  });
});

describe("the main bot's inbox for chat channels", () => {
  function inboxFixture(chief: { id: string; name: string } | null = { id: "chief", name: "Arken" }) {
    const threads = new Map<string, string>();
    const owner = new Map<string, string>();
    const replies: { key: string; text: string }[] = [];
    const turns: { threadId: string; text: string; owner: boolean }[] = [];
    const notices: string[] = [];
    const lines = new Map<string, { role: string; kind: string; text?: string; turnId?: string }[]>();
    let made = 0;
    const inbox = createInbound({
      mainBot: () => chief,
      botOfThread: (threadId) => owner.get(threadId) ?? null,
      createThread: (botId) => {
        const id = `th_${++made}`;
        owner.set(id, botId);
        return id;
      },
      startTurn: async (input) => void turns.push({ threadId: input.threadId, text: input.text, owner: input.owner }),
      notice: (notice) => void notices.push(`${notice.title}: ${notice.body}`),
      messages: (threadId) => lines.get(threadId) ?? [],
      threads: { get: (key) => threads.get(key), set: (key, id) => void threads.set(key, id), keyOf: (id) => [...threads].find(([, one]) => one === id)?.[0] },
      reply: async (key, text) => void replies.push({ key, text }),
      lines: { noBot: () => "no bot", failed: () => "failed", wrote: (name, channel) => `${name} on ${channel}` },
    });
    return { inbox, turns, replies, notices, lines, threads };
  }
  const ana = { id: "c1", name: "Ana", email: null, telegram: "55", whatsapp: null, canCommand: false, sendFreely: false };

  it("gives a spoken message to the main bot on a thread of its own and hands each turn's answer back in order", async () => {
    const f = inboxFixture();
    const answers: (string[] | null)[] = [];
    expect(await f.inbox.listen({ key: "voice:siri", source: "Siri", text: "lembra de mim", answered: (said) => void answers.push(said) })).toBe(true);
    await f.inbox.listen({ key: "voice:siri", source: "Siri", text: "e amanhã?", answered: (said) => void answers.push(said && ["2nd", ...said]) });
    expect(f.turns.map((turn) => turn.threadId)).toEqual(["th_1", "th_1"]);
    expect(f.turns[0]).toMatchObject({ owner: true, text: expect.stringMatching(/^\[Siri · spoken by the person\..*20 words\.\]\nlembra de mim$/) });
    f.lines.set("th_1", [{ role: "bot", kind: "text", text: "Anotado.", turnId: "u1" }]);
    await f.inbox.turnEnded({ threadId: "th_1", turnId: "u1", ok: true });
    await f.inbox.turnEnded({ threadId: "th_1", turnId: "u2", ok: false });
    expect(answers).toEqual([["Anotado."], null]);
    expect(f.replies).toEqual([]);
  });

  it("gives each chat one thread with the main bot and sends the turn's answer back", async () => {
    const f = inboxFixture();
    await f.inbox.deliver({ key: "telegram:42", channel: "telegram", name: "Joao", contact: null, text: "hi" });
    await f.inbox.deliver({ key: "telegram:42", channel: "telegram", name: "Joao", contact: null, text: "and tomorrow?" });
    expect(f.turns.map((turn) => turn.threadId)).toEqual(["th_1", "th_1"]);
    expect(f.turns[0]).toMatchObject({ owner: true, text: expect.stringMatching(/^\[Telegram · from the person\..*\]\nhi$/) });
    f.lines.set("th_1", [{ role: "bot", kind: "text", text: "Two meetings.", turnId: "u2" }, { role: "bot", kind: "text", text: "old", turnId: "u1" }]);
    await f.inbox.turnEnded({ threadId: "th_1", turnId: "u2", ok: true });
    await f.inbox.turnEnded({ threadId: "th_other", turnId: "u2", ok: true });
    expect(f.replies).toEqual([{ key: "telegram:42", text: "Two meetings." }]);
    await f.inbox.turnEnded({ threadId: "th_1", turnId: "u3", ok: false });
    expect(f.replies.at(-1)).toEqual({ key: "telegram:42", text: "failed" });
  });

  it("tells the person what a contact who may not give orders wrote, without starting a turn", async () => {
    const f = inboxFixture();
    await f.inbox.deliver({ key: "telegram:55", channel: "telegram", name: "Ana", contact: ana, text: "call me" });
    expect(f.turns).toEqual([]);
    expect(f.notices).toEqual(["Ana on Telegram: call me"]);
    await f.inbox.deliver({ key: "telegram:55", channel: "telegram", name: "Ana", contact: { ...ana, canCommand: true }, text: "book a room" });
    expect(f.turns[0]).toMatchObject({ owner: false, text: expect.stringContaining("from your contact Ana, who may give you tasks") });
  });

  it("answers in the chat when there is no bot yet", async () => {
    const f = inboxFixture(null);
    await f.inbox.deliver({ key: "telegram:42", channel: "telegram", name: "Joao", contact: null, text: "hi" });
    expect(f.replies).toEqual([{ key: "telegram:42", text: "no bot" }]);
  });
});

it("splits a long answer at line breaks within Telegram's limit", () => {
  const parts = splitText(`${"a".repeat(3_000)}\n${"b".repeat(3_000)}`);
  expect(parts).toEqual(["a".repeat(3_000), "b".repeat(3_000)]);
  expect(splitText("x".repeat(9_000)).map((part) => part.length)).toEqual([4_096, 4_096, 808]);
});

it("talks to a stand-in only on loopback", async () => {
  const { telegramBaseUrl } = await import("./telegram.ts");
  expect(telegramBaseUrl({ OMB_TELEGRAM_API_URL: "http://127.0.0.1:4600" })).toBe("http://127.0.0.1:4600");
  expect(telegramBaseUrl({ OMB_TELEGRAM_API_URL: "http://evil.example:80" })).toBe("https://api.telegram.org");
  expect(telegramBaseUrl({})).toBe("https://api.telegram.org");
});
