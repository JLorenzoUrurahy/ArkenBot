/** Engines whose provider gives a free tier in exchange for nothing the person signed: a confidential bot never runs on one. */
const OUTSIDE_FREE_TIER: ReadonlySet<string> = new Set(["groq"]);

export const CONFIDENTIAL_REFUSAL = "This bot is marked confidential, so it never runs on Groq's free tier. Pick Claude or Codex, or turn Confidential off in the bot's Access settings.";
export const CONFIDENTIAL_STILL_OUTSIDE = "This bot runs on Groq or has it as a backup. Move it to Claude or Codex and remove that backup before marking it confidential.";

export function confidentialRefusal(bot: { confidential?: boolean } | null | undefined, engine: { driverKind: string } | null | undefined): string | undefined {
  return bot?.confidential === true && engine && OUTSIDE_FREE_TIER.has(engine.driverKind) ? CONFIDENTIAL_REFUSAL : undefined;
}
