import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Ban, Clock, Plus, Settings2 } from "lucide-react";

import {
  TASK_BOARD_ROUTE, TASK_STATUSES, type TaskBoard, type TaskBoardsResponse, type TaskCardResponse, type TaskCardsResponse, type TaskPriority, type TaskStatus,
} from "../../../shared/task-board";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { listenLiveFrames } from "@/lib/live-events";
import { api } from "@/state/api";
import { useStoreDispatch } from "@/state/store-select";
import { problemText } from "../cofres/problem-text";
import { Select } from "../Select";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageActions, ToolPageHeader } from "../ToolPageShell";
import { BlockedDialog, BoardSettingsDialog, CardDialog, NewBoardDialog } from "./TaskBoardDialogs";
import { priorityLabel, send, statusLabel, type NamedCard } from "./task-board-data";

const DRAG_TYPE = "application/x-task-card";
const NEW_BOARD = "\u0000new";
const BOARD_KEY = "task-board.board";
const PRIORITY_TONE: Record<TaskPriority, string> = {
  low: "bg-ink/[0.06] text-ink-secondary",
  normal: "bg-ink/[0.06] text-ink-secondary",
  high: "bg-accent/15 text-accent",
  urgent: "bg-danger/15 text-danger",
};

type Dialog =
  | { kind: "card"; id: string | null }
  | { kind: "blocked"; card: NamedCard }
  | { kind: "new-board" }
  | { kind: "board-settings" };

function remembered(): string | null {
  try { return localStorage.getItem(BOARD_KEY); } catch { return null; }
}
function remember(id: string) {
  try { localStorage.setItem(BOARD_KEY, id); } catch { /* the choice is a convenience */ }
}

