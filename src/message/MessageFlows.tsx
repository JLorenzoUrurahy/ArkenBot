import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, Play, Workflow } from "lucide-react";

import type { Flow, FlowRun } from "../../shared/flows";
import { t } from "@/lib/i18n";
import { api, ApiError } from "@/state/api";
import { runStatusLabel } from "@/components/flows/FlowRuns";

const POLL_MS = 8000;
const HEADER_BUTTON = "flex size-10 items-center justify-center rounded-full text-[var(--messenger-brand-ink)] active:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60";
const PRIMARY = "rounded-full bg-[var(--messenger-accent)] px-4 py-2 text-[14px] font-semibold text-[var(--messenger-accent-ink)] disabled:opacity-50";
const SECONDARY = "rounded-full border border-[var(--messenger-line)] px-4 py-2 text-[14px] font-medium text-[var(--messenger-ink)]";

/** Flow runs for the phone, refreshed while the page is open; `allowed` turns false when this session may not see flows. */
export function useFlowRuns(on: boolean) {
  const [runs, setRuns] = useState<FlowRun[]>([]);
  const [allowed, setAllowed] = useState(false);
  const load = useCallback(() => api<{ runs: FlowRun[] }>("/api/flow-runs", { background: true }).then(
    (answer) => { setRuns(answer.runs); setAllowed(true); },
    (error: unknown) => { if (error instanceof ApiError && (error.status === 401 || error.status === 403)) setAllowed(false); },
  ), []);
  useEffect(() => {
    if (!on) return;
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [on, load]);
  return { runs, allowed, reload: load };
}

export function WaitingFlows({ runs, onChanged }: { runs: readonly FlowRun[]; onChanged: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const waiting = runs.filter((run) => run.status === "waiting" && run.waiting);
  if (waiting.length === 0) return null;
  const answer = (run: FlowRun, approved: boolean) => api(`/api/flow-runs/${run.id}/answer`, { method: "POST", body: JSON.stringify({ approved }) })
    .then(() => { setProblem(null); onChanged(); }, () => setProblem(t("message.flows.answerFailed")));
  return (
    <section aria-label={t("message.flows.waiting")} className="flex flex-col gap-2 border-b border-[var(--messenger-line)] bg-[var(--messenger-wall)] px-3 py-3">
      <h2 className="px-1 text-[13px] font-semibold text-[var(--messenger-muted)]">{t("message.flows.waiting")}</h2>
      {waiting.map((run) => (
        <article key={run.id} data-messenger-flow-waiting={run.id} className="flex flex-col gap-2 rounded-2xl bg-[var(--messenger-surface)] p-3 shadow-sm">
          <p className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--messenger-accent)]"><Workflow size={14} aria-hidden="true" />{run.flowName}</p>
          <p dir="auto" className="break-words text-[15px] text-[var(--messenger-ink)]">{run.waiting!.question}</p>
          {run.steps.findLast((step) => step.kind === "bot" && step.output)?.output && (
            <p dir="auto" className="line-clamp-4 whitespace-pre-wrap break-words rounded-xl bg-[var(--messenger-wall)] p-2 text-[13px] text-[var(--messenger-muted)]">
              {run.steps.findLast((step) => step.kind === "bot" && step.output)!.output}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" className={PRIMARY} data-messenger-flow-approve="" onClick={() => void answer(run, true)}>{t("flows.run.approve")}</button>
            <button type="button" className={SECONDARY} data-messenger-flow-reject="" onClick={() => void answer(run, false)}>{t("flows.run.reject")}</button>
          </div>
        </article>
      ))}
      {problem && <p role="alert" className="px-1 text-[13px] text-danger">{problem}</p>}
    </section>
  );
}

export function FlowsButton({ onClick }: { onClick: () => void }) {
  return <button type="button" data-messenger-flows onClick={onClick} className={HEADER_BUTTON} aria-label={t("sidebar.nav.flows")} title={t("sidebar.nav.flows")}><Workflow size={20} aria-hidden="true" /></button>;
}

export function MessageFlowLauncher({ runs, onBack, onChanged }: { runs: readonly FlowRun[]; onBack: () => void; onChanged: () => void }) {
  const [flows, setFlows] = useState<Flow[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { void api<{ flows: Flow[] }>("/api/flows").then((answer) => setFlows(answer.flows), () => setFlows([])); }, []);
  const flow = flows?.find((one) => one.id === picked) ?? null;
  const start = async () => {
    if (!flow) return;
    setBusy(true);
    try {
      await api(`/api/flows/${flow.id}/run`, { method: "POST", body: JSON.stringify({ input }) });
      setInput("");
      setProblem(null);
      onChanged();
    } catch {
      setProblem(t("message.flows.runFailed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <header className="flex shrink-0 items-center gap-1 bg-[var(--messenger-brand)] pb-3 pe-4 ps-1 pt-[max(env(safe-area-inset-top),12px)] text-[var(--messenger-brand-ink)]">
        <button type="button" data-messenger-flows-back onClick={flow ? () => setPicked(null) : onBack} className={HEADER_BUTTON} aria-label={t("message.back")} title={t("message.back")}><ChevronLeft size={24} aria-hidden="true" /></button>
        <h1 className="min-w-0 flex-1 truncate text-[18px] font-semibold">{flow ? flow.name : t("sidebar.nav.flows")}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--messenger-surface)]">
        {!flow && flows && flows.length === 0 && <p className="px-6 py-10 text-center text-[14px] text-[var(--messenger-muted)]">{t("message.flows.none")}</p>}
        {!flow && flows && flows.length > 0 && (
          <ul data-messenger-flow-list="">
            {flows.map((one) => (
              <li key={one.id}>
                <button type="button" data-messenger-flow={one.id} onClick={() => setPicked(one.id)} className="flex w-full items-center gap-3 border-b border-[var(--messenger-line)] px-4 py-3 text-start active:bg-[var(--messenger-search)]">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--messenger-out)] text-[var(--messenger-accent)]"><Workflow size={20} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1 truncate text-[16px] font-semibold">{one.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {flow && (
          <div className="flex flex-col gap-3 p-4">
            <label className="flex flex-col gap-1 text-[13px] font-medium text-[var(--messenger-muted)]">{t("flows.run.inputLabel")}
              <textarea dir="auto" rows={4} data-messenger-flow-input="" value={input} onChange={(event) => setInput(event.target.value)}
                className="rounded-2xl bg-[var(--messenger-search)] px-3 py-2 text-[16px] text-[var(--messenger-ink)] outline-none focus:ring-2 focus:ring-[var(--messenger-accent)]" />
            </label>
            <button type="button" className={`${PRIMARY} flex items-center justify-center gap-2 self-start`} data-messenger-flow-run="" disabled={busy} onClick={() => void start()}>
              <Play size={16} aria-hidden="true" />{t("message.flows.run")}
            </button>
            {problem && <p role="alert" className="text-[13px] text-danger">{problem}</p>}
            <ul className="flex flex-col gap-2" data-messenger-flow-runs="">
              {runs.filter((run) => run.flowId === flow.id).slice(0, 10).map((run) => (
                <li key={run.id} data-messenger-flow-run-status={run.status} className="rounded-2xl bg-[var(--messenger-wall)] p-3 text-[14px]">
                  <p className="font-semibold">{runStatusLabel(run.status)}</p>
                  {run.output && <p dir="auto" className="mt-1 line-clamp-6 whitespace-pre-wrap break-words text-[var(--messenger-ink)]">{run.output}</p>}
                  {run.error && <p className="mt-1 text-danger">{run.error}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </>
  );
}
