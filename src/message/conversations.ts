import { isPlaceId } from "@/lib/place-chat";
import { botUnreadCount } from "@/lib/bot-unread";
import type { Bot, Group } from "@/state/store";

export type ConversationStatus = "needs-you" | "working" | "unread" | "idle";

export interface Conversation {
  id: string;
  kind: "bot" | "room";
  name: string;
  status: ConversationStatus;
  at: number;
  bot?: Bot;
  group?: Group;
}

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
      id: bot.id, kind: "bot", name: bot.name, status: botStatus(bot), at: newest(bot.tasks), bot,
    })),
    ...groups.filter((group) => !group.dm).map((group): Conversation => ({
      id: group.id, kind: "room", name: group.name, status: roomStatus(group), at: newest(group.tasks, group.createdAt), group,
    })),
  ];
  return rows
    .filter((row) => !wanted || row.name.toLocaleLowerCase().includes(wanted))
    .sort((a, b) => RANK[a.status] - RANK[b.status] || b.at - a.at || a.name.localeCompare(b.name));
}
