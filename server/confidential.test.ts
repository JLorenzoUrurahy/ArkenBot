import { describe, expect, it } from "vitest";
import { CONFIDENTIAL_REFUSAL, confidentialRefusal } from "./confidential.ts";

describe("a confidential bot", () => {
  it("never runs on Groq's free tier", () => {
    expect(confidentialRefusal({ confidential: true }, { driverKind: "groq" })).toBe(CONFIDENTIAL_REFUSAL);
  });

  it("runs on the person's own subscriptions", () => {
    expect(confidentialRefusal({ confidential: true }, { driverKind: "claudeAgent" })).toBeUndefined();
    expect(confidentialRefusal({ confidential: true }, { driverKind: "codex" })).toBeUndefined();
  });

  it("limits no other bot", () => {
    expect(confidentialRefusal({}, { driverKind: "groq" })).toBeUndefined();
    expect(confidentialRefusal(null, { driverKind: "groq" })).toBeUndefined();
  });
});
