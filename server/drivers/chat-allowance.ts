import { ChatHttpError } from "./openai-chat-refusals.ts";

/** A provider's free or metered allowance, as the chat runtime asks about it. */
export interface ChatAllowance {
  /** Every HTTP answer's status and headers, before its body is read. */
  seen(model: string, status: number, headers: Headers): void;
  /** How long the allowance asks to wait, when this refusal is the allowance and not another failure. */
  refused(model: string, status: number, body: string, headers: Headers): { waitMs: number } | undefined;
  used(model: string, tokens: number): void;
  /** The share of a request refused as too large that fits, when the refusal counted it. */
  fits(body: string): number | undefined;
  /** The bytes of tool definitions one request may carry; undefined when the allowance has room for them all. */
  toolBytes(model: string): number | undefined;
}

/** A wait up to this long is waited out inside the turn; a longer one hands the turn to the bot's backup. */
export const ALLOWANCE_WAIT_MS = 90_000;

/** The allowance is spent until `resetsAt`: nothing ran, and asking again before then is refused again. */
export class AllowanceSpentError extends Error {
  readonly resetsAt: number;
  constructor(message: string, resetsAt: number) {
    super(message);
    this.resetsAt = resetsAt;
  }
}

/** A per-minute limit: nothing ran, and the same request goes through after `waitMs`. */
export class AllowanceWaitError extends ChatHttpError {
  readonly waitMs: number;
  constructor(message: string, waitMs: number) {
    super(429, message);
    this.waitMs = waitMs;
  }
}

export function allowanceRefusal(allowance: ChatAllowance | undefined, model: string, status: number, body: string, headers: Headers, message: string, now = Date.now()): Error | undefined {
  const refused = allowance?.refused(model, status, body, headers);
  if (!refused) return undefined;
  return refused.waitMs > ALLOWANCE_WAIT_MS ? new AllowanceSpentError(message, now + refused.waitMs) : new AllowanceWaitError(message, refused.waitMs);
}
