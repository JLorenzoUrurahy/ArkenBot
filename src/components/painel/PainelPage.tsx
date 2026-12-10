import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { Bell, CalendarClock, ChevronDown, ChevronUp, EyeOff, FolderKanban, FolderOpen, KeyRound, Lightbulb, ListTodo, Megaphone, Pin, PinOff, Settings2, Workflow } from "lucide-react";

import { COFRES_LIST_ROUTE, COFRES_ORGANIZER_ROUTE, type CofreEntry, type Organizer } from "../../../shared/cofres";
import { SECRETS_ROUTE, type SecretsState } from "../../../shared/cofre-secrets";
import { COFRES_RECENT_ROUTE, DEFAULT_PAINEL_LAYOUT, PAINEL_LAYOUT_ROUTE, painelLayoutOf, painelOrder, type PainelLayout, type PainelWindow } from "../../../shared/painel";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { useStoreDispatch } from "@/state/store-select";
import { problemText } from "../cofres/problem-text";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageActions, ToolPageHeader } from "../ToolPageShell";
import { PainelWindowBody, painelCount, painelWeight, usePainelState, type PainelData } from "./PainelWindows";

const DRAG_TYPE = "application/x-painel-window";
const ICONS: Record<PainelWindow, typeof Bell> = {
  tasks: Workflow, routines: CalendarClock, reminders: Bell, todos: ListTodo, notices: Megaphone,
  projects: FolderKanban, files: FolderOpen, brainstorm: Lightbulb, secrets: KeyRound,
};
const BRAINSTORM_FILE = "Brainstorm.md";

