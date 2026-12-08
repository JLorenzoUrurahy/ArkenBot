// What a Groq account's allowance holds for each model: requests a day and tokens a minute as Groq's own headers report
// them, tokens a day counted here (Groq reports that figure only when it refuses), and until when a model is refused.
// Headers and the 429 body: https://console.groq.com/docs/rate-limits
import { readFileSync } from "node:fs";

import { writeFileAtomic } from "./atomic.ts";
import type { ChatAllowance } from "./drivers/chat-allowance.ts";

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** Groq's free plan for its chat models; an account's real figures replace these as its answers carry them. */
export const GROQ_FREE_TOKENS_A_DAY = 200_000;
export const GROQ_FREE_TOKENS_A_MINUTE = 8_000;
/** An account with more tokens a minute than this takes every tool definition. */
const LEAN_UNDER_TOKENS_A_MINUTE = 30_000;
/** Tool definitions take about this many bytes per token of the minute's allowance: a fifth of it, at four bytes a token. */
const TOOL_BYTES_PER_MINUTE_TOKEN = 0.75;
const UNNAMED_WAIT_MS = HOUR_MS;
export const ALLOWANCE_ALERT_LEVELS = [50, 75, 90, 100] as const;

export type GroqMetric = "requests" | "tokens";
export interface GroqAllowanceAlert { model: string; metric: GroqMetric; level: number; estimated: boolean; resetsAt: number | null }

interface ModelState {
  requestsLimit?: number;
  requestsRemaining?: number;
  requestsResetAt?: number;
  tokensAMinute?: number;
  tokensADay?: number;
  /** Tokens used, by the hour they were used in. */
  spent: Array<[hour: number, tokens: number]>;
  heldUntil?: number;
  heldBy?: string;
  checkedAt?: number;
  alerted: Partial<Record<GroqMetric, number>>;
}

export interface GroqModelAllowance {
  model: string;
  /** From Groq's headers; null until an answer carried them. */
  requests: { limit: number; used: number; resetsAt: number | null } | null;
  /** Counted here over the last 24 hours. `limitKnown` is false while the limit is the free plan's published one. */
  tokens: { limit: number; used: number; limitKnown: boolean };
  tokensAMinute: number | null;
  heldUntil: number | null;
  heldBy: string | null;
  checkedAt: number | null;
}

