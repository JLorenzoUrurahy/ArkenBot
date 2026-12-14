/** The longest description the Flow Copilot takes. */
export const COPILOT_DESCRIPTION_MAX = 4000;

/** What a bot is asked so its reply is a flow in the shape POST /api/flows takes. */
export function copilotPrompt(description: string, bots: readonly { id: string; name: string }[]): string {
  return [
    "Turn the request below into a flow for ArkenBot. Reply with one JSON object and nothing else, in this shape:",
    '{"name": "...", "nodes": [...], "edges": [...]}',
    "",
    "Steps (nodes), each with a unique id of letters, digits, - or _:",
    '- {"id": "start", "kind": "start"}: exactly one; the run begins here with the input.',
    '- {"id": "...", "kind": "bot", "botId": "...", "prompt": "..."}: asks one bot; its reply becomes this step\'s output.',
    '- {"id": "...", "kind": "condition", "text": "...", "contains": "..."}: leaves by "yes" when text contains the words, else by "no".',
    '- {"id": "...", "kind": "approval", "question": "..."}: waits for the person; leaves by "approved" or "rejected".',
    '- {"id": "...", "kind": "end", "output": "..."}: the run\'s answer; leave out "output" to answer with the last reply.',
    "",
    'Edges: {"from": "...", "to": "..."} for start and bot steps; add "branch" for condition ("yes", "no") and approval ("approved", "rejected") steps, one edge per branch. An end has no edge leaving it. No loops.',
    'In every text, {{input}} is the run\'s input and {{<step id>}} is that step\'s output.',
    "Use only these bots (botId: name):",
    ...bots.map((bot) => `- ${bot.id}: ${bot.name}`),
    "Ask for an approval before anything is sent to someone or changed outside ArkenBot.",
    "",
    "Request:",
    description,
  ].join("\n");
}

/** The first JSON object in a reply, inside a code fence or not; null when there is none. */
export function copilotReply(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1];
  for (const candidate of [fenced, text]) {
    if (!candidate) continue;
    const from = candidate.indexOf("{");
    const to = candidate.lastIndexOf("}");
    if (from < 0 || to <= from) continue;
    try {
      return JSON.parse(candidate.slice(from, to + 1));
    } catch {
      continue;
    }
  }
  return null;
}
