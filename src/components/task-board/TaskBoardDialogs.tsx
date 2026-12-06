import { useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Archive, ArchiveRestore, Plus, Trash2, X } from "lucide-react";

import {
  TASK_PIPELINE, TASK_PRIORITIES, TASK_SIDE_STATUSES, TASK_STATUSES, type TaskBoard, type TaskBoardsResponse, type TaskCardResponse, type TaskPriority, type TaskStatus,
  type TaskSubtask,
} from "../../../shared/task-board";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { cn } from "@/lib/cn";
import { intlLocale, t } from "@/lib/i18n";
import { problemText } from "../cofres/problem-text";
import { Select } from "../Select";
import { fromLocalInput, lines, priorityLabel, send, statusLabel, toLocalInput, type NamedCard } from "./task-board-data";

export const FIELD = "w-full min-w-0 rounded-lg bg-inset px-3 py-2 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent";
const LABEL = "flex flex-col gap-1 text-[12px] font-medium text-ink-secondary";
type Actor = TaskBoardsResponse["actors"][number];

function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const dialog = useRef<HTMLDivElement>(null);
  const id = useId();
  useModalDialog(dialog, onClose);
  return createPortal(
    <div className="ui-scrim fixed inset-0 z-[60] flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1}
        className={cn("ui-modal animate-pop-in flex max-h-[min(48rem,calc(100dvh-2rem))] w-full flex-col text-ink motion-reduce:animate-none", wide ? "max-w-2xl" : "max-w-md")}>
        <header className="flex items-center justify-between gap-2 px-4 py-3">
          <h2 id={`${id}-title`} className="min-w-0 truncate text-[17px] font-semibold">{title}</h2>
          <button type="button" className="ui-icon-button shrink-0" aria-label={t("common.close")} onClick={onClose}><X size={16} aria-hidden="true" /></button>
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

function Problem({ text }: { text: string | null }) {
  return text ? <p role="alert" className="text-[13px] text-danger">{text}</p> : null;
}

/** Asks why a card is blocked before it moves there. */
export function BlockedDialog({ title, onCancel, onConfirm }: { title: string; onCancel: () => void; onConfirm: (blockers: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) return;
    onConfirm(reason.trim()).catch((error: unknown) => setProblem(problemText(error)));
  };
  return (
    <Modal title={t("taskBoard.blocked.title", { card: title })} onClose={onCancel}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <label className={LABEL}>{t("taskBoard.field.blockers")}
          <textarea autoFocus rows={3} className={FIELD} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        <Problem text={problem} />
        <div className="flex justify-end gap-2">
          <button type="button" className="ui-button" onClick={onCancel}>{t("common.cancel")}</button>
          <button type="submit" className="ui-button ui-button-primary" disabled={!reason.trim()}>{t("taskBoard.blocked.confirm")}</button>
        </div>
      </form>
    </Modal>
  );
}

/** A new board for one of the person's teams. */
export function NewBoardDialog({ listing, onClose, onCreated }: { listing: TaskBoardsResponse; onClose: () => void; onCreated: (board: TaskBoard) => void }) {
  const [name, setName] = useState("");
  const [workspaceId, setWorkspaceId] = useState(listing.workspaces[0]?.id ?? "");
  const [workflows, setWorkflows] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const allowedWorkflows = lines(workflows);
    send<{ board: TaskBoard }>("/boards", "POST", { name, workspaceId, ...(allowedWorkflows.length ? { allowedWorkflows } : {}) })
      .then(({ board }) => onCreated(board), (error: unknown) => setProblem(problemText(error)));
  };
  return (
    <Modal title={t("taskBoard.board.new")} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <label className={LABEL}>{t("taskBoard.board.name")}
          <input autoFocus className={FIELD} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </label>
        {listing.workspaces.length > 1 && (
          <label className={LABEL}>{t("taskBoard.board.team")}
            <Select value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)}>
              {listing.workspaces.map((one) => <option key={one.id} value={one.id}>{one.name || t("taskBoard.board.mainTeam")}</option>)}
            </Select>
          </label>
        )}
        <label className={LABEL}>{t("taskBoard.board.workflows")}
          <textarea rows={3} className={FIELD} placeholder={t("taskBoard.board.workflowsHint")} value={workflows} onChange={(event) => setWorkflows(event.target.value)} />
        </label>
        <Problem text={problem} />
        <div className="flex justify-end gap-2">
          <button type="button" className="ui-button" onClick={onClose}>{t("common.cancel")}</button>
          <button type="submit" className="ui-button ui-button-primary" disabled={!name.trim() || !workspaceId}>{t("taskBoard.board.create")}</button>
        </div>
      </form>
    </Modal>
  );
}

