import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { digestorSettingsOf } from "../../shared/digestor.ts";
import { loadBundledSkills, selectBundledSkills } from "../skill-library.ts";
import { Digestor, inQuietHours, wallClock } from "./digestor.ts";

function fixture(at: number) {
  const dataDir = mkdtempSync(join(tmpdir(), "digestor-"));
  let now = at;
  const prompts: string[] = [];
  const sent: string[] = [];
  const deps = {
    dataDir,
    start: async (prompt: string) => { prompts.push(prompt); return true; },
    notify: async (title: string, message: string) => { sent.push(`${title}: ${message}`); return "Sent to Telegram"; },
    isMain: (botId: string) => botId === "main",
    defaultTimeZone: () => "America/Sao_Paulo",
    now: () => now,
  };
  return { dataDir, deps, prompts, sent, digestor: new Digestor(deps), set: (next: number) => { now = next; } };
}

describe("the Digestor", () => {
  it("reads the wall clock and quiet hours in the person's zone", () => {
    expect(wallClock(Date.UTC(2026, 11, 3, 11, 30), "America/Sao_Paulo")).toEqual({ day: "2026-12-03", minutes: 8 * 60 + 30, weekday: 4 });
    const settings = digestorSettingsOf({ quietFrom: "22:00", quietTo: "07:00" });
    expect(inQuietHours(settings, 23 * 60)).toBe(true);
    expect(inQuietHours(settings, 6 * 60)).toBe(true);
    expect(inQuietHours(settings, 12 * 60)).toBe(false);
    expect(inQuietHours(digestorSettingsOf({ quietFrom: "08:00", quietTo: "08:00" }), 8 * 60)).toBe(false);
    expect(digestorSettingsOf({ at: "25:00", dailyLimit: 0, timeZone: "Nowhere/City", frequency: "hourly" })).toMatchObject({ at: "08:00", dailyLimit: 6, timeZone: "UTC", frequency: "daily" });
  });

  it("starts the summary once a day after its time, only when on, and keeps it across restarts", async () => {
    const f = fixture(Date.UTC(2026, 11, 3, 12, 0));
    expect(await f.digestor.tick()).toBe(false);
    f.digestor.update({ enabled: true, at: "08:00", sources: { email: false } });
    expect(await f.digestor.tick()).toBe(true);
    expect(f.prompts[0]).toContain("[Digestor · summary for 2026-12-03]");
    expect(f.prompts[0]).toContain("calendar, cofres, notices");
    expect(await f.digestor.tick()).toBe(false);
    expect(await new Digestor(f.deps).tick()).toBe(false);
    f.set(Date.UTC(2026, 11, 4, 12, 0));
    expect(await f.digestor.tick()).toBe(true);
  });

  it("skips weekends on weekdays and other days on weekly", async () => {
    const saturday = Date.UTC(2026, 11, 5, 12, 0);
    const f = fixture(saturday);
    f.digestor.update({ enabled: true, frequency: "weekdays" });
    expect(await f.digestor.tick()).toBe(false);
    f.digestor.update({ frequency: "weekly", weekday: 6 });
    expect(await f.digestor.tick()).toBe(true);
  });

  it("sends only for the main bot, outside quiet hours and within the daily limit", async () => {
    const f = fixture(Date.UTC(2026, 11, 3, 15, 0));
    f.digestor.update({ dailyLimit: 2 });
    await expect(f.digestor.send("other", { content: "x" })).rejects.toThrow("Only the main bot");
    await expect(f.digestor.send("main", { content: " " })).rejects.toThrow("content");
    expect(await f.digestor.send("main", { content: "Hoje: dentista às 15h", path: "Resumo" })).toBe("Sent to Telegram (1 of 2 today)");
    await f.digestor.send("main", { content: "b" });
    await expect(f.digestor.send("main", { content: "c" })).rejects.toThrow("already sent today's 2");
    expect(f.sent).toEqual(["Resumo: Hoje: dentista às 15h", "Digestor: b"]);
    f.set(Date.UTC(2026, 11, 4, 2, 0));
    await expect(f.digestor.send("main", { content: "d" })).rejects.toThrow("quiet time until 07:00");
    f.set(Date.UTC(2026, 11, 4, 12, 0));
    expect(await f.digestor.send("main", { content: "e" })).toContain("1 of 2");
  });

  it("gives its skill to the main bot only, for captures and the scheduled summary", () => {
    const skills = loadBundledSkills();
    const picked = (text: string, capabilities: string[]) => selectBundledSkills(text, capabilities, skills).map((one) => one.manifest.id);
    expect(picked("[Digestor · summary for 2026-12-03]", ["digestor"])).toContain("digestor");
    expect(picked("guarda isso: https://example.com", ["digestor"])).toContain("digestor");
    expect(picked("guarda isso", [])).not.toContain("digestor");
  });
});
