// The task board (docs/task-board.md): cards that people and bots read and move through one pipeline, on boards that
// belong to one team's workspace.

import type { ServerFrame } from "./wire.ts";

/** The main pipeline, in order. */
export const TASK_PIPELINE = [
  "RESEARCHED", "AWAITING_APPROVAL", "APPROVED", "WRITING", "IN_PRODUCTION", "IN_EDITING", "QUALITY_CHECK", "READY_TO_PUBLISH",
  "SCHEDULED", "PUBLISHED",
] as const;
/** Reachable from any column. */
export const TASK_SIDE_STATUSES = ["ON_HOLD", "BLOCKED", "FAILED", "ARCHIVED"] as const;
export const TASK_STATUSES = [...TASK_PIPELINE, ...TASK_SIDE_STATUSES] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
/** A card here notifies whoever sent it. */
export const TASK_ENDING_STATUSES: readonly TaskStatus[] = ["PUBLISHED", "FAILED", "ARCHIVED"];

export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const isTaskStatus = (value: unknown): value is TaskStatus => typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
export const isTaskPriority = (value: unknown): value is TaskPriority => typeof value === "string" && (TASK_PRIORITIES as readonly string[]).includes(value);

export const TASK_LIMITS = {
  titleMax: 200,
  descriptionMax: 20_000,
  workflowMax: 60,
  workflowsMax: 30,
  subtasksMax: 50,
  subtaskTextMax: 300,
  filesMax: 30,
  fileMax: 1_000,
  dependenciesMax: 20,
  nextActionMax: 200,
  blockersMax: 1_000,
  noteMax: 2_000,
  historyMax: 500,
  boardNameMax: 80,
  boardsPerWorkspace: 50,
  cardsPerBoard: 2_000,
  /** An SLA is whole hours, up to a year. */
  slaHoursMax: 8_760,
} as const;

/** A bot id, or `person:<key>` for a person (`person:owner` on a personal install). */
export type TaskActor = string;
export const PERSON_ACTOR_PREFIX = "person:";
export const isPersonActor = (actor: string | undefined): boolean => Boolean(actor?.startsWith(PERSON_ACTOR_PREFIX));

export interface TaskSubtask {
  text: string;
  done: boolean;
}

export interface TaskHistoryEntry {
  at: number;
  /** Who did it: a bot id or a person actor. */
  by: TaskActor;
  /** Absent for a comment or an edit. */
  from?: TaskStatus;
  to?: TaskStatus;
  note?: string;
}

