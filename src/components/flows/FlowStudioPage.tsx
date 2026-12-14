import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Background, Controls, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, useReactFlow, type Connection, type Edge } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Bot, Flag, GitBranch, ListTree, Plus, Trash2, UserCheck } from "lucide-react";

import type { Flow, FlowBranch, FlowNode, FlowNodeKind, FlowRun } from "../../../shared/flows";
import { t } from "@/lib/i18n";
import { api, ApiError } from "@/state/api";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { problemText } from "../cofres/problem-text";
import { Select } from "../Select";
import { FIELD } from "../task-board/TaskBoardDialogs";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageActions, ToolPageHeader } from "../ToolPageShell";
import { arrange, blankFlow, fromCanvas, joinSteps, newStep, toCanvas, type FlowDraft, type StepNode } from "./flow-graph";
import { FlowCopilot, type CopilotDraft } from "./FlowCopilot";
import { FlowRunCard } from "./FlowRuns";
import { BotNames, branchLabel, StepCard, stepKindLabel } from "./StepCard";
import { StepInspector } from "./StepInspector";
import "./flow-studio.css";

const NODE_TYPES = { step: StepCard };
const ADDABLE: { kind: Exclude<FlowNodeKind, "start">; icon: typeof Bot }[] = [
  { kind: "bot", icon: Bot }, { kind: "condition", icon: GitBranch }, { kind: "approval", icon: UserCheck }, { kind: "end", icon: Flag },
];
const NEW = "\u0000new";
const POLL_MS = 2000;

function refusal(error: unknown): string[] {
  const problems = error instanceof ApiError ? error.body?.problems : null;
  return Array.isArray(problems) ? problems.filter((one): one is string => typeof one === "string") : [problemText(error)];
}

export function FlowStudioPage() {
  return <ReactFlowProvider><FlowStudio /></ReactFlowProvider>;
}

