import { TASK_BOARD_ROUTE, type TaskCardView, type TaskPriority, type TaskStatus } from "../../../shared/task-board";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api } from "@/state/api";

export type NamedCard = TaskCardView & { assigneeName?: string; senderName?: string; recipientName?: string };

export const statusLabel = (status: TaskStatus): string => t(`taskBoard.status.${status}` as LocaleKey);
export const priorityLabel = (priority: TaskPriority): string => t(`taskBoard.priority.${priority}` as LocaleKey);

export function send<T>(path: string, method: "POST" | "PATCH", body: unknown): Promise<T> {
  return api<T>(`${TASK_BOARD_ROUTE}${path}`, { method, body: JSON.stringify(body) });
}

const pad = (value: number) => String(value).padStart(2, "0");

/** An epoch time as a datetime-local field's value, in this computer's time zone. */
export function toLocalInput(at: number | undefined | null): string {
  if (typeof at !== "number") return "";
  const date = new Date(at);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const at = new Date(value).getTime();
  return Number.isFinite(at) ? at : null;
}

export const lines = (value: string): string[] => value.split("\n").map((one) => one.trim()).filter(Boolean);
