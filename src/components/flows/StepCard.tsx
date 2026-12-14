import { createContext, memo, useContext } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Bot, Flag, GitBranch, Play, UserCheck } from "lucide-react";

import type { FlowBranch, FlowNode, FlowNodeKind } from "../../../shared/flows";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { STEP_EXITS, type StepNode } from "./flow-graph";

export const BotNames = createContext<ReadonlyMap<string, string>>(new Map());

const ICONS: Record<FlowNodeKind, typeof Bot> = { start: Play, bot: Bot, condition: GitBranch, approval: UserCheck, end: Flag };

export function stepKindLabel(kind: FlowNodeKind): string {
  return t(`flows.kind.${kind}`);
}

export function branchLabel(branch: FlowBranch): string {
  return t(`flows.branch.${branch}`);
}

function summary(step: FlowNode, bots: ReadonlyMap<string, string>): string {
  if (step.kind === "bot") return step.botId ? bots.get(step.botId) ?? step.botId : t("flows.step.noBot");
  if (step.kind === "condition") return step.contains ? t("flows.step.contains", { words: step.contains }) : t("flows.step.noWords");
  if (step.kind === "approval") return step.question || t("flows.step.noQuestion");
  if (step.kind === "end") return step.output ? t("flows.step.withOutput") : t("flows.step.lastReply");
  return t("flows.step.input");
}

export const StepCard = memo(function StepCard({ data, selected }: NodeProps<StepNode>) {
  const bots = useContext(BotNames);
  const { step } = data;
  const Icon = ICONS[step.kind];
  const exits = STEP_EXITS[step.kind];
  return (
    <div data-flow-step={step.id} className={cn("w-56 rounded-xl border bg-card px-3 py-2.5 shadow-sm", selected ? "border-accent" : "border-hairline/60")}>
      {step.kind !== "start" && <Handle type="target" position={Position.Top} />}
      <div className="flex items-center gap-2">
        <Icon size={15} className="shrink-0 text-ink-secondary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{stepKindLabel(step.kind)}</span>
        <span className="shrink-0 text-[11px] text-ink-tertiary">{step.id}</span>
      </div>
      <p dir="auto" className="mt-1 line-clamp-2 break-words text-[12px] text-ink-secondary">{summary(step, bots)}</p>
      {exits.length === 2 && (
        <div className="mt-2 flex justify-between text-[11px] text-ink-tertiary">
          {exits.map((branch) => <span key={branch}>{branchLabel(branch!)}</span>)}
        </div>
      )}
      {exits.length === 1 && <Handle type="source" position={Position.Bottom} />}
      {exits.length === 2 && exits.map((branch, index) => (
        <Handle key={branch} id={branch} type="source" position={Position.Bottom} style={{ left: index === 0 ? "25%" : "75%" }} />
      ))}
    </div>
  );
});
