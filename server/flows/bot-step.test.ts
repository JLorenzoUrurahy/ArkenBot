import { describe, expect, it } from "vitest";
import { botStepRunner, type BotStepHost } from "./bot-step.ts";

function host(overrides: Partial<BotStepHost> = {}): BotStepHost {
  return {
    shuttingDown: () => false,
    openThread: () => "t1",
    startTurn: async (_bot, _prompt, _thread, settled) => settled({ ok: true, text: "reply" }),
    ...overrides,
  };
}

describe("botStepRunner", () => {
  it("settles with the turn's reply on the conversation it opened", async () => {
    const threads: string[] = [];
    expect(await botStepRunner(host())("b", "p", "title", (id) => threads.push(id))).toEqual({ ok: true, text: "reply" });
    expect(threads).toEqual(["t1"]);
  });

  it("fails with the turn's own failure, a dispatch error, or a missing conversation", async () => {
    const failed = host({ startTurn: async (_b, _p, _t, settled) => settled({ ok: false, text: "", failure: { text: "signed out" } }) });
    expect(await botStepRunner(failed)("b", "p", "t", () => {})).toMatchObject({ ok: false, error: "signed out" });
    const refused = host({ startTurn: async (_b, _p, _t, _s, failedWith) => failedWith("no engine") });
    expect(await botStepRunner(refused)("b", "p", "t", () => {})).toMatchObject({ ok: false, error: "no engine" });
    expect(await botStepRunner(host({ openThread: () => null }))("b", "p", "t", () => {})).toMatchObject({ ok: false, error: "the bot's conversation could not be opened" });
  });

  it("fails a turn that never reports an outcome", async () => {
    const silent = host({ startTurn: async () => undefined });
    expect(await botStepRunner(silent, 20)("b", "p", "t", () => {})).toMatchObject({ ok: false, error: "the bot did not finish within 30 minutes" });
  });
});
