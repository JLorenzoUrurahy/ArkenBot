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
  reply(key: string, text: string, botName: string | null): Promise<void>;
  lines: { noBot(): string; failed(): string; wrote(name: string, channel: string): string };
}

const CHANNEL_NAMES: Record<InboundMessage["channel"], string> = { telegram: "Telegram", whatsapp: "WhatsApp" };

export function createInbound(deps: InboundDeps) {
  function threadFor(message: InboundMessage, bot: { id: string; name: string }): string | null {
    const known = deps.threads.get(message.key);
    if (known && deps.botOfThread(known) === bot.id) return known;
    const created = deps.createThread(bot.id, `${CHANNEL_NAMES[message.channel]} · ${message.contact?.name ?? message.name}`);
    if (created) deps.threads.set(message.key, created);
    return created;
  }

  async function deliver(message: InboundMessage): Promise<void> {
    const bot = deps.mainBot();
    if (!bot) {
      await deps.reply(message.key, deps.lines.noBot(), null);
      return;
    }
    const threadId = threadFor(message, bot);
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

  /** At the end of a turn in a thread a chat feeds, sends the bot's answer back to that chat. */
  async function turnEnded(event: { threadId: string; turnId?: string; ok: boolean }): Promise<void> {
    const key = deps.threads.keyOf(event.threadId);
    if (!key) return;
    const bot = deps.mainBot();
    const said = deps.messages(event.threadId)
      .filter((line) => line.role === "bot" && line.kind === "text" && line.turnId === event.turnId && line.text?.trim())
      .map((line) => line.text!.trim());
    if (said.length) await deps.reply(key, said.join("\n\n"), bot?.name ?? null);
    else if (!event.ok) await deps.reply(key, deps.lines.failed(), bot?.name ?? null);
  }

  return { deliver, turnEnded };
}
