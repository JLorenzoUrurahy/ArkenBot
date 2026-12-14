import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { FlowRun, FlowRunStatus } from "../../../shared/flows";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { problemText } from "../cofres/problem-text";
import { FlowRunCard } from "../flows/FlowRuns";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageHeader } from "../ToolPageShell";
import { MissionAgents } from "./MissionAgents";
import { MissionCapabilities } from "./MissionCapabilities";

type Tab = "runs" | "agents" | "capabilities";
const TABS: Tab[] = ["runs", "agents", "capabilities"];
const RANK: Record<FlowRunStatus, number> = { waiting: 0, running: 1, failed: 2, done: 3, cancelled: 3 };
const POLL_MS = 4000;

export function sortedRuns(runs: readonly FlowRun[]): FlowRun[] {
  return [...runs].sort((a, b) => RANK[a.status] - RANK[b.status] || b.startedAt - a.startedAt);
}

export function MissionControlPage() {
  const dispatch = useStoreDispatch();
  const back = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<Tab>("runs");
  const [runs, setRuns] = useState<FlowRun[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const bots = useStoreSelector((state) => state.bots);
  const shownBots = useMemo(() => bots.filter((bot) => !bot.hidden), [bots]);

  const load = useCallback(() => api<{ runs: FlowRun[] }>("/api/flow-runs", { background: true }).then((answer) => setRuns(answer.runs), (error) => setProblem(problemText(error))), []);
  useEffect(() => { back.current?.focus(); void load(); }, [load]);
  const live = runs?.some((run) => run.status === "running" || run.status === "waiting") ?? false;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [live, load]);

  const answer = (run: FlowRun, approved: boolean) => api(`/api/flow-runs/${run.id}/answer`, { method: "POST", body: JSON.stringify({ approved }) }).then(load, (error) => setProblem(problemText(error)));
  const cancel = (run: FlowRun) => api(`/api/flow-runs/${run.id}/cancel`, { method: "POST" }).then(load, (error) => setProblem(problemText(error)));
  const waiting = runs?.filter((run) => run.status === "waiting").length ?? 0;

  return (
    <ToolPage label={t("mission.title")}>
      <ToolPageHeader backLabel={t("flows.back")} backRef={back} onBack={() => dispatch({ type: "showChat" })}>
        <h1 className={TOOL_PAGE_TITLE}>{t("mission.title")}</h1>
        <div role="tablist" aria-label={t("mission.title")} className="flex gap-1">
          {TABS.map((one) => (
            <button key={one} type="button" role="tab" aria-selected={tab === one} data-mission-tab={one} onClick={() => setTab(one)}
              className={cn("ui-button ui-button-sm", tab === one ? "bg-ink/[0.1] font-semibold text-ink" : "text-ink-secondary")}>
              {t(`mission.tab.${one}`)}{one === "runs" && waiting > 0 ? ` · ${waiting}` : ""}
            </button>
          ))}
        </div>
      </ToolPageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4" role="tabpanel">
        {problem && <p role="alert" className="mb-3 text-[13px] text-danger">{problem}</p>}
        {tab === "runs" && (
          runs && runs.length === 0
            ? (
              <div className="flex flex-col items-start gap-2 text-[14px] text-ink-secondary">
                <p>{t("mission.runs.empty")}</p>
                <button type="button" className="ui-button ui-button-sm" onClick={() => dispatch({ type: "showFlows" })}>{t("sidebar.nav.flows")}</button>
              </div>
            )
            : (
              <ul className="flex max-w-2xl flex-col gap-2" data-mission-runs="">
                {sortedRuns(runs ?? []).map((run) => (
                  <li key={run.id} className="flex flex-col gap-1">
                    <span className="px-1 text-[12px] font-medium text-ink-secondary">{run.flowName}</span>
                    <ul><FlowRunCard run={run} onAnswer={answer} onCancel={cancel} /></ul>
                  </li>
                ))}
              </ul>
            )
        )}
        {tab === "agents" && <MissionAgents bots={shownBots} />}
        {tab === "capabilities" && <MissionCapabilities bots={shownBots} />}
      </div>
    </ToolPage>
  );
}
