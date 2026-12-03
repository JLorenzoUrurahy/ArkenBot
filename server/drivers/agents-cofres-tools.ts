import { COFRES_FILES_INTERNAL, COFRES_ORGANIZER_INTERNAL } from "../../shared/cofres.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const COFRES_TOOL_NAMES: ReadonlySet<string> = new Set(["cofres"]);
const ORGANIZER_ACTIONS = new Set(["agenda", "add", "update", "remove"]);

export async function callCofresTool(_name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const input = (args && typeof args === "object" && !Array.isArray(args) ? args : {}) as Record<string, Json>;
  const organizer = ORGANIZER_ACTIONS.has(String(input.action));
  const { fields, ...rest } = input;
  const body = organizer
    ? { ...(fields && typeof fields === "object" && !Array.isArray(fields) ? fields : {}), ...rest, action: String(input.action) === "agenda" ? "list" : input.action }
    : rest;
  const { ok, body: answer } = await context.client.apiResponse(organizer ? COFRES_ORGANIZER_INTERNAL : COFRES_FILES_INTERNAL, { method: "POST", body: JSON.stringify(body) });
  return ok ? { text: String(answer.text ?? "Done.") } : { text: String(answer.error ?? "The Cofres did not answer. Try again shortly."), isError: true };
}

export const COFRES_TOOL_DEFINITIONS = [
  {
    name: "cofres",
    description: "The person's Cofres: Obsidian-style Markdown vaults and files (paths like Main/Notes/Plan.md; list without path shows the vaults), and their reminders, to-dos and projects. Files: list, read, write (mode), mkdir, move or copy (to; renames too), delete (30-day trash), search (query). Organizer: agenda lists all; add, update or remove a kind, by id, with fields {title or name, notes, at (ISO time with offset), due (YYYY-MM-DD), done, status, projectId, link (a Cofres path)}. A reminder reaches the person at its time.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["list", "read", "write", "mkdir", "move", "copy", "delete", "search", "agenda", "add", "update", "remove"] },
        path: { type: "string" },
        to: { type: "string" },
        content: { type: "string" },
        mode: { type: "string", enum: ["create", "replace", "append"] },
        query: { type: "string" },
        kind: { type: "string", enum: ["reminder", "todo", "project"] },
        id: { type: "string" },
        fields: { type: "object" },
      },
      required: ["action"],
    },
  },
];
