// One tool with an action, not one per action: the CLIs drop tools once the definitions pass their byte budget.
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const TASK_BOARD_ACTIONS = [
  "help", "create_board", "list_boards", "update_board", "archive_board", "create", "list", "get", "move", "update", "comment", "assign",
] as const;

export const TASK_BOARD_TOOL_NAMES: ReadonlySet<string> = new Set(["task_board"]);

export async function callTaskBoardTool(_name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const input = (args && typeof args === "object" && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
  const action = String(input.action ?? "");
  if (!(TASK_BOARD_ACTIONS as readonly string[]).includes(action)) return { text: `action must be one of: ${TASK_BOARD_ACTIONS.join(", ")}.`, isError: true };
  const { ok, body } = await context.client.apiResponse(`/api/internal/task-board/${action}`, { method: "POST", body: JSON.stringify(input) });
  return ok ? { text: String(body.text ?? "") } : { text: String(body.error ?? "The task board did not answer. Try again shortly."), isError: true };
}

export const TASK_BOARD_TOOL_DEFINITIONS = [
  {
    name: "task_board",
    description: "Team task boards: action help first.",
    inputSchema: {
      type: "object",
      properties: { action: { type: "string" } },
      required: ["action"],
    },
  },
];