export interface TaskCard {
  id: string;
  title: string;
  boardId: string;
  /** Free text, or one of the board's allowed workflows when it lists some. */
  workflow: string;
  /** Who created or handed it over. */
  sender: TaskActor;
  /** Who has it now. */
  assignee: TaskActor;
  /** Who gets it once it is done; optional. */
  recipient?: TaskActor;
  status: TaskStatus;
  priority: TaskPriority;
  description: string;
  subtasks: TaskSubtask[];
  /** Paths or links. */
  files: string[];
  /** Ids of cards on the same board. */
  dependencies: string[];
  nextAction: string;
  /** Why it is blocked; required while the status is BLOCKED. */
  blockers: string;
  /** The deadline in the current column, epoch ms; overrides the board's SLA for that column. */
  columnDueAt?: number;
  /** When the card entered its current column; reset by every status change. */
  enteredColumnAt: number;
  /** The deadline the last overdue notice was sent for, so one deadline is reported once. */
  overdueNotifiedFor?: number;
  history: TaskHistoryEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface TaskBoard {
  id: string;
  name: string;
  workspaceId: string;
  /** When set, a card on this board takes one of these workflows. */
  allowedWorkflows?: string[];
  /** Hours a card may stay in a column before it is overdue, by status. */
  sla: Partial<Record<TaskStatus, number>>;
  archivedAt?: number;
  createdAt: number;
}

/** A card with what the reader needs to show it: whether it is past its column deadline, and that deadline. */
export interface TaskCardView extends TaskCard {
  dueAt: number | null;
  overdue: boolean;
}

export interface TaskWorkspace {
  id: string;
  /** The team's name; empty for the main team. */
  name: string;
}

export const TASK_BOARD_ROUTE = "/api/task-board";

/** GET /api/task-board: the boards and teams the caller can see. `?archived=1` includes archived boards. */
export interface TaskBoardsResponse {
  workspaces: TaskWorkspace[];
  boards: TaskBoard[];
  /** Bots and people a card can name, by workspace. */
  actors: Array<{ id: TaskActor; name: string; workspaceId: string }>;
}

/** GET /api/task-board/cards?boardId=: the board's cards. */
export interface TaskCardsResponse {
  board: TaskBoard;
  cards: TaskCardView[];
}

export interface TaskCardResponse {
  card: TaskCardView;
}

/** POST /api/task-board/boards. */
export interface TaskBoardCreateBody {
  name: string;
  workspaceId: string;
  allowedWorkflows?: string[];
}

/** PATCH /api/task-board/boards/:id. `archived: true` archives it, `false` brings it back. */
export interface TaskBoardPatchBody {
  name?: string;
  allowedWorkflows?: string[] | null;
  sla?: Partial<Record<TaskStatus, number | null>>;
  archived?: boolean;
}

/** POST /api/task-board/cards. */
export interface TaskCardCreateBody {
  boardId: string;
  title: string;
  workflow?: string;
  assignee?: TaskActor;
  recipient?: TaskActor;
  status?: TaskStatus;
  priority?: TaskPriority;
  description?: string;
  subtasks?: TaskSubtask[];
  files?: string[];
  dependencies?: string[];
  nextAction?: string;
  blockers?: string;
  columnDueAt?: number | null;
}

/** PATCH /api/task-board/cards/:id: fields to change. `columnDueAt: null` clears the column deadline. */
export interface TaskCardPatchBody {
  title?: string;
  workflow?: string;
  priority?: TaskPriority;
  description?: string;
  subtasks?: TaskSubtask[];
  files?: string[];
  dependencies?: string[];
  nextAction?: string;
  blockers?: string;
  columnDueAt?: number | null;
}

/** POST /api/task-board/cards/:id/move. `blockers` is required to move to BLOCKED. */
export interface TaskCardMoveBody {
  status: TaskStatus;
  note?: string;
  blockers?: string;
}

/** POST /api/task-board/cards/:id/comment. */
export interface TaskCardCommentBody {
  note: string;
}

/** POST /api/task-board/cards/:id/assign. `recipient: null` clears it. */
export interface TaskCardAssignBody {
  assignee?: TaskActor;
  recipient?: TaskActor | null;
  note?: string;
}

export type TaskBoardFrame = Extract<ServerFrame, { kind: "task-board.changed" }>;

/** The column deadline of `card` on `board`, epoch ms, or null when it has none. */
export function taskDueAt(card: Pick<TaskCard, "status" | "columnDueAt" | "enteredColumnAt">, board: Pick<TaskBoard, "sla">): number | null {
  if (typeof card.columnDueAt === "number") return card.columnDueAt;
  const hours = board.sla[card.status];
  return typeof hours === "number" && hours > 0 ? card.enteredColumnAt + hours * 3_600_000 : null;
}

/** An archived, published or failed card is past caring about deadlines. */
export const taskTracksDeadline = (status: TaskStatus): boolean => !TASK_ENDING_STATUSES.includes(status);

export function taskCardView(card: TaskCard, board: Pick<TaskBoard, "sla">, now: number): TaskCardView {
  const dueAt = taskTracksDeadline(card.status) ? taskDueAt(card, board) : null;
  return { ...card, dueAt, overdue: dueAt !== null && now > dueAt };
}
