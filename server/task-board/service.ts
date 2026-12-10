// Boards and cards, and every rule about them: what a card may hold, how it moves, its history, its column deadline and
// who hears about each change. Who may touch which workspace is the caller's check (server/task-board/wiring.ts).
import { join } from "node:path";

import {
  isTaskPriority, isTaskStatus, TASK_ENDING_STATUSES, TASK_LIMITS, TASK_STATUSES, taskCardView, type TaskActor, type TaskBoard,
  type TaskCard, type TaskCardView, type TaskHistoryEntry, type TaskPriority, type TaskStatus, type TaskSubtask,
} from "../../shared/task-board.ts";
import { newId } from "../contracts.ts";
import { readTaskBoardFile, TASK_BOARD_FILE, writeTaskBoardFile, type TaskBoardFile } from "./store.ts";

export class TaskBoardError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Whom a change reaches: actors by id, and the Chief of Staff of the board's team. The one who made the change is never
 * told about it. */
export interface TaskNotice {
  kind: "moved" | "blocked" | "ended" | "assigned" | "overdue";
  card: TaskCardView;
  board: TaskBoard;
  by?: TaskActor;
  to: TaskActor[];
  chief: boolean;
  dueAt?: number;
}

export interface TaskBoardsDeps {
  dataDir: string;
  /** Whether `actor` may hold or receive cards in this workspace. */
  actorIn(workspaceId: string, actor: TaskActor): boolean;
  now?: () => number;
}

export interface CardFilter {
  boardIds: readonly string[];
  workflow?: string;
  status?: TaskStatus;
  assignee?: TaskActor;
  overdue?: boolean;
}

type CardInput = {
  title?: unknown; workflow?: unknown; assignee?: unknown; recipient?: unknown; status?: unknown; priority?: unknown; description?: unknown;
  subtasks?: unknown; files?: unknown; dependencies?: unknown; nextAction?: unknown; blockers?: unknown; columnDueAt?: unknown;
};

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

function text(value: unknown, field: string, max: number, { line = false, required = false } = {}): string {
  if (value === undefined || value === null) {
    if (required) throw new TaskBoardError(`${field} is required.`);
    return "";
  }
  if (typeof value !== "string") throw new TaskBoardError(`${field} must be text.`);
  const out = line ? oneLine(value) : value.trim();
  if (required && !out) throw new TaskBoardError(`${field} is required.`);
  if (out.length > max) throw new TaskBoardError(`${field} takes up to ${max} characters.`);
  return out;
}

function list(value: unknown, field: string, max: number, itemMax: number): string[] {
  if (value === undefined || value === null) return [];
  const raw = typeof value === "string" ? [value] : value;
  if (!Array.isArray(raw)) throw new TaskBoardError(`${field} must be a list.`);
  if (raw.length > max) throw new TaskBoardError(`${field} takes up to ${max} entries.`);
  const out = raw.map((one) => text(one, field, itemMax, { line: true })).filter(Boolean);
  return [...new Set(out)];
}

function subtasks(value: unknown): TaskSubtask[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new TaskBoardError("subtasks must be a list of {text, done}.");
  if (value.length > TASK_LIMITS.subtasksMax) throw new TaskBoardError(`subtasks take up to ${TASK_LIMITS.subtasksMax} entries.`);
  return value.flatMap((one) => {
    const entry = typeof one === "string" ? { text: one, done: false } : one;
    if (!entry || typeof entry !== "object") throw new TaskBoardError("Each subtask is {text, done}.");
    const fields = entry as { text?: unknown; done?: unknown };
    const label = text(fields.text, "A subtask", TASK_LIMITS.subtaskTextMax, { line: true });
    return label ? [{ text: label, done: fields.done === true }] : [];
  });
}

function deadline(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const at = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(at)) throw new TaskBoardError("columnDueAt must be a time, like 2027-01-15T18:00:00-03:00.");
  return at;
}

function sla(value: unknown, current: TaskBoard["sla"]): TaskBoard["sla"] {
  if (value === undefined) return current;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TaskBoardError("sla maps a status to hours, like {\"AWAITING_APPROVAL\": 48}.");
  const next = { ...current };
  for (const [status, hours] of Object.entries(value)) {
    if (!isTaskStatus(status)) throw new TaskBoardError(`${status} is not a status. Statuses: ${TASK_STATUSES.join(", ")}.`);
    if (hours === null || hours === 0) { delete next[status]; continue; }
    if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 0 || hours > TASK_LIMITS.slaHoursMax) {
      throw new TaskBoardError(`An SLA is hours from 1 to ${TASK_LIMITS.slaHoursMax}.`);
    }
    next[status] = hours;
  }
  return next;
}

