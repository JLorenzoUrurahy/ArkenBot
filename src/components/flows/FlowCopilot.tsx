import { useState } from "react";
import { Sparkles } from "lucide-react";

import { COPILOT_DESCRIPTION_MAX } from "../../../shared/flow-copilot";
import type { FlowEdge, FlowNode } from "../../../shared/flows";
import { t } from "@/lib/i18n";
import { api, ApiError } from "@/state/api";
import { problemText } from "../cofres/problem-text";
import { Select } from "../Select";
import { FIELD } from "../task-board/TaskBoardDialogs";

export type CopilotDraft = { name: string; nodes: FlowNode[]; edges: FlowEdge[] };

const LABEL = "flex flex-col gap-1 text-[12px] font-medium text-ink-secondary";

export function FlowCopilot({ bots, onDraft }: {
  bots: readonly { id: string; name: string }[];
  onDraft: (draft: CopilotDraft, problems: string[]) => void;
}) {
  const [botId, setBotId] = useState(bots[0]?.id ?? "");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chosen = bots.some((bot) => bot.id === botId) ? botId : bots[0]?.id ?? "";

  const draft = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api<{ draft: CopilotDraft; problems: string[] }>("/api/flows/draft", {
        method: "POST", body: JSON.stringify({ botId: chosen, description }), timeoutMs: 31 * 60_000,
      });
      onDraft(answer.draft, answer.problems);
    } catch (error) {
      const problems = error instanceof ApiError && Array.isArray(error.body?.problems) ? error.body.problems.filter((one): one is string => typeof one === "string") : [];
      setProblem(problems[0] ?? problemText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={t("flows.copilot.title")} data-flow-copilot="" className="flex flex-col gap-2 rounded-xl bg-ink/[0.03] p-3">
      <h2 className="flex items-center gap-1.5 text-[14px] font-semibold text-ink"><Sparkles size={15} aria-hidden="true" />{t("flows.copilot.title")}</h2>
      <label className={LABEL}>{t("flows.copilot.describe")}
        <textarea dir="auto" rows={4} maxLength={COPILOT_DESCRIPTION_MAX} className={FIELD} data-flow-copilot-text="" value={description}
          placeholder={t("flows.copilot.example")} onChange={(event) => setDescription(event.target.value)} />
      </label>
      <label className={LABEL}>{t("flows.copilot.bot")}
        <Select size="sm" value={chosen} data-flow-copilot-bot="" onChange={(event) => setBotId(event.target.value)}>
          {bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
        </Select>
      </label>
      {problem && <p role="alert" className="text-[12px] text-danger">{problem}</p>}
      <button type="button" className="ui-button ui-button-sm self-start" data-flow-copilot-go="" disabled={busy || !description.trim() || !chosen} onClick={() => void draft()}>
        {busy ? t("flows.copilot.working") : t("flows.copilot.go")}
      </button>
      <p className="text-[12px] text-ink-tertiary">{t("flows.copilot.note")}</p>
    </section>
  );
}
