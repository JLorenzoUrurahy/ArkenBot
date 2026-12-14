import { useEffect, useMemo, useState } from "react";
import { Lock } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import type { Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { capabilityRow, type Grant } from "./capabilities";

const GRANT_TONE: Record<Grant, string> = {
  allowed: "bg-success/15 text-success",
  read: "bg-warning/15 text-warning",
  blocked: "bg-ink/[0.06] text-ink-tertiary",
};
const CELL = "px-2 py-2 align-middle";

function GrantChip({ grant }: { grant: Grant }) {
  return <span className={cn("inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", GRANT_TONE[grant])}>{t(`mission.grant.${grant}`)}</span>;
}

export function MissionCapabilities({ bots }: { bots: readonly Bot[] }) {
  const dispatch = useStoreDispatch();
  const [servers, setServers] = useState<{ name: string; enabled: boolean }[]>([]);
  useEffect(() => {
    void api<{ servers: { name: string; enabled: boolean }[] }>("/api/mcp/servers", { background: true }).then((answer) => setServers(answer.servers ?? []), () => setServers([]));
  }, []);
  const rows = useMemo(() => bots.map((bot) => capabilityRow(bot, servers)), [bots, servers]);
  const apps = useMemo(() => [...new Set(rows.flatMap((row) => Object.keys(row.apps)))].sort(), [rows]);
  return (
    <div className="flex flex-col gap-3">
      <p className="max-w-2xl text-[13px] text-ink-secondary">{t("mission.capabilities.intro")}</p>
      <div className="overflow-x-auto rounded-xl border border-hairline/50 bg-card">
        <table className="w-full border-collapse text-[12px]" data-mission-capabilities="">
          <thead>
            <tr className="border-b border-hairline/40 text-start text-ink-secondary">
              <th scope="col" className={cn(CELL, "text-start font-medium")}>{t("mission.capabilities.bot")}</th>
              <th scope="col" className={cn(CELL, "text-start font-medium")}>{t("mission.capabilities.approval")}</th>
              <th scope="col" className={cn(CELL, "text-start font-medium")}>{t("mission.capabilities.sends")}</th>
              <th scope="col" className={cn(CELL, "text-start font-medium")}>{t("mission.capabilities.native")}</th>
              {servers.map((server) => <th key={server.name} scope="col" className={cn(CELL, "text-start font-medium")}>{server.name}</th>)}
              {apps.map((app) => <th key={app} scope="col" className={cn(CELL, "text-start font-medium")}>{app}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-mission-capability={row.id} className="border-b border-hairline/30 last:border-0">
                <th scope="row" className={cn(CELL, "text-start font-medium text-ink")}>
                  <button type="button" className="inline-flex items-center gap-1.5 hover:underline" onClick={() => dispatch({ type: "toggleSettings", botId: row.id, open: true, section: "permissions" })}>
                    {row.name}
                    {row.confidential && <Lock size={12} className="text-ink-tertiary" aria-label={t("mission.capabilities.confidential")} />}
                  </button>
                </th>
                <td className={cn(CELL, "text-ink")}>{t(`approvalMode.${row.approval}.chip`)}</td>
                <td className={CELL}><span className={cn("inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", row.sends === "allow" ? GRANT_TONE.allowed : GRANT_TONE.read)}>{t(`mission.sends.${row.sends}`)}</span></td>
                <td className={cn(CELL, "text-ink-secondary")}>{row.nativeLimited || row.toolsOff ? t("mission.capabilities.limited", { count: row.toolsOff }) : t("mission.capabilities.all")}</td>
                {servers.map((server) => <td key={server.name} className={CELL}><GrantChip grant={row.servers[server.name] ?? "blocked"} /></td>)}
                {apps.map((app) => <td key={app} className={CELL}><GrantChip grant={row.apps[app] ?? "blocked"} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-ink-tertiary">{t("mission.capabilities.legend")}</p>
    </div>
  );
}
