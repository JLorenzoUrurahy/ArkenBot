import { Trash2 } from "lucide-react";

import type { FlowNode } from "../../../shared/flows";
import { t } from "@/lib/i18n";
import { Select } from "../Select";
import { FIELD } from "../task-board/TaskBoardDialogs";
import { stepKindLabel } from "./StepCard";

const LABEL = "flex flex-col gap-1 text-[12px] font-medium text-ink-secondary";

export function StepInspector({ step, bots, onChange, onDelete }: {
  step: FlowNode;
  bots: readonly { id: string; name: string }[];
  onChange: (step: FlowNode) => void;
  onDelete: () => void;
}) {
  return (
    <section aria-label={t("flows.inspector.title")} data-flow-inspector={step.id} className="flex flex-col gap-3">
      <header className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{stepKindLabel(step.kind)} · {step.id}</h2>
        {step.kind !== "start" && (
          <button type="button" className="ui-icon-button" aria-label={t("flows.inspector.delete")} title={t("flows.inspector.delete")} onClick={onDelete}><Trash2 size={15} /></button>
        )}
      </header>
      {step.kind === "start" && <p className="text-[13px] text-ink-secondary">{t("flows.inspector.start")}</p>}
      {step.kind === "bot" && (
        <>
          <label className={LABEL}>{t("flows.inspector.bot")}
            <Select size="sm" value={step.botId} data-flow-field="bot" onChange={(event) => onChange({ ...step, botId: event.target.value })}>
              <option value="">{t("flows.inspector.pickBot")}</option>
              {bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
            </Select>
          </label>
          <label className={LABEL}>{t("flows.inspector.prompt")}
            <textarea dir="auto" rows={5} className={FIELD} data-flow-field="prompt" value={step.prompt} onChange={(event) => onChange({ ...step, prompt: event.target.value })} />
          </label>
        </>
      )}
      {step.kind === "condition" && (
        <>
          <label className={LABEL}>{t("flows.inspector.look")}
            <textarea dir="auto" rows={2} className={FIELD} data-flow-field="text" value={step.text} onChange={(event) => onChange({ ...step, text: event.target.value })} />
          </label>
          <label className={LABEL}>{t("flows.inspector.contains")}
            <input dir="auto" className={FIELD} data-flow-field="contains" value={step.contains} onChange={(event) => onChange({ ...step, contains: event.target.value })} />
          </label>
        </>
      )}
      {step.kind === "approval" && (
        <label className={LABEL}>{t("flows.inspector.question")}
          <textarea dir="auto" rows={3} className={FIELD} data-flow-field="question" value={step.question} onChange={(event) => onChange({ ...step, question: event.target.value })} />
        </label>
      )}
      {step.kind === "end" && (
        <label className={LABEL}>{t("flows.inspector.output")}
          <textarea dir="auto" rows={3} className={FIELD} data-flow-field="output" value={step.output ?? ""}
            onChange={(event) => onChange(event.target.value ? { ...step, output: event.target.value } : { id: step.id, kind: "end", at: step.at })} />
        </label>
      )}
      {step.kind !== "start" && <p className="text-[12px] text-ink-tertiary">{t("flows.inspector.names")}</p>}
    </section>
  );
}
