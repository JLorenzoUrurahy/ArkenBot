import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { profilePrompts } from "./prompt-profile.ts";
import { appendUsage, flushUsageLedger, promptBytesFor, readUsage, type UsageRow } from "./usage-ledger.ts";

const row = (over: Partial<UsageRow>): UsageRow => ({
  at: "2026-12-10T10:00:00.000Z", botId: "b1", botName: "Inbox", threadId: "t1", instanceId: "claude", driverKind: "claude",
  model: "m", input: 0, output: 0, costUsd: null, trigger: { kind: "user" }, ...over,
});

describe("prompt profile", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  it("ranks sections by the bytes they cost across turns, with each one's share", () => {
    const profile = profilePrompts([
      row({ input: 10_000, cachedInput: 6_000, output: 200, promptBytes: { stable: 9_000, volatile: 1_000, sections: { persona: 1_000, memory: 6_000, skills: 3_000 } } }),
      row({ input: 8_000, cachedInput: 0, output: 100, promptBytes: { stable: 7_000, volatile: 1_000, sections: { persona: 1_000, memory: 4_000, skills: 3_000 } } }),
    ]);
    expect(profile.sections.map((section) => [section.id, section.totalBytes, section.averageBytes])).toEqual([
      ["memory", 10_000, 5_000], ["skills", 6_000, 3_000], ["persona", 2_000, 1_000],
    ]);
    expect(profile.sections[0]!.share).toBeCloseTo(10 / 18);
    expect(profile.averageSystemBytes).toBe(9_000);
    expect(profile.estimatedSystemTokens).toBe(2_250);
    expect(profile.reported).toEqual({ input: 18_000, cachedInput: 6_000, output: 300, cachedShare: 6_000 / 18_000 });
  });

  it("counts older rows without sections in the halves but not in the ranking", () => {
    const profile = profilePrompts([
      row({ promptBytes: { stable: 4_000, volatile: 0 } }),
      row({ promptBytes: { stable: 2_000, volatile: 0, sections: { persona: 2_000 } } }),
      row({}),
    ]);
    expect(profile).toMatchObject({ turns: 3, sectionedTurns: 1, averageSystemBytes: 3_000 });
    expect(profile.sections).toEqual([{ id: "persona", turns: 1, totalBytes: 2_000, averageBytes: 2_000, share: 1 }]);
  });

  it("has no averages when no turn was measured", () => {
    expect(profilePrompts([row({ input: 5 })])).toMatchObject({ averageSystemBytes: null, estimatedSystemTokens: null, sections: [] });
  });

  it("books each section's bytes with the turn and drops malformed ones on the way in", async () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-prompt-profile-"));
    dirs.push(dir);
    const bytes = promptBytesFor({ stable: "abcd", volatile: "éé", sections: [{ id: "persona", bytes: 4 }, { id: "memory", bytes: 4 }, { id: "empty", bytes: 0 }] });
    expect(bytes).toEqual({ stable: 4, volatile: 4, sections: { persona: 4, memory: 4 } });
    await appendUsage(dir, row({ promptBytes: { ...bytes, sections: { ...bytes.sections, "Bad Id": 9, nan: Number.NaN } } }));
    await flushUsageLedger(dir);
    const [booked] = readUsage(dir, { from: new Date("2026-12-01T00:00:00Z"), to: new Date("2026-12-31T00:00:00Z") });
    expect(booked!.promptBytes).toEqual({ stable: 4, volatile: 4, sections: { persona: 4, memory: 4 } });
    expect(readFileSync(join(dir, "usage", "2026-12.jsonl"), "utf8")).not.toContain("Bad Id");
  });
});
