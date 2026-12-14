import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import type { FlowRun, FlowRunStatus } from "../../../shared/flows";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { branchLabel, stepKindLabel } from "./StepCard";

const TONE: Record<FlowRunStatus, string> = {
  running: "text-accent-text",
  waiting: "text-warning",
  done: "text-success",
  failed: "text-danger",
  cancelled: "text-ink-tertiary",
};

function when(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

export function runStatusLabel(status: FlowRunStatus): string {
  return t(`flows.run.status.${status}`);
}

export function FlowRunCard({ run, onAnswer, onCancel }: {
  run: FlowRun;
  onAnswer: (run: FlowRun, approved: boolean) => void;
  onCancel: (run: FlowRun) => void;
}) {
  const [picked, setOpen] = useState<boolean | null>(null);
  const open = picked ?? run.status === "waiting";
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <li data-flow-run={run.id} data-flow-run-status={run.status} className="rounded-xl border border-hairline/50 bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-ink/[0.04]">
        <Chevron size={14} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
        <span className={cn("text-[12px] font-semibold", TONE[run.status])}>{runStatusLabel(run.status)}</span>
        <span className="min-w-0 flex-1 truncate text-end text-[12px] text-ink-tertiary">{when(run.startedAt)}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-hairline/40 px-3 py-2 text-[12px]">
          {run.input && <p dir="auto" className="break-words text-ink-secondary"><span className="font-medium text-ink">{t("flows.run.input")}</span> {run.input}</p>}
          <ol className="flex flex-col gap-1.5">
            {run.steps.map((step, index) => (
              <li key={`${step.nodeId}-${index}`} className="flex flex-col gap-0.5">
                <span className="text-ink">{stepKindLabel(step.kind)} · {step.nodeId}{step.branch ? ` → ${branchLabel(step.branch)}` : ""}</span>
                {step.error && <span className="text-danger">{step.error}</span>}
                {step.output && step.kind === "bot" && <span dir="auto" className="line-clamp-4 whitespace-pre-wrap break-words text-ink-secondary">{step.output}</span>}
              </li>
            ))}
          </ol>
          {run.status === "waiting" && run.waiting && (
            <div className="flex flex-col gap-2 rounded-lg bg-ink/[0.04] p-2" data-flow-approval="">
              <p dir="auto" className="break-words font-medium text-ink">{run.waiting.question}</p>
              <div className="flex gap-2">
                <button type="button" className="ui-button ui-button-sm ui-button-primary" data-flow-approve="" onClick={() => onAnswer(run, true)}>{t("flows.run.approve")}</button>
                <button type="button" className="ui-button ui-button-sm" data-flow-reject="" onClick={() => onAnswer(run, false)}>{t("flows.run.reject")}</button>
              </div>
            </div>
          )}
          {run.output && <p dir="auto" className="whitespace-pre-wrap break-words text-ink"><span className="font-medium">{t("flows.run.output")}</span> {run.output}</p>}
          {run.error && <p className="text-danger">{run.error}</p>}
          {(run.status === "running" || run.status === "waiting") && (
            <button type="button" className="ui-button ui-button-sm self-start" onClick={() => onCancel(run)}>{t("flows.run.cancel")}</button>
          )}
        </div>
      )}
    </li>
  );
}