/** "2m59.56s", "7.66s", "1h2m3s" or "120ms", as Groq writes a wait. */
export function groqWaitMs(text: string | null | undefined): number | undefined {
  const match = /^(?:(\d+)h)?(?:(\d+)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/.exec(text?.trim() ?? "");
  if (!match || !match[0]) return undefined;
  return Math.ceil(Number(match[1] ?? 0) * HOUR_MS + Number(match[2] ?? 0) * 60_000 + Number(match[3] ?? 0) * 1_000 + Number(match[4] ?? 0));
}

const REFUSED_ON = /\((TPM|TPD|RPM|RPD)\): Limit (\d+)(?:, Used (\d+))?(?:, Requested (\d+))?/;
const TRY_AGAIN = /try again in ([0-9hms.]+?)\.?(?:\s|$)/i;

function count(headers: Headers, name: string): number | undefined {
  const value = headers.get(name);
  return value !== null && /^\d+$/.test(value.trim()) ? Number(value) : undefined;
}

export class GroqAllowance implements ChatAllowance {
  private models = new Map<string, ModelState>();
  private file: string | undefined;
  private onAlert: ((alert: GroqAllowanceAlert) => void) | undefined;
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Where the counts are kept across restarts, and who hears that an allowance is running out. */
  configure(options: { file: string; onAlert?: (alert: GroqAllowanceAlert) => void }): void {
    this.file = options.file;
    this.onAlert = options.onAlert;
    try {
      const saved = JSON.parse(readFileSync(options.file, "utf8")) as Record<string, ModelState>;
      for (const [model, state] of Object.entries(saved)) {
        if (Array.isArray(state?.spent)) this.models.set(model, { ...state, alerted: state.alerted ?? {} });
      }
    } catch {
      // No counts yet.
    }
  }

  private state(model: string): ModelState {
    let state = this.models.get(model);
    if (!state) this.models.set(model, state = { spent: [], alerted: {} });
    return state;
  }

  private save(): void {
    if (!this.file) return;
    try { writeFileAtomic(this.file, JSON.stringify(Object.fromEntries(this.models)), { mode: 0o600 }); }
    catch { /* The counts still hold in memory. */ }
  }

  private spentInDay(state: ModelState): number {
    const from = this.now() - DAY_MS;
    state.spent = state.spent.filter(([hour]) => hour * HOUR_MS > from);
    return state.spent.reduce((sum, [, tokens]) => sum + tokens, 0);
  }

  private alert(model: string, state: ModelState): void {
    const lines: Array<{ metric: GroqMetric; percent: number; estimated: boolean; resetsAt: number | null }> = [
      { metric: "tokens", percent: this.spentInDay(state) / (state.tokensADay ?? GROQ_FREE_TOKENS_A_DAY) * 100, estimated: true, resetsAt: null },
    ];
    if (state.requestsLimit && state.requestsRemaining !== undefined) {
      lines.push({ metric: "requests", percent: (state.requestsLimit - state.requestsRemaining) / state.requestsLimit * 100, estimated: false, resetsAt: state.requestsResetAt ?? null });
    }
    for (const line of lines) {
      const level = [...ALLOWANCE_ALERT_LEVELS].reverse().find((step) => line.percent >= step) ?? 0;
      const told = state.alerted[line.metric] ?? 0;
      if (level > told) this.onAlert?.({ model, metric: line.metric, level, estimated: line.estimated, resetsAt: line.resetsAt });
      if (level !== told) state.alerted[line.metric] = level;
    }
  }

  seen(model: string, status: number, headers: Headers): void {
    const state = this.state(model), now = this.now();
    const requestsLimit = count(headers, "x-ratelimit-limit-requests"), requestsRemaining = count(headers, "x-ratelimit-remaining-requests");
    const tokensAMinute = count(headers, "x-ratelimit-limit-tokens"), requestsReset = groqWaitMs(headers.get("x-ratelimit-reset-requests"));
    if (requestsLimit === undefined && tokensAMinute === undefined) return;
    if (requestsLimit !== undefined) state.requestsLimit = requestsLimit;
    if (requestsRemaining !== undefined) state.requestsRemaining = requestsRemaining;
    if (requestsReset !== undefined) state.requestsResetAt = now + requestsReset;
    if (tokensAMinute !== undefined) state.tokensAMinute = tokensAMinute;
    state.checkedAt = now;
    if (status < 400 && (state.heldUntil ?? 0) > now) { delete state.heldUntil; delete state.heldBy; }
    this.alert(model, state);
    this.save();
  }

  refused(model: string, status: number, body: string, headers: Headers): { waitMs: number } | undefined {
    if (status !== 429) return undefined;
    const state = this.state(model), now = this.now();
    const on = REFUSED_ON.exec(body);
    const retryAfter = Number(headers.get("retry-after"));
    const waitMs = groqWaitMs(TRY_AGAIN.exec(body)?.[1]) ?? (Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter * 1_000) : UNNAMED_WAIT_MS);
    if (on?.[1] === "TPD") {
      state.tokensADay = Number(on[2]);
      if (on[3] !== undefined) state.spent = [[Math.floor(now / HOUR_MS), Number(on[3])]];
    }
    if (on?.[1] === "TPM") state.tokensAMinute = Number(on[2]);
    state.heldUntil = now + waitMs;
    state.heldBy = on?.[1] ?? "429";
    state.checkedAt = now;
    this.alert(model, state);
    this.save();
    return { waitMs };
  }

  used(model: string, tokens: number): void {
    if (!Number.isFinite(tokens) || tokens <= 0) return;
    const state = this.state(model), hour = Math.floor(this.now() / HOUR_MS);
    const last = state.spent.at(-1);
    if (last && last[0] === hour) last[1] += tokens;
    else state.spent.push([hour, tokens]);
    this.alert(model, state);
    this.save();
  }

  fits(body: string): number | undefined {
    const on = REFUSED_ON.exec(body);
    const limit = Number(on?.[2]), requested = Number(on?.[4]);
    return on?.[1] === "TPM" && requested > limit && limit > 0 ? limit / requested * 0.8 : undefined;
  }

  toolBytes(model: string): number | undefined {
    const tokensAMinute = this.models.get(model)?.tokensAMinute ?? GROQ_FREE_TOKENS_A_MINUTE;
    return tokensAMinute > LEAN_UNDER_TOKENS_A_MINUTE ? undefined : Math.round(tokensAMinute * TOOL_BYTES_PER_MINUTE_TOKEN);
  }

  report(): GroqModelAllowance[] {
    const now = this.now();
    return [...this.models].map(([model, state]) => ({
      model,
      requests: state.requestsLimit && state.requestsRemaining !== undefined
        ? { limit: state.requestsLimit, used: state.requestsLimit - state.requestsRemaining, resetsAt: state.requestsResetAt ?? null } : null,
      tokens: { limit: state.tokensADay ?? GROQ_FREE_TOKENS_A_DAY, used: this.spentInDay(state), limitKnown: state.tokensADay !== undefined },
      tokensAMinute: state.tokensAMinute ?? null,
      heldUntil: (state.heldUntil ?? 0) > now ? state.heldUntil! : null,
      heldBy: (state.heldUntil ?? 0) > now ? state.heldBy ?? null : null,
      checkedAt: state.checkedAt ?? null,
    })).sort((left, right) => left.model.localeCompare(right.model));
  }
}

/** The allowance of the one Groq key an installation saves. */
export const groqAllowance = new GroqAllowance();
