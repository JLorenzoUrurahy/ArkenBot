import { fitToolListToShare } from "../tool-list-budget.ts";
import type { ChatToolDefinition } from "./chat-mcp-tools.ts";

export const FIND_TOOLS = "find_tools";
export const FIND_TOOLS_DEFINITION: ChatToolDefinition = {
  type: "function",
  function: {
    name: FIND_TOOLS,
    description: "Most of your tools are not listed, to save tokens. Search them by keywords (\"calendar\", \"send email\", \"task board\"); the best matches are listed from your next step on.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
};

const FOUND_PER_SEARCH = 5;
const NAMES_SHOWN_CHARS = 1_500;

const bytes = (definitions: readonly ChatToolDefinition[]) => Buffer.byteLength(JSON.stringify(definitions));
const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 1);

function compacted(definitions: readonly ChatToolDefinition[], share: number): ChatToolDefinition[] {
  const fitted = fitToolListToShare(definitions.map(({ function: tool }) => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters })), share);
  return fitted.tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description ?? "", parameters: (tool.inputSchema ?? { type: "object" }) as Record<string, unknown> } }));
}

/** One conversation's tools under a byte budget: the ones it searched for, most recent first, and a search over the rest. */
export class LeanTools {
  private found: string[] = [];

  /** `all` when it fits `budget`; else `always`, the search tool and the found tools that still fit. */
  shown(all: readonly ChatToolDefinition[], budget: number, always: readonly ChatToolDefinition[] = []): ChatToolDefinition[] {
    if (bytes(all) <= budget) return [...all];
    const fixed = [...always.filter((definition) => all.includes(definition)), FIND_TOOLS_DEFINITION];
    const byName = new Map(all.map((definition) => [definition.function.name, definition]));
    this.found = this.found.filter((name) => byName.has(name));
    const share = Math.max(0, budget - bytes(fixed));
    let kept = this.found.map((name) => byName.get(name)!).filter((definition) => !fixed.includes(definition));
    let fitted = compacted(kept, share);
    while (kept.length && bytes(fitted) > share) {
      kept = kept.slice(1);
      fitted = compacted(kept, share);
    }
    return [...fixed, ...fitted];
  }

  /** The answer to a search: the best matches by name and description, now listed. */
  find(query: unknown, all: readonly ChatToolDefinition[]): string {
    const asked = new Set(words(typeof query === "string" ? query : ""));
    const scored = all.filter((definition) => definition.function.name !== FIND_TOOLS).map((definition) => {
      const name = new Set(words(definition.function.name)), description = new Set(words(definition.function.description));
      return { definition, score: [...asked].reduce((sum, word) => sum + (name.has(word) ? 3 : 0) + (description.has(word) ? 1 : 0), 0) };
    }).filter((entry) => entry.score > 0).sort((left, right) => right.score - left.score).slice(0, FOUND_PER_SEARCH);
    if (!scored.length) {
      const names = all.map((definition) => definition.function.name).join(", ");
      return `No tool matches those words. Search again with words from these names: ${names.length > NAMES_SHOWN_CHARS ? `${names.slice(0, NAMES_SHOWN_CHARS)}…` : names}`;
    }
    const names = scored.map((entry) => entry.definition.function.name);
    this.found = [...this.found.filter((name) => !names.includes(name)), ...names.reverse()];
    return `Listed from your next step:\n${scored.map(({ definition }) => `- ${definition.function.name}: ${definition.function.description.slice(0, 160)}`).join("\n")}`;
  }
}
