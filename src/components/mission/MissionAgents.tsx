import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { BotAvatar } from "../Avatar";

type AgentState = "needs-you" | "working" | "idle" | "offline";

export function agentState(bot: Pick<Bot, "activity" | "busy" | "tasks">): AgentState {
  if (bot.activity === "waiting-on-you" || bot.tasks?.some((task) => task.activity === "waiting-on-you")) return "needs-you";
  if (bot.busy || bot.activity === "working") return "working";
  if (bot.activity === "dead" || bot.activity === "no-signal") return "offline";
  return "idle";
}

const TONE: Record<AgentState, string> = {
  "needs-you": "bg-warning/15 text-warning",
  working: "bg-accent/15 text-accent-text",
  idle: "bg-ink/[0.06] text-ink-secondary",
  offline: "bg-danger/15 text-danger",
};
const RANK: Record<AgentState, number> = { "needs-you": 0, working: 1, offline: 2, idle: 3 };

export function MissionAgents({ bots }: { bots: readonly Bot[] }) {
  const dispatch = useStoreDispatch();
  const rows = bots.map((bot) => ({ bot, state: agentState(bot), busyTasks: bot.tasks?.filter((task) => task.activity === "working" || task.activity === "waiting-on-you") ?? [] }))
    .sort((a, b) => RANK[a.state] - RANK[b.state] || a.bot.name.localeCompare(b.bot.name));
  return (
    <ul className="flex max-w-2xl flex-col divide-y divide-hairline/40 rounded-xl border border-hairline/50 bg-card" data-mission-agents="">
      {rows.map(({ bot, state, busyTasks }) => (
        <li key={bot.id} data-mission-agent={bot.id} data-mission-agent-state={state}>
          <button type="button" onClick={() => dispatch({ type: "select", id: bot.id })} className="flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-ink/[0.04]">
            <BotAvatar bot={bot} size={32} animated={false} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] font-medium text-ink">{bot.name}</span>
              <span className="truncate text-[12px] text-ink-tertiary">{busyTasks.map((task) => task.title).filter(Boolean).join(" · ") || t("mission.agents.noWork")}</span>
            </span>
            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", TONE[state])}>{t(`mission.agents.state.${state}`)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
