// `task-board.json` in the data folder. A missing or unreadable file is an empty board set, and a record that does not
// parse is left out, so one bad record never hides the rest.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

import { TASK_LIMITS, TASK_PRIORITIES, TASK_STATUSES, type TaskBoard, type TaskCard } from "../../shared/task-board.ts";
import { writeFileAtomic } from "../atomic.ts";

export const TASK_BOARD_FILE = "task-board.json";

const id = z.string().min(1).max(200);
const status = z.enum(TASK_STATUSES);
const boardSchema = z.looseObject({
  id, name: z.string().min(1).max(TASK_LIMITS.boardNameMax), workspaceId: z.string().max(400),
  allowedWorkflows: z.array(z.string().max(TASK_LIMITS.workflowMax)).max(TASK_LIMITS.workflowsMax).optional(),
  sla: z.partialRecord(status, z.number().positive().max(TASK_LIMITS.slaHoursMax)),
  archivedAt: z.number().optional(),
  createdAt: z.number(),
});
const cardSchema = z.looseObject({
  id, title: z.string().min(1).max(TASK_LIMITS.titleMax), boardId: id, workflow: z.string().max(TASK_LIMITS.workflowMax),
  sender: id, assignee: id, recipient: id.optional(),
  status, priority: z.enum(TASK_PRIORITIES),
  description: z.string().max(TASK_LIMITS.descriptionMax),
  subtasks: z.array(z.object({ text: z.string().max(TASK_LIMITS.subtaskTextMax), done: z.boolean() })).max(TASK_LIMITS.subtasksMax),
  files: z.array(z.string().max(TASK_LIMITS.fileMax)).max(TASK_LIMITS.filesMax),
  dependencies: z.array(id).max(TASK_LIMITS.dependenciesMax),
  nextAction: z.string().max(TASK_LIMITS.nextActionMax),
  blockers: z.string().max(TASK_LIMITS.blockersMax),
  columnDueAt: z.number().optional(),
  enteredColumnAt: z.number(),
  overdueNotifiedFor: z.number().optional(),
  history: z.array(z.object({ at: z.number(), by: z.string(), from: status.optional(), to: status.optional(), note: z.string().optional() })),
  createdAt: z.number(), updatedAt: z.number(),
});
const fileSchema = z.object({ version: z.literal(1), boards: z.array(z.unknown()), cards: z.array(z.unknown()) });

export interface TaskBoardFile {
  boards: TaskBoard[];
  cards: TaskCard[];
}

function parsed<T>(schema: z.ZodType, items: unknown[]): T[] {
  return items.flatMap((candidate) => {
    const one = schema.safeParse(candidate);
    return one.success ? [one.data as T] : [];
  });
}

export function readTaskBoardFile(file: string): TaskBoardFile {
  try {
    const data = fileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    if (!data.success) return { boards: [], cards: [] };
    return { boards: parsed<TaskBoard>(boardSchema, data.data.boards), cards: parsed<TaskCard>(cardSchema, data.data.cards) };
  } catch {
    return { boards: [], cards: [] };
  }
}

export function writeTaskBoardFile(file: string, data: TaskBoardFile): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileAtomic(file, JSON.stringify({ version: 1, boards: data.boards, cards: data.cards }), { mode: 0o600 });
}
