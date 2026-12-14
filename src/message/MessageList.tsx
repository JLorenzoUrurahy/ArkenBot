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
  unread: null,
  idle: null,
};

export function MessageList({ bots, groups, onOpen }: { bots: readonly Bot[]; groups: readonly Group[]; onOpen: (row: Conversation) => void }) {
  const [query, setQuery] = useState("");
  const rows = useMemo(() => conversations(bots, groups, query), [bots, groups, query]);
  const now = useSharedClock(60_000);
  return <div className="flex min-h-0 flex-1 flex-col bg-[var(--messenger-surface)]">
    <label className="mx-3 my-2.5 flex h-10 shrink-0 items-center gap-2 rounded-full bg-[var(--messenger-search)] px-3.5 focus-within:ring-2 focus-within:ring-[var(--messenger-accent)]/40">
      <Search size={16} aria-hidden="true" className="shrink-0 text-[var(--messenger-muted)]" />
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} dir="auto"
        placeholder={t("message.search")} aria-label={t("message.search")}
        className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--messenger-ink)] outline-none placeholder:text-[var(--messenger-muted)] [&::-webkit-search-cancel-button]:hidden" />
    </label>
    <ul data-message-list className="min-h-0 flex-1 overflow-y-auto pb-4">
      {rows.length === 0 && <li className="px-6 py-10 text-center text-[14px] text-[var(--messenger-muted)]">{query ? t("message.noMatch") : t("message.empty")}</li>}
      {rows.map((row) => {
        const attention = row.status !== "idle";
        const status = STATUS_LINE[row.status]?.();
        return <li key={row.id}>
          <button type="button" data-message-row={row.id} onClick={() => onOpen(row)}
            className="flex w-full items-center gap-3 ps-3 text-start active:bg-[var(--messenger-search)] focus-visible:bg-[var(--messenger-search)] focus-visible:outline-none">
            {row.bot ? <BotAvatar bot={row.bot} size={48} animated={false} />
              : <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-[var(--messenger-brand-soft)] text-[var(--messenger-brand-ink)]"><Users size={22} aria-hidden="true" /></span>}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-[var(--messenger-line)] py-3 pe-3">
              <span className="flex items-baseline gap-2">
                <span dir="auto" className="min-w-0 flex-1 truncate text-[16px] font-semibold text-[var(--messenger-ink)]">{row.name}</span>
                {row.at > 0 && <span className={cn("shrink-0 text-[12px]", attention ? "font-semibold text-[var(--messenger-unread)]" : "text-[var(--messenger-muted)]")}>{threadUpdatedLabel(row.at, now)}</span>}
              </span>
              <span className="flex items-center gap-2">
                <span dir="auto" data-message-preview className={cn("min-w-0 flex-1 truncate text-[14px]", status ? "font-medium text-[var(--messenger-accent)]" : "text-[var(--messenger-muted)]")}>
                  {status ?? (row.preview || (row.kind === "room" ? t("message.room") : t("message.bot")))}
                </span>
                {attention && <span aria-label={status ?? t("message.status.unread")} className="size-2.5 shrink-0 rounded-full bg-[var(--messenger-unread)]" />}
              </span>
            </span>
          </button>
        </li>;
      })}
    </ul>
  </div>;
}
