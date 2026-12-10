import { expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../scripts/control-omb.ts";
import type { PromptProfile } from "./prompt-profile.ts";
import { hostTimeout } from "./testing/host-timeout.ts";

it("books a real turn's system prompt by section and ranks the sections for the owner", async () => {
  let fixture: VerificationServer | undefined;
  try {
    fixture = await launchVerificationServer({});
    const { url } = fixture.info;
    const request = (path: string, init: RequestInit = {}) => fetch(url + path, { ...init, headers: { "content-type": "application/json", origin: url, ...init.headers } });
    const created = await request("/api/bots", { method: "POST", body: JSON.stringify({ name: "Profiled" }) });
    expect(created.status).toBe(201);
    const { bot } = await created.json() as { bot: { id: string; threadId: string } };
    await runControlOmb(["send", "--bot", bot.id, "--task", bot.threadId, "--text", "Say hello in one word", "--url", url]);
    await runControlOmb(["wait", "--bot", bot.id, "--task", bot.threadId, "--timeout", "60", "--url", url]);

    const day = new Date().toISOString().slice(0, 10);
    let profile: PromptProfile | undefined;
    await expect.poll(async () => {
      const response = await request(`/api/usage/prompt-profile?from=${day}&to=${day}&botId=${bot.id}`);
      if (response.status !== 200) return 0;
      profile = await response.json() as PromptProfile;
      return profile.sectionedTurns;
    }, { timeout: 15_000 }).toBeGreaterThan(0);

    const sections = profile!.sections;
    expect(sections.length).toBeGreaterThan(3);
    expect(sections.every((section, index) => index === 0 || sections[index - 1]!.totalBytes >= section.totalBytes)).toBe(true);
    expect(sections.reduce((total, section) => total + section.share, 0)).toBeLessThanOrEqual(1.000001);
    expect(profile!.averageSystemBytes).toBeGreaterThan(0);
    expect(profile!.estimatedSystemTokens).toBe(Math.ceil(profile!.averageSystemBytes! / 4));

    const bad = await request("/api/usage/prompt-profile?from=nope&to=nope");
    expect(bad.status).toBe(400);
  } finally {
    await fixture?.close();
  }
}, hostTimeout(120_000));
