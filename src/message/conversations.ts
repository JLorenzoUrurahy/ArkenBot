import { isPlaceId } from "@/lib/place-chat";
import { botUnreadCount } from "@/lib/bot-unread";
import { splitTranscriptAttachments } from "@/lib/composer-attachments";
import type { Bot, Group, Message } from "@/state/store";

export type ConversationStatus = "needs-you" | "working" | "unread" | "idle";

export interface Conversation {
  id: string;
  kind: "bot" | "room";
  name: string;
  status: ConversationStatus;
  at: number;
  /** The newest thing said in the conversation the app holds, or the open thread's title. */
  preview: string;
  bot?: Bot;
  group?: Group;
}

/** The newest line someone said, without its attachment tags; a line that was only attachments reads as their names. */
export function lastSaid(messages: readonly Message[] | undefined): string {
  const said = messages?.findLast((message) => message.kind === "text" && (message.text?.trim() || message.attachments?.length));
  if (!said) return "";
  const { display, images, files } = splitTranscriptAttachments(said.text ?? "");
  const named = [...images, ...files].map((attachment) => attachment.name);
  return (display || named.join(", ") || (said.attachments?.length ? "🎤" : "")).replace(/\s+/g, " ").slice(0, 160);
}

const openTitle = (tasks: readonly { threadId: string; title?: string }[] | undefined, threadId: string | undefined) =>
  tasks?.find((task) => task.threadId === threadId)?.title ?? "";

type Stamped = { updatedAt?: number; createdAt?: number };

const newest = (tasks: readonly Stamped[] | undefined, floor = 0): number =>
  (tasks ?? []).reduce((at, task) => Math.max(at, task.updatedAt ?? task.createdAt ?? 0), floor);

function botStatus(bot: Bot): ConversationStatus {
  if (bot.activity === "waiting-on-you" || bot.tasks?.some((task) => task.activity === "waiting-on-you")) return "needs-you";
  if (bot.busy || bot.activity === "working") return "working";
  return botUnreadCount(bot) > 0 ? "unread" : "idle";
}

function roomStatus(group: Group): ConversationStatus {
  if (group.working || group.busyBotId) return "working";
  return group.unread ? "unread" : "idle";
}

const RANK: Record<ConversationStatus, number> = { "needs-you": 0, working: 1, unread: 2, idle: 3 };

/** Every bot and room the person talks with, those waiting on them first, then the newest. Bot-to-bot channels and
 * the places of other computers stay in the full app. */
export function conversations(bots: readonly Bot[], groups: readonly Group[], query = ""): Conversation[] {
  const wanted = query.trim().toLocaleLowerCase();
  const rows: Conversation[] = [
    ...bots.filter((bot) => !bot.hidden && !isPlaceId(bot.id)).map((bot): Conversation => ({
      id: bot.id, kind: "bot", name: bot.name, status: botStatus(bot), at: newest(bot.tasks), preview: lastSaid(bot.messages) || openTitle(bot.tasks, bot.threadId), bot,
    })),
    ...groups.filter((group) => !group.dm).map((group): Conversation => ({
      id: group.id, kind: "room", name: group.name, status: roomStatus(group), at: newest(group.tasks, group.createdAt), preview: lastSaid(group.messages) || openTitle(group.tasks, group.threadId), group,
    })),
  ];
  return rows
    .filter((row) => !wanted || row.name.toLocaleLowerCase().includes(wanted))
    .sort((a, b) => RANK[a.status] - RANK[b.status] || b.at - a.at || a.name.localeCompare(b.name));
}
