import { bm25Ranker } from "../mcp-directory.ts";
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

const FOUND_PER_SEARCH = 3;
const NAMES_SHOWN_CHARS = 1_500;

const bytes = (definitions: readonly ChatToolDefinition[]) => Buffer.byteLength(JSON.stringify(definitions));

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

  /** The answer to a search: the best matches, now listed. */
  async find(query: unknown, all: readonly ChatToolDefinition[]): Promise<string> {
    const searched = all.filter((definition) => definition.function.name !== FIND_TOOLS);
    const ranked = await bm25Ranker(typeof query === "string" ? query : "", searched.map(({ function: tool }) => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters })), FOUND_PER_SEARCH);
    const scored = ranked.flatMap((tool) => searched.filter((definition) => definition.function.name === tool.name).map((definition) => ({ definition })));
    if (!scored.length) {
      const names = all.map((definition) => definition.function.name).join(", ");
      return `No tool matches those words. Search again with words from these names: ${names.length > NAMES_SHOWN_CHARS ? `${names.slice(0, NAMES_SHOWN_CHARS)}…` : names}`;
    }
    const names = scored.map((entry) => entry.definition.function.name);
    this.found = [...this.found.filter((name) => !names.includes(name)), ...names.reverse()];
    return `Listed from your next step:\n${scored.map(({ definition }) => `- ${definition.function.name}: ${definition.function.description.slice(0, 160)}`).join("\n")}`;
  }
}
