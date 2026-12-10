import { groqAllowance } from "../groq-allowance.ts";
import type { ModelSelection } from "../../shared/wire.ts";
import type { ServerLineKey } from "../server-lines.ts";

const LINES = { requests: "server.groqAllowance.requests", tokens: "server.groqAllowance.tokens", requestsSpent: "server.groqAllowance.requestsSpent", tokensSpent: "server.groqAllowance.tokensSpent" } as const satisfies Record<string, ServerLineKey>;

type Bot = { hidden?: boolean; modelSelection: ModelSelection; fallback?: ModelSelection[] };

/** Keeps the Groq counts in `file` and tells the person, through the bot that runs on the model, as its day runs out. */
export function startGroqAllowanceAlerts<B extends Bot>(deps: { file: string; bots: () => readonly B[]; line: (key: ServerLineKey, params: Record<string, string>) => string; tell: (about: B, text: string) => void }): void {
  groqAllowance.configure({ file: deps.file, onAlert: ({ model, metric, level }) => {
    const shown = deps.bots().filter((bot) => !bot.hidden);
    const about = shown.find((bot) => bot.modelSelection.model === model) ?? shown.find((bot) => bot.fallback?.some((backup) => backup.model === model)) ?? shown[0];
    if (about) deps.tell(about, deps.line(LINES[level >= 100 ? (`${metric}Spent` as const) : metric], { model, level: String(level) }));
  } });
}
