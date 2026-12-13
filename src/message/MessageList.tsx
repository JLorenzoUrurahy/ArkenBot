import { useMemo, useState } from "react";
import { Search, Users } from "lucide-react";
import { BotAvatar } from "@/components/Avatar";
import { threadUpdatedLabel } from "@/components/SidebarThreadRow";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useSharedClock } from "@/lib/shared-clock";
import type { Bot, Group } from "@/state/store";
import { conversations, type Conversation, type ConversationStatus } from "./conversations";

const STATUS_LINE: Record<ConversationStatus, (() => string) | null> = {
  "needs-you": () => t("message.status.needsYou"),
  working: () => t("message.status.working"),
  unread: () => t("message.status.unread"),
  idle: null,
};

export function MessageList({ bots, groups, onOpen }: { bots: readonly Bot[]; groups: readonly Group[]; onOpen: (row: Conversation) => void }) {
  const [query, setQuery] = useState("");
  const rows = useMemo(() => conversations(bots, groups, query), [bots, groups, query]);
  const now = useSharedClock(60_000);
  return <div className="flex min-h-0 flex-1 flex-col">
    <label className="mx-4 mb-2 flex h-10 shrink-0 items-center gap-2 rounded-full bg-ink/[0.045] px-3.5 ring-[0.5px] ring-ink/[0.12] focus-within:ring-ink/30">
      <Search size={16} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} dir="auto"
        placeholder={t("message.search")} aria-label={t("message.search")}
        className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-tertiary [&::-webkit-search-cancel-button]:hidden" />
    </label>
    <ul data-message-list className="min-h-0 flex-1 overflow-y-auto pb-4">
      {rows.length === 0 && <li className="px-6 py-10 text-center text-[14px] text-ink-secondary">{query ? t("message.noMatch") : t("message.empty")}</li>}
      {rows.map((row) => <li key={row.id}>
        <button type="button" data-message-row={row.id} onClick={() => onOpen(row)}
          className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-raised/70 focus-visible:bg-raised/70 focus-visible:outline-none">
          {row.bot ? <BotAvatar bot={row.bot} size={48} animated={false} /> : <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-raised text-ink-secondary"><Users size={20} aria-hidden="true" /></span>}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-hairline/30 pb-2.5">
            <span className="flex items-baseline gap-2">
              <span dir="auto" className={cn("min-w-0 flex-1 truncate text-[15px] text-ink", row.status !== "idle" ? "font-semibold" : "font-medium")}>{row.name}</span>
              {row.at > 0 && <span className="shrink-0 text-[12px] text-ink-tertiary">{threadUpdatedLabel(row.at, now)}</span>}
            </span>
            <span className="flex items-center gap-2">
              <span className={cn("min-w-0 flex-1 truncate text-[13px]", row.status === "needs-you" ? "text-accent" : "text-ink-secondary")}>
                {STATUS_LINE[row.status]?.() ?? (row.kind === "room" ? t("message.room") : t("message.bot"))}
              </span>
              {row.status !== "idle" && <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-full", row.status === "working" ? "bg-success" : "bg-accent")} />}
            </span>
          </span>
        </button>
      </li>)}
    </ul>
  </div>;
}
