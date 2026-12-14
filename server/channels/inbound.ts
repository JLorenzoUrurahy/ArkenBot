import type { InboundMessage } from "./hub.ts";

interface ThreadLine {
  role: string;
  kind: string;
  text?: string;
  turnId?: string;
}

export interface InboundDeps {
  /** The bot every incoming message goes to first: the Chief of Staff, else the place's own bot. */
  mainBot(): { id: string; name: string } | null;
  /** The bot that owns the thread now, if the thread still exists. */
  botOfThread(threadId: string): string | null;
  createThread(botId: string, title: string): string | null;
  startTurn(input: { botId: string; threadId: string; text: string; senderName: string; senderId: string; owner: boolean }): Promise<void>;
  notice(input: { botId: string; botName: string; threadId: string; title: string; body: string }): void;
  messages(threadId: string): readonly ThreadLine[];
  threads: { get(key: string): string | undefined; set(key: string, threadId: string): void; keyOf(threadId: string): string | undefined };
  reply(key: string, text: string, botName: string | null): Promise<unknown>;
  lines: { noBot(): string; failed(): string; wrote(name: string, channel: string): string };
}

const CHANNEL_NAMES: Record<InboundMessage["channel"], string> = { telegram: "Telegram", whatsapp: "WhatsApp" };

/** A message spoken to the main bot from outside a chat: Siri today, a ring later. Its answer comes back to the caller. */
export interface SpokenMessage {
  /** "voice:<origin>": the thread it opens with the main bot. */
  key: string;
  /** Shown in the thread's title and the bot's heading, e.g. "Siri". */
  source: string;
  text: string;
  /** Takes the bot's answer when the turn ends: its text lines, or null when the turn failed. */
  answered(said: string[] | null): void;
}

export function createInbound(deps: InboundDeps) {
  const listeners = new Map<string, SpokenMessage["answered"][]>();

  function threadFor(key: string, title: string, bot: { id: string; name: string }): string | null {
    const known = deps.threads.get(key);
    if (known && deps.botOfThread(known) === bot.id) return known;
    const created = deps.createThread(bot.id, title);
    if (created) deps.threads.set(key, created);
    return created;
  }

  async function deliver(message: InboundMessage): Promise<void> {
    const bot = deps.mainBot();
    if (!bot) {
      await deps.reply(message.key, deps.lines.noBot(), null);
      return;
    }
    const threadId = threadFor(message.key, `${CHANNEL_NAMES[message.channel]} · ${message.contact?.name ?? message.name}`, bot);
    if (!threadId) {
      await deps.reply(message.key, deps.lines.noBot(), null);
      return;
    }
    const channel = CHANNEL_NAMES[message.channel];
    const contact = message.contact;
    if (contact && !contact.canCommand) {
      deps.notice({ botId: bot.id, botName: bot.name, threadId, title: deps.lines.wrote(contact.name, channel), body: message.text });
      return;
    }
    const heading = contact
      ? `[${channel} · from your contact ${contact.name}, who may give you tasks. Your answer goes back to them on ${channel}.]`
      : `[${channel} · from the person. Your answer goes back to them on ${channel}.]`;
    await deps.startTurn({
      botId: bot.id, threadId, text: `${heading}\n${message.text}`,
      senderName: contact?.name ?? message.name, senderId: contact ? `contact:${contact.id}` : `${message.channel}:owner`, owner: !contact,
    });
  }

  /** Starts a turn of the main bot on the message's own thread, the way a chat message from the person does. Turns on
   * one thread run in order, so each ending answers the oldest message still waiting there. False when no main bot or
   * thread could take it. */
  async function listen(message: SpokenMessage): Promise<boolean> {
    const bot = deps.mainBot();
    const threadId = bot && threadFor(message.key, message.source, bot);
    if (!bot || !threadId) return false;
    const waiting = listeners.get(threadId) ?? [];
    waiting.push(message.answered);
    listeners.set(threadId, waiting);
    try {
      await deps.startTurn({
        botId: bot.id, threadId, senderName: message.source, senderId: `${message.key}:owner`, owner: true,
        text: `[${message.source} · spoken by the person. Your answer is read aloud to them: answer in their language in one short sentence of at most 20 words.]\n${message.text}`,
      });
    } catch (error) {
      waiting.splice(waiting.indexOf(message.answered), 1);
      throw error;
    }
    return true;
  }

  /** At the end of a turn in a thread a chat feeds, sends the bot's answer back to that chat. */
  async function turnEnded(event: { threadId: string; turnId?: string; ok: boolean }): Promise<void> {
    const said = deps.messages(event.threadId)
      .filter((line) => line.role === "bot" && line.kind === "text" && line.turnId === event.turnId && line.text?.trim())
      .map((line) => line.text!.trim());
    const listener = listeners.get(event.threadId)?.shift();
    if (listener) {
      if (!listeners.get(event.threadId)?.length) listeners.delete(event.threadId);
      listener(said.length || event.ok ? said : null);
      return;
    }
    const key = deps.threads.keyOf(event.threadId);
    if (!key) return;
    const bot = deps.mainBot();
    if (said.length) await deps.reply(key, said.join("\n\n"), bot?.name ?? null);
    else if (!event.ok) await deps.reply(key, deps.lines.failed(), bot?.name ?? null);
  }

  return { deliver, listen, turnEnded };
}