export function TaskBoardPage() {
  const dispatch = useStoreDispatch();
  const back = useRef<HTMLButtonElement>(null);
  const [listing, setListing] = useState<TaskBoardsResponse | null>(null);
  const [boardId, setBoardId] = useState<string | null>(remembered);
  const [cards, setCards] = useState<NamedCard[]>([]);
  const [workflow, setWorkflow] = useState("");
  const [assignee, setAssignee] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<TaskStatus | null>(null);
  const fail = useCallback((error: unknown) => setProblem(problemText(error)), []);

  const board = listing?.boards.find((one) => one.id === boardId) ?? listing?.boards[0] ?? null;
  const actors = useMemo(() => listing?.actors.filter((one) => one.workspaceId === board?.workspaceId) ?? [], [listing, board]);

  const loadBoards = useCallback(() => api<TaskBoardsResponse>(TASK_BOARD_ROUTE).then(setListing, fail), [fail]);
  const loadCards = useCallback((id: string) => api<TaskCardsResponse>(`${TASK_BOARD_ROUTE}/cards?boardId=${encodeURIComponent(id)}`)
    .then((answer) => setCards(answer.cards as NamedCard[]), fail), [fail]);
  useEffect(() => { void loadBoards(); back.current?.focus(); }, [loadBoards]);
  const shownBoardId = board?.id;
  useEffect(() => { if (shownBoardId) void loadCards(shownBoardId); else setCards([]); }, [shownBoardId, loadCards]);

  const boardRef = useRef(shownBoardId);
  boardRef.current = shownBoardId;
  useEffect(() => listenLiveFrames({
    onFrame: (frame) => {
      if (frame.kind !== "task-board.changed") return;
      void loadBoards();
      if (boardRef.current && frame.boardId === boardRef.current) void loadCards(boardRef.current);
    },
    onMissedFrames: () => { void loadBoards(); if (boardRef.current) void loadCards(boardRef.current); },
  }), [loadBoards, loadCards]);

  const keep = (card: NamedCard) => setCards((now) => now.some((one) => one.id === card.id) ? now.map((one) => one.id === card.id ? card : one) : [...now, card]);
  const keepBoard = (next: TaskBoard) => {
    setListing((now) => now && { ...now, boards: next.archivedAt ? now.boards.filter((one) => one.id !== next.id) : now.boards.some((one) => one.id === next.id) ? now.boards.map((one) => one.id === next.id ? next : one) : [...now.boards, next] });
    if (!next.archivedAt) { setBoardId(next.id); remember(next.id); }
  };

  const move = (card: NamedCard, status: TaskStatus, blockers?: string) => {
    if (card.status === status) return Promise.resolve();
    if (status === "BLOCKED" && !blockers) { setDialog({ kind: "blocked", card }); return Promise.resolve(); }
    setProblem(null);
    return send<TaskCardResponse>(`/cards/${encodeURIComponent(card.id)}/move`, "POST", { status, ...(blockers ? { blockers } : {}) })
      .then(({ card: next }) => keep(next as NamedCard));
  };
  const drop = (event: DragEvent, status: TaskStatus) => {
    setDropTarget(null);
    const card = cards.find((one) => one.id === event.dataTransfer.getData(DRAG_TYPE));
    if (!card) return;
    event.preventDefault();
    move(card, status).catch(fail);
  };

  const workflows = useMemo(() => [...new Set([...(board?.allowedWorkflows ?? []), ...cards.map((one) => one.workflow).filter(Boolean)])], [board, cards]);
  const shown = cards.filter((one) => (!workflow || one.workflow === workflow) && (!assignee || one.assignee === assignee));
  const openCard = dialog?.kind === "card" && dialog.id ? cards.find((one) => one.id === dialog.id) ?? null : null;

  return (
    <ToolPage label={t("sidebar.nav.taskBoard")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })} backRef={back}>
        <h1 className={TOOL_PAGE_TITLE}>{t("sidebar.nav.taskBoard")}</h1>
        <ToolPageActions>
          {listing && (
            <Select variant="pill" size="sm" aria-label={t("taskBoard.board.pick")} value={board?.id ?? ""}
              onChange={(event) => {
                if (event.target.value === NEW_BOARD) { setDialog({ kind: "new-board" }); return; }
                setBoardId(event.target.value);
                remember(event.target.value);
              }}>
              {!board && <option value="">{t("taskBoard.board.none")}</option>}
              {listing.boards.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              <option value={NEW_BOARD}>{t("taskBoard.board.newOption")}</option>
            </Select>
          )}
          {board && <button type="button" className="ui-icon-button" aria-label={t("taskBoard.board.settings")} onClick={() => setDialog({ kind: "board-settings" })}><Settings2 size={15} /></button>}
          {board && <button type="button" className="ui-button ui-button-primary" onClick={() => setDialog({ kind: "card", id: null })}><Plus size={15} />{t("taskBoard.card.new")}</button>}
        </ToolPageActions>
      </ToolPageHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4" data-task-board="">
        {problem && <p role="alert" className="text-[13px] text-danger">{problem}</p>}
        {listing && !board && (
          <div className="flex flex-col items-start gap-2 text-[14px] text-ink-secondary">
            <p>{listing.workspaces.length ? t("taskBoard.empty") : t("taskBoard.noTeams")}</p>
            {listing.workspaces.length > 0 && <button type="button" className="ui-button ui-button-primary" onClick={() => setDialog({ kind: "new-board" })}><Plus size={15} />{t("taskBoard.board.new")}</button>}
          </div>
        )}
        {board && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Select size="sm" aria-label={t("taskBoard.filter.workflow")} value={workflow} onChange={(event) => setWorkflow(event.target.value)}>
                <option value="">{t("taskBoard.filter.allWorkflows")}</option>
                {workflows.map((one) => <option key={one} value={one}>{one}</option>)}
              </Select>
              <Select size="sm" aria-label={t("taskBoard.filter.assignee")} value={assignee} onChange={(event) => setAssignee(event.target.value)}>
                <option value="">{t("taskBoard.filter.everyone")}</option>
                {actors.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </Select>
            </div>
            <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2" role="list" aria-label={board.name}>
              {TASK_STATUSES.map((status) => {
                const column = shown.filter((one) => one.status === status);
                return (
                  <section key={status} role="listitem" aria-label={statusLabel(status)} data-task-column={status}
                    onDragOver={(event) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) { event.preventDefault(); setDropTarget(status); } }}
                    onDragLeave={() => setDropTarget((now) => now === status ? null : now)}
                    onDrop={(event) => drop(event, status)}
                    className={cn("flex w-64 shrink-0 flex-col rounded-2xl bg-ink/[0.03] p-2", dropTarget === status && "ring-2 ring-accent/50")}>
                    <header className="mb-2 flex items-center gap-2 px-1">
                      <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{statusLabel(status)}</h2>
                      <span className="text-[12px] tabular-nums text-ink-tertiary">{column.length}</span>
                    </header>
                    <ul className="flex min-h-12 flex-col gap-2 overflow-y-auto">
                      {column.map((card) => (
                        <li key={card.id}>
                          <button type="button" draggable data-task-card={card.id}
                            onDragStart={(event) => { event.dataTransfer.setData(DRAG_TYPE, card.id); event.dataTransfer.effectAllowed = "move"; }}
                            onClick={() => setDialog({ kind: "card", id: card.id })}
                            className="flex w-full cursor-grab flex-col gap-1.5 rounded-xl border border-hairline/40 bg-card p-2.5 text-start shadow-sm hover:border-hairline focus-visible:outline-2 focus-visible:outline-focus">
                            <span className="break-words text-[13px] font-medium text-ink">{card.title}</span>
                            <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="min-w-0 truncate text-ink-secondary">{card.assigneeName ?? card.assignee}</span>
                              <span className={cn("rounded-full px-1.5 font-medium", PRIORITY_TONE[card.priority])}>{priorityLabel(card.priority)}</span>
                              {card.status === "BLOCKED" && <span className="inline-flex items-center gap-0.5 rounded-full bg-danger/15 px-1.5 font-medium text-danger"><Ban size={11} aria-hidden="true" />{t("taskBoard.card.blocked")}</span>}
                              {card.overdue && <span className="inline-flex items-center gap-0.5 rounded-full bg-danger px-1.5 font-medium text-app" data-task-overdue=""><Clock size={11} aria-hidden="true" />{t("taskBoard.card.overdue")}</span>}
                              {card.subtasks.length > 0 && <span className="tabular-nums text-ink-tertiary">{card.subtasks.filter((one) => one.done).length}/{card.subtasks.length}</span>}
                            </span>
                            {card.workflow && <span className="truncate text-[11px] text-ink-tertiary">{card.workflow}</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
            <p className="text-[12px] text-ink-tertiary">{t("taskBoard.dragHint")}</p>
          </>
        )}
      </div>
      {dialog?.kind === "card" && board && (dialog.id === null || openCard) && (
        <CardDialog key={dialog.id ?? "new"} card={openCard} board={board} actors={actors} onClose={() => setDialog(null)}
          onSaved={(card) => { keep(card); if (dialog.id === null) setDialog(null); }}
          onMove={(card, status) => { move(card, status).catch(fail); }} />
      )}
      {dialog?.kind === "blocked" && (
        <BlockedDialog title={dialog.card.title} onCancel={() => setDialog(null)}
          onConfirm={(blockers) => move(dialog.card, "BLOCKED", blockers).then(() => setDialog(null))} />
      )}
      {dialog?.kind === "new-board" && listing && <NewBoardDialog listing={listing} onClose={() => setDialog(null)} onCreated={(next) => { keepBoard(next); setDialog(null); }} />}
      {dialog?.kind === "board-settings" && board && <BoardSettingsDialog board={board} onClose={() => setDialog(null)} onSaved={(next) => { keepBoard(next); setDialog(null); }} />}
    </ToolPage>
  );
}