export function createTaskBoards(deps: TaskBoardsDeps) {
  const now = deps.now ?? Date.now;
  const file = join(deps.dataDir, TASK_BOARD_FILE);
  const data: TaskBoardFile = readTaskBoardFile(file);
  const changeListeners = new Set<(boardId: string, cardId?: string) => void>();
  const noticeListeners = new Set<(notice: TaskNotice) => void>();

  const save = () => writeTaskBoardFile(file, data);
  const changed = (boardId: string, cardId?: string) => { for (const listener of changeListeners) listener(boardId, cardId); };
  const tell = (notice: Omit<TaskNotice, "to"> & { to: Array<TaskActor | undefined> }) => {
    const to = [...new Set(notice.to.filter((actor): actor is TaskActor => Boolean(actor) && actor !== notice.by))];
    if (!to.length && !notice.chief) return;
    for (const listener of noticeListeners) listener({ ...notice, to });
  };

  function board(id: string): TaskBoard {
    const found = data.boards.find((one) => one.id === id);
    if (!found) throw new TaskBoardError("There is no such board.", 404);
    return found;
  }
  const openBoard = (id: string): TaskBoard => {
    const found = board(id);
    if (found.archivedAt) throw new TaskBoardError(`The board "${found.name}" is archived. Bring it back first.`, 409);
    return found;
  };
  function card(id: string): TaskCard {
    const found = data.cards.find((one) => one.id === id);
    if (!found) throw new TaskBoardError("There is no such card.", 404);
    return found;
  }
  const view = (one: TaskCard): TaskCardView => taskCardView(one, board(one.boardId), now());

  function workflowFor(target: TaskBoard, value: unknown, fallback: string): string {
    const raw = value === undefined ? fallback : text(value, "workflow", TASK_LIMITS.workflowMax, { line: true });
    const allowed = target.allowedWorkflows ?? [];
    if (!allowed.length) return raw;
    const hit = allowed.find((one) => one.toLowerCase() === raw.toLowerCase());
    if (hit) return hit;
    if (!raw && value === undefined) return allowed[0]!;
    throw new TaskBoardError(`The board "${target.name}" takes these workflows: ${allowed.join(", ")}.`);
  }

  function actor(target: TaskBoard, value: unknown, field: string): TaskActor {
    const id = text(value, field, 200, { line: true, required: true });
    if (!deps.actorIn(target.workspaceId, id)) throw new TaskBoardError(`${field} must be a bot or person of this board's team.`, 403);
    return id;
  }

  function dependencies(target: TaskBoard, value: unknown, self: string): string[] {
    const ids = list(value, "dependencies", TASK_LIMITS.dependenciesMax, 200);
    for (const id of ids) {
      if (id === self) throw new TaskBoardError("A card cannot depend on itself.");
      const other = data.cards.find((one) => one.id === id);
      if (!other || other.boardId !== target.id) throw new TaskBoardError(`${id} is not a card on this board.`);
    }
    const reaches = (from: string, seen = new Set<string>()): boolean => {
      if (from === self) return true;
      if (seen.has(from)) return false;
      seen.add(from);
      return (data.cards.find((one) => one.id === from)?.dependencies ?? []).some((next) => reaches(next, seen));
    };
    if (ids.some((id) => reaches(id))) throw new TaskBoardError("Those dependencies would make a loop.");
    return ids;
  }

  function record(one: TaskCard, entry: Omit<TaskHistoryEntry, "at">): void {
    one.history.push({ at: now(), ...entry });
    if (one.history.length > TASK_LIMITS.historyMax) one.history.splice(0, one.history.length - TASK_LIMITS.historyMax);
    one.updatedAt = now();
  }

  function enter(one: TaskCard, status: TaskStatus, dueAt: number | undefined): void {
    one.status = status;
    one.enteredColumnAt = now();
    if (dueAt === undefined) delete one.columnDueAt; else one.columnDueAt = dueAt;
    delete one.overdueNotifiedFor;
  }

  const boards = {
    list(workspaceIds: readonly string[] | "all", archived = false): TaskBoard[] {
      return data.boards.filter((one) => (workspaceIds === "all" || workspaceIds.includes(one.workspaceId)) && (archived || !one.archivedAt));
    },
    get: board,
    create(input: { name?: unknown; workspaceId: string; allowedWorkflows?: unknown }): TaskBoard {
      const name = text(input.name, "name", TASK_LIMITS.boardNameMax, { line: true, required: true });
      const live = data.boards.filter((one) => one.workspaceId === input.workspaceId && !one.archivedAt);
      if (live.length >= TASK_LIMITS.boardsPerWorkspace) throw new TaskBoardError(`A team has up to ${TASK_LIMITS.boardsPerWorkspace} boards. Archive one first.`, 409);
      if (live.some((one) => one.name.toLowerCase() === name.toLowerCase())) throw new TaskBoardError(`This team already has a board called "${name}".`, 409);
      const allowed = list(input.allowedWorkflows, "allowedWorkflows", TASK_LIMITS.workflowsMax, TASK_LIMITS.workflowMax);
      const created: TaskBoard = { id: newId(), name, workspaceId: input.workspaceId, ...(allowed.length ? { allowedWorkflows: allowed } : {}), sla: {}, createdAt: now() };
      data.boards.push(created);
      save();
      changed(created.id);
      return created;
    },
    update(id: string, patch: { name?: unknown; allowedWorkflows?: unknown; sla?: unknown; archived?: unknown }): TaskBoard {
      const target = board(id);
      const next = { ...target };
      if (patch.name !== undefined) {
        next.name = text(patch.name, "name", TASK_LIMITS.boardNameMax, { line: true, required: true });
        const clash = data.boards.some((one) => one.id !== id && one.workspaceId === target.workspaceId && !one.archivedAt && one.name.toLowerCase() === next.name.toLowerCase());
        if (clash) throw new TaskBoardError(`This team already has a board called "${next.name}".`, 409);
      }
      if (patch.allowedWorkflows !== undefined) {
        const allowed = list(patch.allowedWorkflows, "allowedWorkflows", TASK_LIMITS.workflowsMax, TASK_LIMITS.workflowMax);
        if (allowed.length) next.allowedWorkflows = allowed; else delete next.allowedWorkflows;
      }
      next.sla = sla(patch.sla, target.sla);
      if (patch.archived === true && !target.archivedAt) next.archivedAt = now();
      if (patch.archived === false) delete next.archivedAt;
      Object.assign(target, next);
      if (!next.allowedWorkflows) delete target.allowedWorkflows;
      if (!next.archivedAt) delete target.archivedAt;
      save();
      changed(id);
      return target;
    },
  };

  const cards = {
    list(filter: CardFilter): TaskCardView[] {
      return data.cards
        .filter((one) => filter.boardIds.includes(one.boardId))
        .filter((one) => !filter.workflow || one.workflow.toLowerCase() === filter.workflow.toLowerCase())
        .filter((one) => !filter.status || one.status === filter.status)
        .filter((one) => !filter.assignee || one.assignee === filter.assignee)
        .map(view)
        .filter((one) => filter.overdue === undefined || one.overdue === filter.overdue);
    },
    get: (id: string): TaskCardView => view(card(id)),
    boardOf: (id: string): TaskBoard => board(card(id).boardId),

    create(boardId: string, input: CardInput, by: TaskActor): TaskCardView {
      const target = openBoard(boardId);
      if (data.cards.filter((one) => one.boardId === boardId).length >= TASK_LIMITS.cardsPerBoard) {
        throw new TaskBoardError(`A board holds up to ${TASK_LIMITS.cardsPerBoard} cards. Archive the board or move cards first.`, 409);
      }
      const status = input.status === undefined ? "RESEARCHED" : input.status;
      if (!isTaskStatus(status)) throw new TaskBoardError(`status is one of ${TASK_STATUSES.join(", ")}.`);
      const priority = input.priority === undefined ? "normal" : input.priority;
      if (!isTaskPriority(priority)) throw new TaskBoardError("priority is low, normal, high or urgent.");
      const id = newId();
      const blockers = text(input.blockers, "blockers", TASK_LIMITS.blockersMax);
      if (status === "BLOCKED" && !blockers) throw new TaskBoardError("A blocked card says why: fill blockers.");
      const at = now();
      const created: TaskCard = {
        id, boardId, title: text(input.title, "title", TASK_LIMITS.titleMax, { line: true, required: true }),
        workflow: workflowFor(target, input.workflow, ""),
        sender: by,
        assignee: input.assignee === undefined ? by : actor(target, input.assignee, "assignee"),
        ...(input.recipient === undefined || input.recipient === null || input.recipient === "" ? {} : { recipient: actor(target, input.recipient, "recipient") }),
        status, priority: priority as TaskPriority,
        description: text(input.description, "description", TASK_LIMITS.descriptionMax),
        subtasks: subtasks(input.subtasks),
        files: list(input.files, "files", TASK_LIMITS.filesMax, TASK_LIMITS.fileMax),
        dependencies: dependencies(target, input.dependencies, id),
        nextAction: text(input.nextAction, "nextAction", TASK_LIMITS.nextActionMax, { line: true }),
        blockers,
        ...(deadline(input.columnDueAt) === undefined ? {} : { columnDueAt: deadline(input.columnDueAt)! }),
        enteredColumnAt: at,
        history: [{ at, by, to: status }],
        createdAt: at, updatedAt: at,
      };
      data.cards.push(created);
      save();
      changed(boardId, id);
      const shown = view(created);
      if (created.assignee !== by) tell({ kind: "assigned", card: shown, board: target, by, to: [created.assignee], chief: false });
      if (status === "BLOCKED") tell({ kind: "blocked", card: shown, board: target, by, to: [created.sender], chief: true });
      return shown;
    },

    update(id: string, patch: CardInput, by: TaskActor): TaskCardView {
      const one = card(id);
      const target = openBoard(one.boardId);
      const next: TaskCard = { ...one };
      if (patch.title !== undefined) next.title = text(patch.title, "title", TASK_LIMITS.titleMax, { line: true, required: true });
      if (patch.workflow !== undefined) next.workflow = workflowFor(target, patch.workflow, one.workflow);
      if (patch.priority !== undefined) {
        if (!isTaskPriority(patch.priority)) throw new TaskBoardError("priority is low, normal, high or urgent.");
        next.priority = patch.priority;
      }
      if (patch.description !== undefined) next.description = text(patch.description, "description", TASK_LIMITS.descriptionMax);
      if (patch.subtasks !== undefined) next.subtasks = subtasks(patch.subtasks);
      if (patch.files !== undefined) next.files = list(patch.files, "files", TASK_LIMITS.filesMax, TASK_LIMITS.fileMax);
      if (patch.dependencies !== undefined) next.dependencies = dependencies(target, patch.dependencies, id);
      if (patch.nextAction !== undefined) next.nextAction = text(patch.nextAction, "nextAction", TASK_LIMITS.nextActionMax, { line: true });
      if (patch.blockers !== undefined) next.blockers = text(patch.blockers, "blockers", TASK_LIMITS.blockersMax);
      if (next.status === "BLOCKED" && !next.blockers) throw new TaskBoardError("A blocked card says why: blockers cannot be empty while it is BLOCKED.");
      if (patch.columnDueAt !== undefined) {
        const due = deadline(patch.columnDueAt);
        if (due === undefined) delete next.columnDueAt; else next.columnDueAt = due;
        delete next.overdueNotifiedFor;
      }
      Object.assign(one, next);
      if (next.columnDueAt === undefined) delete one.columnDueAt;
      if (next.overdueNotifiedFor === undefined) delete one.overdueNotifiedFor;
      record(one, { by, note: "Edited" });
      save();
      changed(one.boardId, id);
      return view(one);
    },

    move(id: string, input: { status?: unknown; note?: unknown; blockers?: unknown; assignee?: unknown }, by: TaskActor): TaskCardView {
      const one = card(id);
      const target = openBoard(one.boardId);
      if (!isTaskStatus(input.status)) throw new TaskBoardError(`status is one of ${TASK_STATUSES.join(", ")}.`);
      const to = input.status;
      const note = text(input.note, "note", TASK_LIMITS.noteMax);
      const blockers = input.blockers === undefined ? (to === "BLOCKED" ? one.blockers : "") : text(input.blockers, "blockers", TASK_LIMITS.blockersMax);
      if (to === "BLOCKED" && !blockers) throw new TaskBoardError("Say why it is blocked: blockers is required to move a card to BLOCKED.");
      const assignee = input.assignee === undefined || input.assignee === "" ? one.assignee : actor(target, input.assignee, "assignee");
      const from = one.status;
      if (from === to && assignee === one.assignee) return view(one);
      const previous = one.assignee;
      if (from !== to) enter(one, to, undefined);
      one.assignee = assignee;
      one.blockers = blockers;
      record(one, { by, ...(from !== to ? { from, to } : {}), ...(note ? { note } : assignee !== previous ? { note: `Assigned to ${assignee}` } : {}) });
      save();
      changed(one.boardId, id);
      const shown = view(one);
      const handedOver = assignee !== previous ? assignee : undefined;
      if (to === "BLOCKED" && from !== to) tell({ kind: "blocked", card: shown, board: target, by, to: [one.sender, handedOver], chief: true });
      else if (TASK_ENDING_STATUSES.includes(to) && from !== to) tell({ kind: "ended", card: shown, board: target, by, to: [one.sender, handedOver], chief: false });
      else tell({ kind: "moved", card: shown, board: target, by, to: [handedOver, one.sender], chief: false });
      return shown;
    },

    comment(id: string, note: unknown, by: TaskActor): TaskCardView {
      const one = card(id);
      openBoard(one.boardId);
      record(one, { by, note: text(note, "note", TASK_LIMITS.noteMax, { required: true }) });
      save();
      changed(one.boardId, id);
      return view(one);
    },

    assign(id: string, input: { assignee?: unknown; recipient?: unknown; note?: unknown }, by: TaskActor): TaskCardView {
      const one = card(id);
      const target = openBoard(one.boardId);
      if (input.assignee === undefined && input.recipient === undefined) throw new TaskBoardError("Name an assignee, a recipient, or both.");
      const previous = one.assignee;
      if (input.assignee !== undefined) one.assignee = actor(target, input.assignee, "assignee");
      if (input.recipient === null || input.recipient === "") delete one.recipient;
      else if (input.recipient !== undefined) one.recipient = actor(target, input.recipient, "recipient");
      const note = text(input.note, "note", TASK_LIMITS.noteMax);
      record(one, { by, note: note || `Assigned to ${one.assignee}${one.recipient ? `, then to ${one.recipient}` : ""}` });
      save();
      changed(one.boardId, id);
      const shown = view(one);
      if (one.assignee !== previous) tell({ kind: "assigned", card: shown, board: target, by, to: [one.assignee], chief: false });
      return shown;
    },
  };

  /** Marks every card newly past its column deadline and reports it once per deadline. */
  function sweep(): number {
    const at = now();
    let found = 0;
    for (const one of data.cards) {
      const target = data.boards.find((candidate) => candidate.id === one.boardId);
      if (!target || target.archivedAt) continue;
      const shown = taskCardView(one, target, at);
      if (!shown.overdue || shown.dueAt === null || one.overdueNotifiedFor === shown.dueAt) continue;
      one.overdueNotifiedFor = shown.dueAt;
      found++;
      tell({ kind: "overdue", card: { ...shown, overdueNotifiedFor: shown.dueAt }, board: target, to: [one.assignee], chief: true, dueAt: shown.dueAt });
      changed(one.boardId, one.id);
    }
    if (found) save();
    return found;
  }

  /** The next column deadline not yet reported, for the sweep timer. */
  function nextDueAt(): number | null {
    let next: number | null = null;
    for (const one of data.cards) {
      const target = data.boards.find((candidate) => candidate.id === one.boardId);
      if (!target || target.archivedAt) continue;
      const shown = taskCardView(one, target, now());
      if (shown.dueAt === null || one.overdueNotifiedFor === shown.dueAt) continue;
      if (next === null || shown.dueAt < next) next = shown.dueAt;
    }
    return next;
  }

  return {
    boards, cards, sweep, nextDueAt,
    onChange(listener: (boardId: string, cardId?: string) => void) { changeListeners.add(listener); return () => changeListeners.delete(listener); },
    onNotice(listener: (notice: TaskNotice) => void) { noticeListeners.add(listener); return () => noticeListeners.delete(listener); },
  };
}

export type TaskBoards = ReturnType<typeof createTaskBoards>;