function FlowStudio() {
  const dispatch = useStoreDispatch();
  const allBots = useStoreSelector((state) => state.bots);
  const bots = useMemo(() => allBots.filter((bot) => !bot.hidden).map((bot) => ({ id: bot.id, name: bot.name })), [allBots]);
  const botNames = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots]);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useReactFlow<StepNode>();

  const [flows, setFlows] = useState<Flow[] | null>(null);
  const [draft, setDraft] = useState<Pick<FlowDraft, "id" | "name">>({ name: "" });
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [runs, setRuns] = useState<FlowRun[]>([]);
  const [input, setInput] = useState("");

  const open = useCallback((flow: FlowDraft) => {
    const shown = toCanvas(flow);
    setDraft({ id: flow.id, name: flow.name });
    setNodes(shown.nodes);
    setEdges(shown.edges);
    setSelected(null);
    setProblems([]);
    requestAnimationFrame(() => void canvas.fitView({ padding: 0.3, maxZoom: 1 }));
  }, [canvas, setEdges, setNodes]);

  const loadFlows = useCallback(() => api<{ flows: Flow[] }>("/api/flows").then((answer) => {
    setFlows(answer.flows);
    return answer.flows;
  }), []);
  useEffect(() => {
    back.current?.focus();
    loadFlows().then((list) => open(list[0] ?? blankFlow(t("flows.untitled"))), (error) => setProblems(refusal(error)));
  }, [loadFlows, open]);

  const loadRuns = useCallback((flowId: string) => api<{ runs: FlowRun[] }>(`/api/flow-runs?flowId=${encodeURIComponent(flowId)}`, { background: true })
    .then((answer) => setRuns(answer.runs), () => {}), []);
  useEffect(() => { if (draft.id) void loadRuns(draft.id); else setRuns([]); }, [draft.id, loadRuns]);
  const busy = runs.some((run) => run.status === "running");
  useEffect(() => {
    if (!busy || !draft.id) return;
    const id = draft.id;
    const timer = setInterval(() => void loadRuns(id), POLL_MS);
    return () => clearInterval(timer);
  }, [busy, draft.id, loadRuns]);

  const step = nodes.find((node) => node.id === selected)?.data.step ?? null;
  const changeStep = (next: FlowNode) => setNodes((now) => now.map((node) => node.id === next.id ? { ...node, data: { step: next } } : node));
  const deleteStep = (id: string) => {
    setNodes((now) => now.filter((node) => node.id !== id));
    setEdges((now) => now.filter((edge) => edge.source !== id && edge.target !== id));
    setSelected(null);
  };
  const addStep = (kind: Exclude<FlowNodeKind, "start">) => {
    const lowest = nodes.reduce((y, node) => Math.max(y, node.position.y), -150);
    const made = newStep(kind, nodes.map((node) => node.id), { x: 0, y: lowest + 150 });
    setNodes((now) => [...now.map((node) => ({ ...node, selected: false })), ...toCanvas({ nodes: [made], edges: [] }).nodes.map((node) => ({ ...node, selected: true }))]);
    setSelected(made.id);
  };
  const takeDraft = (made: CopilotDraft, found: string[]) => {
    const placed = arrange(made.nodes, made.edges);
    open({ name: made.name, nodes: made.nodes.map((node) => ({ ...node, at: placed.get(node.id) })), edges: made.edges });
    setProblems(found);
  };
  const tidy = () => {
    const current = fromCanvas(draft, nodes, edges);
    const placed = arrange(current.nodes, current.edges);
    setNodes((now) => now.map((node) => ({ ...node, position: placed.get(node.id) ?? node.position })));
    requestAnimationFrame(() => void canvas.fitView({ padding: 0.3, maxZoom: 1 }));
  };
  const labelled = useMemo(() => edges.map((edge) => edge.sourceHandle ? { ...edge, label: branchLabel(edge.sourceHandle as FlowBranch) } : edge), [edges]);
  const connect = (connection: Connection) => setEdges((now) => joinSteps(now, connection.source, connection.sourceHandle ?? null, connection.target));

  const save = async (): Promise<string | null> => {
    setSaving(true);
    try {
      const answer = await api<{ flow: Flow }>("/api/flows", { method: "POST", body: JSON.stringify(fromCanvas(draft, nodes, edges)) });
      setDraft({ id: answer.flow.id, name: answer.flow.name });
      setProblems([]);
      await loadFlows();
      return answer.flow.id;
    } catch (error) {
      setProblems(refusal(error));
      return null;
    } finally {
      setSaving(false);
    }
  };
  const run = async () => {
    const id = await save();
    if (!id) return;
    try {
      await api(`/api/flows/${id}/run`, { method: "POST", body: JSON.stringify({ input }) });
      await loadRuns(id);
    } catch (error) {
      setProblems(refusal(error));
    }
  };
  const remove = async () => {
    if (draft.id) {
      try { await api(`/api/flows/${draft.id}`, { method: "DELETE" }); } catch (error) { return setProblems(refusal(error)); }
    }
    const list = await loadFlows().catch(() => []);
    open(list[0] ?? blankFlow(t("flows.untitled")));
  };
  const answer = (target: FlowRun, approved: boolean) => api(`/api/flow-runs/${target.id}/answer`, { method: "POST", body: JSON.stringify({ approved }) })
    .then(() => loadRuns(target.flowId), (error) => setProblems(refusal(error)));
  const cancel = (target: FlowRun) => api(`/api/flow-runs/${target.id}/cancel`, { method: "POST" })
    .then(() => loadRuns(target.flowId), (error) => setProblems(refusal(error)));

  return (
    <ToolPage label={t("flows.title")}>
      <ToolPageHeader backLabel={t("flows.back")} backRef={back} onBack={() => dispatch({ type: "showChat" })}>
        <h1 className={TOOL_PAGE_TITLE}>{t("flows.title")}</h1>
        {flows && (
          <Select size="sm" aria-label={t("flows.pick")} data-flow-pick="" value={draft.id ?? NEW}
            onChange={(event) => {
              const picked = flows.find((one) => one.id === event.target.value);
              open(picked ?? blankFlow(t("flows.untitled")));
            }}>
            {!draft.id && <option value={NEW}>{draft.name || t("flows.untitled")}</option>}
            {flows.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
          </Select>
        )}
        <ToolPageActions>
          <button type="button" className="ui-button ui-button-sm" data-flow-new="" onClick={() => open(blankFlow(t("flows.untitled")))}><Plus size={15} />{t("flows.new")}</button>
          <button type="button" className="ui-icon-button" aria-label={t("flows.delete")} title={t("flows.delete")} data-flow-delete="" onClick={() => void remove()}><Trash2 size={15} /></button>
          <button type="button" className="ui-button ui-button-sm ui-button-primary" data-flow-save="" disabled={saving} onClick={() => void save()}>{saving ? t("flows.saving") : t("flows.save")}</button>
        </ToolPageActions>
      </ToolPageHeader>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative min-h-[360px] flex-1" data-flow-canvas="">
          <BotNames.Provider value={botNames}>
            <ReactFlow<StepNode>
              nodes={nodes} edges={labelled} nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={connect}
              onSelectionChange={({ nodes: picked }) => setSelected(picked[0]?.id ?? null)}
              deleteKeyCode={["Backspace", "Delete"]} proOptions={{ hideAttribution: true }} fitView>
              <Background />
              <Controls showInteractive={false} />
            </ReactFlow>
          </BotNames.Provider>
          <div className="absolute start-3 top-3 flex flex-wrap gap-1.5" role="toolbar" aria-label={t("flows.add")}>
            {ADDABLE.map(({ kind, icon: Icon }) => (
              <button key={kind} type="button" className="ui-button ui-button-sm bg-card" data-flow-add={kind} onClick={() => addStep(kind)}>
                <Icon size={14} aria-hidden="true" />{stepKindLabel(kind)}
              </button>
            ))}
            <button type="button" className="ui-button ui-button-sm bg-card" data-flow-tidy="" onClick={tidy}><ListTree size={14} aria-hidden="true" />{t("flows.tidy")}</button>
          </div>
        </div>
        <aside className="flex w-full shrink-0 flex-col gap-4 overflow-y-auto border-hairline/35 p-4 md:w-80 md:border-s">
          <label className="flex flex-col gap-1 text-[12px] font-medium text-ink-secondary">{t("flows.name")}
            <input dir="auto" className={FIELD} data-flow-name="" value={draft.name} maxLength={120} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </label>
          <FlowCopilot bots={bots} onDraft={takeDraft} />
          {problems.length > 0 && (
            <ul role="alert" data-flow-problems="" className="flex list-disc flex-col gap-0.5 ps-4 text-[12px] text-danger">
              {problems.map((one) => <li key={one}>{one}</li>)}
            </ul>
          )}
          {step
            ? <StepInspector key={step.id} step={step} bots={bots} onChange={changeStep} onDelete={() => deleteStep(step.id)} />
            : <p className="text-[13px] text-ink-secondary">{t("flows.hint")}</p>}
          <section aria-label={t("flows.run.title")} className="flex flex-col gap-2 border-t border-hairline/35 pt-4">
            <h2 className="text-[14px] font-semibold text-ink">{t("flows.run.title")}</h2>
            <label className="flex flex-col gap-1 text-[12px] font-medium text-ink-secondary">{t("flows.run.inputLabel")}
              <textarea dir="auto" rows={2} className={FIELD} data-flow-input="" value={input} onChange={(event) => setInput(event.target.value)} />
            </label>
            <button type="button" className="ui-button ui-button-sm self-start" data-flow-run-now="" disabled={saving} onClick={() => void run()}>{t("flows.run.start")}</button>
            {runs.length === 0
              ? <p className="text-[12px] text-ink-tertiary">{t("flows.run.none")}</p>
              : <ul className="flex flex-col gap-2" data-flow-runs="">{runs.map((one) => <FlowRunCard key={one.id} run={one} onAnswer={answer} onCancel={cancel} />)}</ul>}
          </section>
        </aside>
      </div>
    </ToolPage>
  );
}
