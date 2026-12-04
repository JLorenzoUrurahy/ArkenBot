// Sign-in with an authenticator app (TOTP, RFC 6238: Google Authenticator, Authy, 1Password). The admin chooses the
// mode: off, a second factor after the emailed code, or the only way to sign in (a name and the app's code). Each
// person enrols from their own signed-in session and gets ten one-time recovery codes.
// Security: the shared secrets are kept encrypted (AES-256-GCM) under a key in its own file, both readable by the
// server's user only. A code is used once (replays of it, or of an older one, fail), and wrong codes lock that
// enrolment whatever address they come from: five in a row lock it for 15 minutes; three locks in a day, for a day.
// A pairing code made on the server's own terminal always still signs in, so a locked-out owner is never stuck.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "./atomic.ts";
import type { Scope } from "./sessions.ts";

export const AUTHENTICATOR_FILE = "authenticators.json";
export const AUTHENTICATOR_KEY_FILE = "authenticator.key";
export const AUTHENTICATOR_MODES = ["off", "second-factor", "only"] as const;
export type AuthenticatorMode = (typeof AUTHENTICATOR_MODES)[number];

const STEP_S = 30;
const DIGITS = 6;
const ENROL_TTL_MS = 10 * 60_000;
const TICKET_TTL_MS = 5 * 60_000;
const TICKET_TRIES = 5;
const RECOVERY_CODES = 10;
export const FAILURES_BEFORE_LOCK = 5;
export const LOCK_MS = 15 * 60_000;
export const LOCKS_BEFORE_DAY_LOCK = 3;
export const DAY_MS = 24 * 60 * 60_000;
const MAX_ENTRIES = 50;
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text: string): Buffer {
  const clean = text.replace(/[\s=]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error("invalid base32");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** RFC 4226 HOTP with SHA-1 and 6 digits, the only form every authenticator app reads. */
export function hotp(secret: Uint8Array, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", secret).update(message).digest();
  const offset = mac[mac.length - 1]! & 15;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(code).padStart(DIGITS, "0");
}

/** The time step a code matches, one step either side of now for a phone clock that is a little off, or null. */
export function totpStep(secret: Uint8Array, code: string, nowMs: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = Math.floor(nowMs / 1000 / STEP_S);
  let found: number | null = null;
  for (const step of [now - 1, now, now + 1]) {
    const expected = Buffer.from(hotp(secret, step));
    if (timingSafeEqual(expected, Buffer.from(code)) && found === null) found = step;
  }
  return found;
}

export function otpauthUri(secret: string, account: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_S}`;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const normalCode = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();
const normalName = (name: string) => name.trim().toLocaleLowerCase();

function recoveryCode(): string {
  const raw = base32(randomBytes(5));
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

const entrySchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  scopes: z.array(z.enum(["admin", "client"])),
  secret: z.object({ iv: z.string(), data: z.string(), tag: z.string() }),
  recovery: z.array(z.string()),
  lastStep: z.number(),
  createdAt: z.number(),
  failures: z.number(),
  lockedUntil: z.number(),
  locks: z.array(z.number()),
});
type Entry = z.infer<typeof entrySchema>;
const fileSchema = z.object({ version: z.literal(1), mode: z.enum(AUTHENTICATOR_MODES), entries: z.array(entrySchema).max(MAX_ENTRIES) });

export interface PublicAuthenticator {
  id: string;
  name: string;
  email: string | null;
  admin: boolean;
  createdAt: number;
  recoveryLeft: number;
}

export type CodeResult = { ok: true; entry: PublicAuthenticator; scopes: Scope[] } | { ok: false; reason: "wrong" | "locked"; until?: number };

export interface Enrolee {
  /** The session enrolling: its pending secret is kept under this key. */
  key: string;
  email: string | null;
  scopes: Scope[];
}

/** What went wrong, for the settings screen to say in the person's language. */
export type AuthenticatorProblem = "needAdmin" | "key" | "expired" | "name" | "nameTaken" | "codeWrong" | "full";

export class AuthenticatorError extends Error {
  readonly status: number;
  readonly problem: AuthenticatorProblem;
  constructor(message: string, status: number, problem: AuthenticatorProblem) {
    super(message);
    this.status = status;
    this.problem = problem;
  }
}

export class Authenticators {
  private readonly file: string;
  private readonly keyFile: string;
  private readonly now: () => number;
  private modeValue: AuthenticatorMode = "off";
  private entries: Entry[] = [];
  private key: Buffer | null = null;
  private readonly pending = new Map<string, { secret: string; expiresAt: number }>();
  private readonly tickets = new Map<string, { entryId: string; scopes: Scope[]; email: string; expiresAt: number; tries: number }>();

  constructor(options: { dataDir: string; now?: () => number; log?: (line: string) => void }) {
    this.file = join(options.dataDir, AUTHENTICATOR_FILE);
    this.keyFile = join(options.dataDir, AUTHENTICATOR_KEY_FILE);
    this.now = options.now ?? Date.now;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      return;
    }
    const parsed = fileSchema.safeParse(raw);
    if (!parsed.success) {
      (options.log ?? console.warn)("[authenticator] the saved authenticator sign-in could not be read; it is off until set up again");
      return;
    }
    this.modeValue = parsed.data.mode;
    this.entries = parsed.data.entries;
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file, `${JSON.stringify({ version: 1, mode: this.modeValue, entries: this.entries }, null, 2)}\n`, { mode: 0o600 });
  }

  private secretKey(): Buffer {
    if (this.key) return this.key;
    try {
      const stored = Buffer.from(readFileSync(this.keyFile, "utf8").trim(), "base64");
      if (stored.length === 32) return (this.key = stored);
    } catch {
      // No key yet: made below.
    }
    if (this.entries.length) throw new AuthenticatorError("The authenticator key file is missing or damaged; set the authenticator up again.", 500, "key");
    const made = randomBytes(32);
    mkdirSync(dirname(this.keyFile), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.keyFile, `${made.toString("base64")}\n`, { mode: 0o600 });
    return (this.key = made);
  }

  private seal(secret: string): Entry["secret"] {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.secretKey(), iv);
    const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return { iv: iv.toString("base64"), data: data.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
  }

  private open(sealed: Entry["secret"]): Buffer {
    const decipher = createDecipheriv("aes-256-gcm", this.secretKey(), Buffer.from(sealed.iv, "base64"));
    decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
    return fromBase32(Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]).toString("utf8"));
  }

  private publicOf(entry: Entry): PublicAuthenticator {
    return { id: entry.id, name: entry.name, email: entry.email, admin: entry.scopes.includes("admin"), createdAt: entry.createdAt, recoveryLeft: entry.recovery.length };
  }

  mode(): AuthenticatorMode {
    return this.modeValue;
  }

  /** "only" needs an admin enrolled, or nobody could sign in to manage the server but from its terminal. */
  setMode(mode: AuthenticatorMode): void {
    if (mode === "only" && !this.entries.some((entry) => entry.scopes.includes("admin"))) {
      throw new AuthenticatorError("Set up the authenticator for an admin first, so someone can still sign in.", 409, "needAdmin");
    }
    this.modeValue = mode;
    this.persist();
  }

  list(): PublicAuthenticator[] {
    return this.entries.map((entry) => this.publicOf(entry));
  }

  forEmail(email: string): PublicAuthenticator | null {
    const entry = this.entries.find((candidate) => candidate.email === email.trim().toLowerCase());
    return entry ? this.publicOf(entry) : null;
  }

  /** `serverName` labels the entry in the app when the person has no email here. */
  startEnrol(enrolee: Enrolee, serverName: string): { secret: string; uri: string } {
    for (const [key, pending] of this.pending) if (pending.expiresAt <= this.now()) this.pending.delete(key);
    const secret = base32(randomBytes(20));
    this.pending.set(enrolee.key, { secret, expiresAt: this.now() + ENROL_TTL_MS });
    return { secret, uri: otpauthUri(secret, enrolee.email ?? serverName, "ArkenBot") };
  }

  /** Saves the enrolment once its first code checks out, replacing the same email's. The recovery codes are shown once. */
  confirmEnrol(enrolee: Enrolee, input: { name: string; code: string }): { entry: PublicAuthenticator; recoveryCodes: string[] } {
    const pending = this.pending.get(enrolee.key);
    if (!pending || pending.expiresAt <= this.now()) throw new AuthenticatorError("This setup expired. Start again.", 410, "expired");
    const name = input.name.trim();
    if (!NAME.test(name)) throw new AuthenticatorError("Choose a name of up to 40 letters, numbers, spaces, dots, dashes or underscores.", 400, "name");
    const email = enrolee.email?.trim().toLowerCase() ?? null;
    const replaced = (entry: Entry) => email !== null && entry.email === email;
    if (this.entries.some((entry) => !replaced(entry) && normalName(entry.name) === normalName(name))) throw new AuthenticatorError("That name is taken. Choose another.", 409, "nameTaken");
    const step = totpStep(fromBase32(pending.secret), normalCode(input.code), this.now());
    if (step === null) throw new AuthenticatorError("That code is not right. Check the app and try again.", 400, "codeWrong");
    const kept = this.entries.filter((entry) => !replaced(entry));
    if (kept.length >= MAX_ENTRIES) throw new AuthenticatorError(`This server already has ${MAX_ENTRIES} authenticators.`, 409, "full");
    const recoveryCodes = Array.from({ length: RECOVERY_CODES }, recoveryCode);
    const entry: Entry = {
      id: randomUUID(), name, email, scopes: [...enrolee.scopes], secret: this.seal(pending.secret),
      recovery: recoveryCodes.map((code) => sha256(normalCode(code))), lastStep: step, createdAt: this.now(),
      failures: 0, lockedUntil: 0, locks: [],
    };
    this.entries = [...kept, entry];
    this.pending.delete(enrolee.key);
    this.persist();
    return { entry: this.publicOf(entry), recoveryCodes };
  }

  remove(id: string): boolean {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.id !== id);
    if (this.entries.length === before) return false;
    if (this.modeValue === "only" && !this.entries.some((entry) => entry.scopes.includes("admin"))) this.modeValue = "off";
    this.persist();
    return true;
  }

  /** The app's 6-digit code, or one of the recovery codes, for one enrolment. */
  private check(entry: Entry, raw: string): CodeResult {
    const now = this.now();
    if (entry.lockedUntil > now) return { ok: false, reason: "locked", until: entry.lockedUntil };
    const code = normalCode(raw);
    let ok = false;
    if (/^\d{6}$/.test(code)) {
      const step = totpStep(this.open(entry.secret), code, now);
      if (step !== null && step > entry.lastStep) {
        entry.lastStep = step;
        ok = true;
      }
    } else if (/^[A-Z2-7]{8}$/.test(code)) {
      const hash = sha256(code);
      const index = entry.recovery.indexOf(hash);
      if (index >= 0) {
        entry.recovery.splice(index, 1);
        ok = true;
      }
    }
    if (ok) {
      entry.failures = 0;
      this.persist();
      return { ok: true, entry: this.publicOf(entry), scopes: entry.scopes as Scope[] };
    }
    entry.failures += 1;
    if (entry.failures >= FAILURES_BEFORE_LOCK) {
      entry.failures = 0;
      entry.locks = [...entry.locks.filter((at) => now - at < DAY_MS), now];
      entry.lockedUntil = now + (entry.locks.length >= LOCKS_BEFORE_DAY_LOCK ? DAY_MS : LOCK_MS);
    }
    this.persist();
    return entry.lockedUntil > now ? { ok: false, reason: "locked", until: entry.lockedUntil } : { ok: false, reason: "wrong" };
  }

  /** Sign-in with the app alone ("only"): a name and a code. An unknown name answers as a wrong code does. */
  signIn(name: string, code: string): CodeResult {
    if (this.modeValue !== "only") return { ok: false, reason: "wrong" };
    const entry = this.entries.find((candidate) => normalName(candidate.name) === normalName(name));
    if (!entry) return { ok: false, reason: "wrong" };
    return this.check(entry, code);
  }

  /** After an emailed code was right, and that email has an authenticator: the ticket the second step redeems. */
  secondStep(email: string, scopes: Scope[]): string | null {
    if (this.modeValue === "off") return null;
    const entry = this.entries.find((candidate) => candidate.email === email.trim().toLowerCase());
    if (!entry) return null;
    for (const [id, ticket] of this.tickets) if (ticket.expiresAt <= this.now()) this.tickets.delete(id);
    const ticket = randomBytes(24).toString("base64url");
    this.tickets.set(ticket, { entryId: entry.id, scopes, email: entry.email!, expiresAt: this.now() + TICKET_TTL_MS, tries: 0 });
    return ticket;
  }

  redeem(ticketId: string, code: string): (CodeResult & { email?: string }) | { ok: false; reason: "expired" } {
    const ticket = this.tickets.get(ticketId);
    if (!ticket || ticket.expiresAt <= this.now()) {
      this.tickets.delete(ticketId);
      return { ok: false, reason: "expired" };
    }
    const entry = this.entries.find((candidate) => candidate.id === ticket.entryId);
    if (!entry) {
      this.tickets.delete(ticketId);
      return { ok: false, reason: "expired" };
    }
    const result = this.check(entry, code);
    ticket.tries += 1;
    if (result.ok || ticket.tries >= TICKET_TRIES || result.reason === "locked") this.tickets.delete(ticketId);
    return result.ok ? { ...result, scopes: ticket.scopes, email: ticket.email } : result;
  }
}
