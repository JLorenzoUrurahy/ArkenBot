import { mkdtempSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  AUTHENTICATOR_FILE, AUTHENTICATOR_KEY_FILE, Authenticators, base32, DAY_MS, fromBase32, hotp, LOCK_MS, otpauthUri, totpStep,
} from "./authenticator.ts";

const RFC_SECRET = Buffer.from("12345678901234567890");
const at = (seconds: number) => seconds * 1000;
const codeAt = (secret: string, ms: number) => hotp(fromBase32(secret), Math.floor(ms / 30_000));

function fixture() {
  const dataDir = mkdtempSync(join(tmpdir(), "authenticator-"));
  let now = 1_800_000_000_000;
  const make = () => new Authenticators({ dataDir, now: () => now, log: () => {} });
  return { dataDir, make, store: make(), advance: (ms: number) => { now += ms; }, now: () => now };
}

function enrol(f: ReturnType<typeof fixture>, who: { key?: string; email?: string | null; admin?: boolean; name?: string } = {}) {
  const enrolee = { key: who.key ?? "session:a", email: who.email === undefined ? "joao@example.com" : who.email, scopes: who.admin === false ? ["client" as const] : ["admin" as const, "client" as const] };
  const { secret } = f.store.startEnrol(enrolee, "ArkenBot");
  const confirmed = f.store.confirmEnrol(enrolee, { name: who.name ?? "João", code: codeAt(secret, f.now()) });
  f.advance(30_000);
  return { secret, ...confirmed };
}

describe("TOTP", () => {
  it("matches the RFC 6238 SHA-1 test vectors", () => {
    for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"]] as const) {
      expect(hotp(RFC_SECRET, Math.floor(seconds / 30)), String(seconds)).toBe(code);
      expect(totpStep(RFC_SECRET, code, at(seconds))).toBe(Math.floor(seconds / 30));
    }
  });

  it("accepts one step either side of now and nothing further", () => {
    expect(totpStep(RFC_SECRET, "287082", at(59 + 30))).toBe(1);
    expect(totpStep(RFC_SECRET, "287082", at(59 + 90))).toBeNull();
    expect(totpStep(RFC_SECRET, "28708", at(59))).toBeNull();
  });

  it("round-trips base32 and writes the URI authenticator apps read", () => {
    expect(base32(RFC_SECRET)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(fromBase32("gezd gnbv gy3t qojq gezd gnbv gy3t qojq")).toEqual(RFC_SECRET);
    expect(otpauthUri("ABC", "joao@example.com", "ArkenBot")).toBe("otpauth://totp/ArkenBot:joao%40example.com?secret=ABC&issuer=ArkenBot&algorithm=SHA1&digits=6&period=30");
  });
});

