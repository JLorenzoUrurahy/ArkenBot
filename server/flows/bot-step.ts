import type { HostTurnResult } from "../coordinator.ts";
import type { BotStepResult } from "./flow-manager.ts";

export interface BotStepHost {
  shuttingDown(): boolean;
  openThread(botId: string, title: string): string | null;
  startTurn(botId: string, prompt: string, threadId: string, settled: (outcome: HostTurnResult) => void, failed: (message: string) => void): Promise<unknown>;
}

const STEP_TIMEOUT_MS = 30 * 60_000;

/** One bot turn on a conversation of its own, settled by its outcome; a turn that never reports one fails after 30 minutes. */
export function botStepRunner(host: BotStepHost, timeoutMs = STEP_TIMEOUT_MS) {
  return (botId: string, prompt: string, title: string, onThread: (threadId: string) => void): Promise<BotStepResult> =>
    new Promise((resolve) => {
      if (host.shuttingDown()) return resolve({ ok: false, text: "", error: "the server is shutting down" });
      const threadId = host.openThread(botId, title);
      if (!threadId) return resolve({ ok: false, text: "", error: "the bot's conversation could not be opened" });
      onThread(threadId);
      let done = false;
      const settle = (result: BotStepResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => settle({ ok: false, text: "", error: "the bot did not finish within 30 minutes" }), timeoutMs);
      timer.unref?.();
      host.startTurn(botId, prompt, threadId,
        (outcome) => settle(outcome.ok ? { ok: true, text: outcome.text } : { ok: false, text: outcome.text, error: outcome.failure?.text || outcome.text || "the bot's turn failed" }),
        (message) => settle({ ok: false, text: "", error: message }),
      ).catch((error: unknown) => settle({ ok: false, text: "", error: error instanceof Error ? error.message : String(error) }));
    });
}