export function PainelPage() {
  const state = usePainelState();
  const dispatch = useStoreDispatch();
  const back = useRef<HTMLButtonElement>(null);
  const [layout, setLayout] = useState<PainelLayout>(DEFAULT_PAINEL_LAYOUT);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [data, setData] = useState<PainelData>({ organizer: null, recent: null, secrets: null, brainstormPath: null });

  const load = useCallback(() => {
    const keep = (patch: Partial<PainelData>) => setData((now) => ({ ...now, ...patch }));
    const fail = (error: unknown) => setProblem(problemText(error));
    void api<unknown>(PAINEL_LAYOUT_ROUTE).then((value) => setLayout(painelLayoutOf(value)), fail);
    void api<Organizer>(COFRES_ORGANIZER_ROUTE).then((organizer) => keep({ organizer }), fail);
    void api<{ entries: CofreEntry[] }>(COFRES_RECENT_ROUTE).then(({ entries }) => keep({ recent: entries }), fail);
    void api<SecretsState>(SECRETS_ROUTE).then((secrets) => keep({ secrets }), () => keep({ secrets: null }));
    void api<{ entries: CofreEntry[] }>(COFRES_LIST_ROUTE).then(({ entries }) => {
      const vault = entries.find((one) => one.kind === "folder");
      keep({ brainstormPath: vault ? `${vault.path}/${BRAINSTORM_FILE}` : null });
    }, fail);
  }, []);
  useEffect(() => { load(); back.current?.focus(); }, [load]);

  const save = (next: PainelLayout) => {
    setLayout(next);
    setProblem(null);
    void api<unknown>(PAINEL_LAYOUT_ROUTE, { method: "PUT", body: JSON.stringify(next) }).then((value) => setLayout(painelLayoutOf(value)), (error) => setProblem(problemText(error)));
  };
  const shown = painelOrder(layout, (one) => painelWeight(one, state, data));
  const toggle = (list: "pinned" | "hidden", one: PainelWindow) => save({ ...layout, [list]: layout[list].includes(one) ? layout[list].filter((x) => x !== one) : [...layout[list], one] });
  const moveTo = (one: PainelWindow, before: PainelWindow | null) => {
    const order = shown.filter((x) => x !== one);
    order.splice(before ? order.indexOf(before) : order.length, 0, one);
    const hidden = layout.order.filter((x) => !order.includes(x) && x !== one);
    save({ ...layout, mode: "custom", order: [...order, ...hidden] });
  };
  const step = (one: PainelWindow, by: -1 | 1) => {
    const at = shown.indexOf(one);
    const target = shown[at + by];
    if (!target) return;
    moveTo(one, by < 0 ? target : shown[at + 2] ?? null);
  };
  const drop = (event: DragEvent, before: PainelWindow) => {
    const one = event.dataTransfer.getData(DRAG_TYPE) as PainelWindow;
    if (!one || one === before) return;
    event.preventDefault();
    moveTo(one, before);
  };
  const hidden = layout.order.filter((one) => layout.hidden.includes(one));

  return (
    <ToolPage label={t("sidebar.nav.painel")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })} backRef={back}>
        <h1 className={TOOL_PAGE_TITLE}>{t("sidebar.nav.painel")}</h1>
        <ToolPageActions>
          <div role="radiogroup" aria-label={t("painel.order")} className="flex gap-1">
            {(["auto", "custom"] as const).map((mode) => (
              <button key={mode} type="button" role="radio" aria-checked={layout.mode === mode} className={cn("ui-button", layout.mode === mode && "ui-button-primary")} onClick={() => save({ ...layout, mode, order: mode === "custom" && layout.mode === "auto" ? [...shown, ...hidden] : layout.order })}>
                {t(mode === "auto" ? "painel.order.auto" : "painel.order.custom")}
              </button>
            ))}
          </div>
          <button type="button" className={cn("ui-button", editing && "ui-button-primary")} aria-pressed={editing} onClick={() => setEditing(!editing)}><Settings2 size={15} />{t("painel.arrange")}</button>
        </ToolPageActions>
      </ToolPageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4" data-painel="">
        {problem && <p role="alert" className="mb-3 text-[13px] text-danger">{problem}</p>}
        {editing && <p className="mb-3 text-[13px] text-ink-secondary">{t("painel.arrangeHint")}</p>}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((one, at) => {
            const Icon = ICONS[one];
            const count = painelCount(one, state, data);
            const pinned = layout.pinned.includes(one);
            const name = t(`painel.window.${one}`);
            return (
              <section
                key={one}
                aria-label={t(`painel.window.${one}`)}
                data-painel-window={one}
                draggable={editing}
                onDragStart={(event) => { event.dataTransfer.setData(DRAG_TYPE, one); event.dataTransfer.effectAllowed = "move"; }}
                onDragOver={(event) => { if (editing && event.dataTransfer.types.includes(DRAG_TYPE)) event.preventDefault(); }}
                onDrop={(event) => drop(event, one)}
                className={cn("flex min-w-0 flex-col rounded-2xl border border-hairline/40 bg-card p-3 shadow-sm", editing && "cursor-grab ring-1 ring-accent/30")}
              >
                <header className="mb-2 flex items-center gap-2">
                  <Icon size={16} className="shrink-0 text-accent" aria-hidden="true" />
                  <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">{t(`painel.window.${one}`)}</h2>
                  {pinned && !editing && <Pin size={13} className="text-ink-tertiary" aria-label={t("painel.pinned")} />}
                  {count !== null && count > 0 && <span className="rounded-full bg-accent/15 px-2 text-[12px] font-medium text-accent">{count}</span>}
                  {editing && (
                    <span className="flex shrink-0 items-center">
                      <button type="button" className="ui-icon-button" aria-label={t("painel.moveUp", { name })} disabled={at === 0} onClick={() => step(one, -1)}><ChevronUp size={15} /></button>
                      <button type="button" className="ui-icon-button" aria-label={t("painel.moveDown", { name })} disabled={at === shown.length - 1} onClick={() => step(one, 1)}><ChevronDown size={15} /></button>
                      <button type="button" className="ui-icon-button" aria-label={t(pinned ? "painel.unpin" : "painel.pin", { name })} aria-pressed={pinned} onClick={() => toggle("pinned", one)}>{pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>
                      <button type="button" className="ui-icon-button" aria-label={t("painel.hide", { name })} onClick={() => toggle("hidden", one)}><EyeOff size={15} /></button>
                    </span>
                  )}
                </header>
                <PainelWindowBody window={one} data={data} onOrganizer={(organizer) => setData((now) => ({ ...now, organizer }))} />
              </section>
            );
          })}
        </div>
        {hidden.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-ink-secondary">
            <span>{t("painel.hiddenWindows")}</span>
            {hidden.map((one) => <button key={one} type="button" className="ui-button" onClick={() => toggle("hidden", one)}>{t("painel.show", { name: t(`painel.window.${one}`) })}</button>)}
          </div>
        )}
      </div>
    </ToolPage>
  );
}