/** The board's name, workflows and SLA per column; archive puts it away. */
export function BoardSettingsDialog({ board, onClose, onSaved }: { board: TaskBoard; onClose: () => void; onSaved: (board: TaskBoard) => void }) {
  const [name, setName] = useState(board.name);
  const [workflows, setWorkflows] = useState((board.allowedWorkflows ?? []).join("\n"));
  const [sla, setSla] = useState<Partial<Record<TaskStatus, string>>>(() => Object.fromEntries(Object.entries(board.sla).map(([status, hours]) => [status, String(hours)])));
  const [problem, setProblem] = useState<string | null>(null);
  const patch = (body: Record<string, unknown>) => send<{ board: TaskBoard }>(`/boards/${encodeURIComponent(board.id)}`, "PATCH", body)
    .then(({ board: saved }) => onSaved(saved), (error: unknown) => setProblem(problemText(error)));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const hours = Object.fromEntries(TASK_STATUSES.map((status) => {
      const value = Number(sla[status]);
      return [status, sla[status]?.trim() && value > 0 ? value : null];
    }));
    const allowedWorkflows = lines(workflows);
    void patch({ name, allowedWorkflows: allowedWorkflows.length ? allowedWorkflows : null, sla: hours });
  };
  return (
    <Modal title={t("taskBoard.board.settings")} onClose={onClose} wide>
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <label className={LABEL}>{t("taskBoard.board.name")}
          <input className={FIELD} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className={LABEL}>{t("taskBoard.board.workflows")}
          <textarea rows={3} className={FIELD} placeholder={t("taskBoard.board.workflowsHint")} value={workflows} onChange={(event) => setWorkflows(event.target.value)} />
        </label>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-semibold text-ink">{t("taskBoard.board.sla")}</legend>
          <p className="text-[12px] text-ink-secondary">{t("taskBoard.board.slaHint")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {TASK_STATUSES.map((status) => (
              <label key={status} className="flex items-center justify-between gap-2 text-[13px] text-ink">
                <span className="min-w-0 truncate">{statusLabel(status)}</span>
                <input type="number" min={1} max={8760} inputMode="numeric" className={cn(FIELD, "w-24 shrink-0 text-end")} aria-label={t("taskBoard.board.slaFor", { status: statusLabel(status) })}
                  value={sla[status] ?? ""} onChange={(event) => setSla({ ...sla, [status]: event.target.value })} />
              </label>
            ))}
          </div>
        </fieldset>
        <Problem text={problem} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className="ui-button" onClick={() => void patch({ archived: !board.archivedAt })}>
            {board.archivedAt ? <ArchiveRestore size={15} aria-hidden="true" /> : <Archive size={15} aria-hidden="true" />}
            {t(board.archivedAt ? "taskBoard.board.restore" : "taskBoard.board.archive")}
          </button>
          <div className="flex gap-2">
            <button type="button" className="ui-button" onClick={onClose}>{t("common.cancel")}</button>
            <button type="submit" className="ui-button ui-button-primary" disabled={!name.trim()}>{t("common.save")}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

interface CardDraft {
  title: string;
  workflow: string;
  priority: TaskPriority;
  description: string;
  subtasks: TaskSubtask[];
  files: string;
  nextAction: string;
  blockers: string;
  due: string;
}

const draftOf = (card: NamedCard | null, board: TaskBoard): CardDraft => ({
  title: card?.title ?? "",
  workflow: card?.workflow ?? board.allowedWorkflows?.[0] ?? "",
  priority: card?.priority ?? "normal",
  description: card?.description ?? "",
  subtasks: card?.subtasks ?? [],
  files: (card?.files ?? []).join("\n"),
  nextAction: card?.nextAction ?? "",
  blockers: card?.blockers ?? "",
  due: toLocalInput(card?.columnDueAt),
});

/** A new card, or one card with all it holds: the keyboard's way to move and hand it over, too. */
export function CardDialog({ card, board, actors, onClose, onSaved, onMove }: {
  card: NamedCard | null;
  board: TaskBoard;
  actors: Actor[];
  onClose: () => void;
  onSaved: (card: NamedCard) => void;
  onMove: (card: NamedCard, status: TaskStatus) => void;
}) {
  const [draft, setDraft] = useState(() => draftOf(card, board));
  const [assignee, setAssignee] = useState(card?.assignee ?? "");
  const [recipient, setRecipient] = useState(card?.recipient ?? "");
  const [newSubtask, setNewSubtask] = useState("");
  const [comment, setComment] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const time = useMemo(() => new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium", timeStyle: "short" }), []);
  const nameOf = (id: string | undefined) => actors.find((one) => one.id === id)?.name ?? id ?? "";
  const set = <K extends keyof CardDraft>(key: K, value: CardDraft[K]) => setDraft((now) => ({ ...now, [key]: value }));
  const fail = (error: unknown) => setProblem(problemText(error));
  const saved = ({ card: next }: TaskCardResponse) => { setProblem(null); onSaved(next as NamedCard); };

  const fields = () => ({
    title: draft.title, workflow: draft.workflow, priority: draft.priority, description: draft.description, subtasks: draft.subtasks,
    files: lines(draft.files), nextAction: draft.nextAction, ...(card?.status === "BLOCKED" ? { blockers: draft.blockers } : {}),
    columnDueAt: fromLocalInput(draft.due),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!card) {
      send<TaskCardResponse>("/cards", "POST", { boardId: board.id, ...fields(), ...(assignee ? { assignee } : {}), ...(recipient ? { recipient } : {}) }).then(saved, fail);
      return;
    }
    send<TaskCardResponse>(`/cards/${encodeURIComponent(card.id)}`, "PATCH", fields()).then(saved, fail);
  };
  const assign = (body: { assignee?: string; recipient?: string | null }) => {
    if (!card) return;
    send<TaskCardResponse>(`/cards/${encodeURIComponent(card.id)}/assign`, "POST", body).then(saved, fail);
  };
  const addComment = () => {
    if (!card || !comment.trim()) return;
    send<TaskCardResponse>(`/cards/${encodeURIComponent(card.id)}/comment`, "POST", { note: comment.trim() }).then((answer) => { setComment(""); saved(answer); }, fail);
  };
  const toggleSubtask = (at: number) => {
    const subtasks = draft.subtasks.map((one, i) => i === at ? { ...one, done: !one.done } : one);
    set("subtasks", subtasks);
    if (card) send<TaskCardResponse>(`/cards/${encodeURIComponent(card.id)}`, "PATCH", { subtasks }).then(saved, fail);
  };

  return (
    <Modal title={card ? card.title : t("taskBoard.card.new")} onClose={onClose} wide>
      <form className="flex flex-col gap-3" onSubmit={submit} data-task-card-dialog="">
        {card && (
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-secondary">
            <span>{t("taskBoard.card.sentBy", { name: card.senderName ?? nameOf(card.sender) })}</span>
            {card.overdue && <span className="rounded-full bg-danger/15 px-2 font-medium text-danger">{t("taskBoard.card.overdue")}</span>}
            {card.dueAt !== null && <span>{t("taskBoard.card.dueAt", { time: time.format(card.dueAt) })}</span>}
          </div>
        )}
        <label className={LABEL}>{t("taskBoard.field.title")}
          <input autoFocus={!card} className={FIELD} value={draft.title} maxLength={200} onChange={(event) => set("title", event.target.value)} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          {card && (
            <label className={LABEL}>{t("taskBoard.field.status")}
              <Select value={card.status} onChange={(event) => onMove(card, event.target.value as TaskStatus)}>
                <optgroup label={t("taskBoard.pipeline")}>{TASK_PIPELINE.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}</optgroup>
                <optgroup label={t("taskBoard.sideStatuses")}>{TASK_SIDE_STATUSES.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}</optgroup>
              </Select>
            </label>
          )}
          <label className={LABEL}>{t("taskBoard.field.priority")}
            <Select value={draft.priority} onChange={(event) => set("priority", event.target.value as TaskPriority)}>
              {TASK_PRIORITIES.map((priority) => <option key={priority} value={priority}>{priorityLabel(priority)}</option>)}
            </Select>
          </label>
          <label className={LABEL}>{t("taskBoard.field.workflow")}
            {board.allowedWorkflows?.length ? (
              <Select value={draft.workflow} onChange={(event) => set("workflow", event.target.value)}>
                {board.allowedWorkflows.map((one) => <option key={one} value={one}>{one}</option>)}
              </Select>
            ) : <input className={FIELD} value={draft.workflow} maxLength={60} onChange={(event) => set("workflow", event.target.value)} />}
          </label>
          <label className={LABEL}>{t("taskBoard.field.assignee")}
            <Select value={assignee} onChange={(event) => { setAssignee(event.target.value); if (card && event.target.value) assign({ assignee: event.target.value }); }}>
              {!card && <option value="">{t("taskBoard.field.me")}</option>}
              {actors.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </Select>
          </label>
          <label className={LABEL}>{t("taskBoard.field.recipient")}
            <Select value={recipient} onChange={(event) => { setRecipient(event.target.value); if (card) assign({ recipient: event.target.value || null }); }}>
              <option value="">{t("taskBoard.field.nobody")}</option>
              {actors.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </Select>
          </label>
          <label className={LABEL}>{t("taskBoard.field.columnDue")}
            <input type="datetime-local" className={FIELD} value={draft.due} onChange={(event) => set("due", event.target.value)} />
          </label>
        </div>
        <label className={LABEL}>{t("taskBoard.field.nextAction")}
          <input className={FIELD} value={draft.nextAction} maxLength={200} onChange={(event) => set("nextAction", event.target.value)} />
        </label>
        {card?.status === "BLOCKED" && (
          <label className={LABEL}>{t("taskBoard.field.blockers")}
            <textarea rows={2} className={FIELD} value={draft.blockers} onChange={(event) => set("blockers", event.target.value)} />
          </label>
        )}
        <label className={LABEL}>{t("taskBoard.field.description")}
          <textarea rows={5} className={FIELD} value={draft.description} onChange={(event) => set("description", event.target.value)} />
        </label>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-[12px] font-medium text-ink-secondary">{t("taskBoard.field.subtasks")}</legend>
          {draft.subtasks.map((one, at) => (
            <div key={at} className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={one.done} onChange={() => toggleSubtask(at)} aria-label={one.text} />
              <span className={cn("min-w-0 flex-1 break-words", one.done && "text-ink-tertiary line-through")}>{one.text}</span>
              <button type="button" className="ui-icon-button" aria-label={t("taskBoard.subtask.remove", { text: one.text })} onClick={() => set("subtasks", draft.subtasks.filter((_, i) => i !== at))}><Trash2 size={14} /></button>
            </div>
          ))}
          <div className="flex gap-2">
            <input className={FIELD} value={newSubtask} placeholder={t("taskBoard.subtask.add")} aria-label={t("taskBoard.subtask.add")} maxLength={300}
              onChange={(event) => setNewSubtask(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (newSubtask.trim()) { set("subtasks", [...draft.subtasks, { text: newSubtask.trim(), done: false }]); setNewSubtask(""); } } }} />
            <button type="button" className="ui-icon-button shrink-0" aria-label={t("taskBoard.subtask.add")} disabled={!newSubtask.trim()}
              onClick={() => { set("subtasks", [...draft.subtasks, { text: newSubtask.trim(), done: false }]); setNewSubtask(""); }}><Plus size={15} /></button>
          </div>
        </fieldset>
        <label className={LABEL}>{t("taskBoard.field.files")}
          <textarea rows={2} className={FIELD} placeholder={t("taskBoard.field.filesHint")} value={draft.files} onChange={(event) => set("files", event.target.value)} />
        </label>
        <Problem text={problem} />
        <div className="flex justify-end gap-2">
          <button type="button" className="ui-button" onClick={onClose}>{t("common.cancel")}</button>
          <button type="submit" className="ui-button ui-button-primary" disabled={!draft.title.trim()}>{t(card ? "common.save" : "taskBoard.card.create")}</button>
        </div>
      </form>
      {card && (
        <section className="mt-5 border-t border-hairline/40 pt-3" aria-label={t("taskBoard.history")}>
          <h3 className="mb-2 text-[13px] font-semibold">{t("taskBoard.history")}</h3>
          <ol className="flex flex-col gap-2" data-task-history="">
            {card.history.map((entry, at) => (
              <li key={at} className="text-[13px]">
                <span className="text-[12px] tabular-nums text-ink-secondary">{time.format(entry.at)} · {nameOf(entry.by)}</span>
                <p className="break-words">
                  {entry.to && (entry.from
                    ? t("taskBoard.history.moved", { from: statusLabel(entry.from), to: statusLabel(entry.to) })
                    : t("taskBoard.history.created", { to: statusLabel(entry.to) }))}
                  {entry.to && entry.note ? " — " : ""}{entry.note}
                </p>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex gap-2">
            <input className={FIELD} value={comment} placeholder={t("taskBoard.comment")} aria-label={t("taskBoard.comment")} maxLength={2000}
              onChange={(event) => setComment(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addComment(); } }} />
            <button type="button" className="ui-button shrink-0" disabled={!comment.trim()} onClick={addComment}>{t("taskBoard.commentSend")}</button>
          </div>
        </section>
      )}
    </Modal>
  );
}