describe("Authenticators", () => {
  it("enrols with a first code, keeps the secret encrypted and owner-only, and survives a restart", () => {
    const f = fixture();
    const { secret, entry, recoveryCodes } = enrol(f);
    expect(entry).toMatchObject({ name: "João", email: "joao@example.com", admin: true, recoveryLeft: 10 });
    expect(recoveryCodes).toHaveLength(10);
    expect(recoveryCodes[0]).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    const saved = readFileSync(join(f.dataDir, AUTHENTICATOR_FILE), "utf8");
    expect(saved).not.toContain(secret);
    expect(saved).not.toContain(recoveryCodes[0]!);
    if (process.platform !== "win32") {
      expect(statSync(join(f.dataDir, AUTHENTICATOR_FILE)).mode & 0o777).toBe(0o600);
      expect(statSync(join(f.dataDir, AUTHENTICATOR_KEY_FILE)).mode & 0o777).toBe(0o600);
    }
    expect(f.make().list()).toEqual([entry]);
  });

  it("refuses a wrong first code, an expired setup and a name already taken", () => {
    const f = fixture();
    const enrolee = { key: "session:a", email: "a@example.com", scopes: ["admin" as const] };
    const { secret } = f.store.startEnrol(enrolee, "ArkenBot");
    expect(() => f.store.confirmEnrol(enrolee, { name: "A", code: "000000" })).toThrow("not right");
    expect(() => f.store.confirmEnrol(enrolee, { name: "", code: codeAt(secret, f.now()) })).toThrow("Choose a name");
    f.advance(11 * 60_000);
    expect(() => f.store.confirmEnrol(enrolee, { name: "A", code: codeAt(secret, f.now()) })).toThrow("expired");
    enrol(f, { key: "session:b", email: "b@example.com", name: "Sam" });
    expect(() => enrol(f, { key: "session:c", email: "c@example.com", name: "sam" })).toThrow("taken");
  });

  it("signs in with the app alone only in the 'only' mode, which needs an admin enrolled", () => {
    const f = fixture();
    expect(() => f.store.setMode("only")).toThrow("admin first");
    const { secret } = enrol(f, { name: "João" });
    expect(f.store.signIn("João", codeAt(secret, f.now()))).toEqual({ ok: false, reason: "wrong" });
    f.store.setMode("only");
    const result = f.store.signIn("  joão ", codeAt(secret, f.now()));
    expect(result).toMatchObject({ ok: true, scopes: ["admin", "client"], entry: { name: "João" } });
    expect(f.store.signIn("nobody", codeAt(secret, f.now()))).toEqual({ ok: false, reason: "wrong" });
  });

  it("uses a code once: the same code, or an older one, fails afterwards", () => {
    const f = fixture();
    const { secret } = enrol(f);
    f.store.setMode("only");
    const code = codeAt(secret, f.now());
    expect(f.store.signIn("João", code).ok).toBe(true);
    expect(f.store.signIn("João", code)).toEqual({ ok: false, reason: "wrong" });
  });

  it("locks after five wrong codes for 15 minutes, and for a day after three locks", () => {
    const f = fixture();
    const { secret } = enrol(f);
    f.store.setMode("only");
    const lockOnce = () => {
      for (let i = 0; i < 4; i += 1) expect(f.store.signIn("João", "000000")).toEqual({ ok: false, reason: "wrong" });
      return f.store.signIn("João", "000000");
    };
    expect(lockOnce()).toEqual({ ok: false, reason: "locked", until: f.now() + LOCK_MS });
    expect(f.store.signIn("João", codeAt(secret, f.now())).ok).toBe(false);
    f.advance(LOCK_MS);
    expect(lockOnce()).toMatchObject({ reason: "locked" });
    f.advance(LOCK_MS);
    expect(lockOnce()).toEqual({ ok: false, reason: "locked", until: f.now() + DAY_MS });
    f.advance(DAY_MS);
    expect(f.store.signIn("João", codeAt(secret, f.now())).ok).toBe(true);
  });

  it("takes each recovery code once, in any case and spacing", () => {
    const f = fixture();
    const { recoveryCodes } = enrol(f);
    f.store.setMode("only");
    const code = recoveryCodes[3]!;
    expect(f.store.signIn("João", code.toLowerCase().replace("-", " "))).toMatchObject({ ok: true, entry: { recoveryLeft: 9 } });
    expect(f.store.signIn("João", code)).toEqual({ ok: false, reason: "wrong" });
  });

  it("asks an enrolled email for the app's code after its emailed one, with a ticket that ends", () => {
    const f = fixture();
    const { secret } = enrol(f, { email: "Joao@Example.com" });
    expect(f.store.secondStep("joao@example.com", ["client"])).toBeNull();
    f.store.setMode("second-factor");
    expect(f.store.secondStep("someone@example.com", ["client"])).toBeNull();
    const ticket = f.store.secondStep("joao@example.com", ["client"])!;
    expect(f.store.redeem(ticket, "000000")).toEqual({ ok: false, reason: "wrong" });
    expect(f.store.redeem(ticket, codeAt(secret, f.now()))).toMatchObject({ ok: true, scopes: ["client"], email: "joao@example.com" });
    expect(f.store.redeem(ticket, codeAt(secret, f.now()))).toEqual({ ok: false, reason: "expired" });
    const late = f.store.secondStep("joao@example.com", ["client"])!;
    f.advance(5 * 60_000);
    expect(f.store.redeem(late, codeAt(secret, f.now()))).toEqual({ ok: false, reason: "expired" });
  });

  it("replaces the same email's enrolment, and turns 'only' off when the last admin is removed", () => {
    const f = fixture();
    enrol(f, { name: "Phone" });
    const second = enrol(f, { name: "New phone" });
    expect(f.store.list().map((entry) => entry.name)).toEqual(["New phone"]);
    f.store.setMode("only");
    expect(f.store.remove(second.entry.id)).toBe(true);
    expect(f.store.mode()).toBe("off");
    expect(f.store.remove("missing")).toBe(false);
  });

  it("refuses to read secrets once their key file is gone, rather than make a new one", () => {
    const f = fixture();
    const { secret } = enrol(f);
    f.store.setMode("only");
    unlinkSync(join(f.dataDir, AUTHENTICATOR_KEY_FILE));
    expect(() => f.make().signIn("João", codeAt(secret, f.now()))).toThrow("key file");
  });
});
