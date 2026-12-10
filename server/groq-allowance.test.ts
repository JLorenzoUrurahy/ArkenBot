import { describe, expect, it } from "vitest";

import { GroqAllowance, groqWaitMs, type GroqAllowanceAlert } from "./groq-allowance.ts";

const MODEL = "openai/gpt-oss-20b";
const headers = (values: Record<string, string>) => new Headers(values);
const tpd = (used: number, wait: string) => JSON.stringify({ error: { message: `Rate limit reached for model \`${MODEL}\` in organization \`org_x\` service tier \`on_demand\` on tokens per day (TPD): Limit 200000, Used ${used}, Requested 1200. Please try again in ${wait}. Need more tokens?`, type: "tokens", code: "rate_limit_exceeded" } });

describe("Groq allowance", () => {
  it("reads Groq's waits", () => {
    expect(groqWaitMs("2m59.56s")).toBe(179_560);
    expect(groqWaitMs("7.66s")).toBe(7_660);
    expect(groqWaitMs("1h2m3s")).toBe(3_723_000);
    expect(groqWaitMs("120ms")).toBe(120);
    expect(groqWaitMs("soon")).toBeUndefined();
    expect(groqWaitMs(null)).toBeUndefined();
  });

  it("holds a model for the wait a daily refusal names and takes its count of the day", () => {
    let now = 1_000_000_000_000;
    const allowance = new GroqAllowance(() => now);
    expect(allowance.refused(MODEL, 500, "boom", headers({}))).toBeUndefined();
    expect(allowance.refused(MODEL, 429, tpd(199_500, "37m12.5s"), headers({}))).toEqual({ waitMs: 2_232_500 });
    expect(allowance.report()).toEqual([expect.objectContaining({ model: MODEL, heldBy: "TPD", heldUntil: now + 2_232_500, tokens: { limit: 200_000, used: 199_500, limitKnown: true } })]);
    now += 2_232_501;
    expect(allowance.report()[0]).toMatchObject({ heldUntil: null, heldBy: null });
  });

  it("waits out a per-minute refusal by the header when the body names no time", () => {
    const allowance = new GroqAllowance(() => 0);
    expect(allowance.refused(MODEL, 429, "{}", headers({ "retry-after": "12" }))).toEqual({ waitMs: 12_000 });
  });

  it("alerts once at each level of the requests Groq reports and of the tokens counted here", () => {
    let now = 1_000_000_000_000;
    const alerts: GroqAllowanceAlert[] = [];
    const allowance = new GroqAllowance(() => now);
    allowance.configure({ file: "/nonexistent/dir/groq.json", onAlert: (alert) => alerts.push(alert) });
    const seen = (remaining: number) => allowance.seen(MODEL, 200, headers({ "x-ratelimit-limit-requests": "1000", "x-ratelimit-remaining-requests": String(remaining), "x-ratelimit-limit-tokens": "8000", "x-ratelimit-reset-requests": "1h" }));
    seen(900); seen(480); seen(470); seen(90);
    expect(alerts.map(({ metric, level, estimated }) => [metric, level, estimated])).toEqual([["requests", 50, false], ["requests", 90, false]]);
    expect(alerts[0]!.resetsAt).toBe(now + 3_600_000);
    allowance.used(MODEL, 150_000);
    allowance.used(MODEL, 1_000);
    expect(alerts.slice(2).map(({ metric, level, estimated }) => [metric, level, estimated])).toEqual([["tokens", 75, true]]);
    now += 25 * 3_600_000;
    allowance.used(MODEL, 10);
    expect(allowance.report()[0]!.tokens.used).toBe(10);
    allowance.used(MODEL, 100_000);
    expect(alerts.at(-1)).toMatchObject({ metric: "tokens", level: 50 });
  });

  it("gives tool definitions a fifth of a small minute and all of a large one", () => {
    const allowance = new GroqAllowance(() => 0);
    expect(allowance.toolBytes(MODEL)).toBe(6_000);
    allowance.seen(MODEL, 200, headers({ "x-ratelimit-limit-tokens": "250000" }));
    expect(allowance.toolBytes(MODEL)).toBeUndefined();
  });

  it("says what share of a request refused for the minute fits", () => {
    const allowance = new GroqAllowance(() => 0);
    expect(allowance.fits("Request too large for model `x` on tokens per minute (TPM): Limit 8000, Requested 16000, please reduce")).toBeCloseTo(0.4);
    expect(allowance.fits(tpd(1, "1s"))).toBeUndefined();
  });
});
