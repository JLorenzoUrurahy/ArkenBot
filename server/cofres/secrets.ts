// Security: the password and the recovery key are never stored. A random data key encrypts every item (AES-256-GCM);
// it is kept only wrapped, once under a scrypt key from the password and once under one from the recovery key, and
// unwrapped in memory only while the vault is open. Names and kinds stay readable so bots can ask for an item by name.
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scrypt as scryptCallback, type ScryptOptions } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { SecretAccess, SecretItem, SecretKind, SecretsState } from "../../shared/cofre-secrets.ts";
import { CofresError } from "./files.ts";

export const SECRETS_FILE = "cofre-secrets.json";
export const SECRETS_LOG_DB = "cofre-secrets-log.db";
const SCRYPT = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 } as const;
const PASSWORD_MIN = 10;
const KINDS: readonly SecretKind[] = ["login", "card", "note", "key"];
const LOCK_MINUTES = [1, 5, 15, 30, 60, 240] as const;
const FAILS_BEFORE_WAIT = 5;
const WAIT_MS = 60_000;

export interface SecretPayload {
  username?: string;
  secret: string;
  url?: string;
  notes?: string;
}

interface Sealed { iv: string; tag: string; data: string }
interface StoredItem { id: string; name: string; kind: SecretKind; created: number; updated: number; sealed: Sealed }
interface Stored {
  version: 1;
  scrypt: { N: number; r: number; p: number };
  password: { salt: string; key: Sealed };
  recovery: { salt: string; key: Sealed };
  lockMinutes: number;
  items: StoredItem[];
}

const scrypt = (secret: string, salt: Buffer, options: ScryptOptions) => new Promise<Buffer>((resolve, reject) => {
  scryptCallback(secret.normalize("NFKC"), salt, 32, options, (error, key) => (error ? reject(error) : resolve(key)));
});

function seal(key: Buffer, plain: Buffer, aad: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
}

function open(key: Buffer, sealed: Sealed, aad: string): Buffer | null {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]);
  } catch {
    return null;
  }
}

/** Ten groups of four letters and digits, without look-alikes: what the person writes down once. */
export function newRecoveryKey(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(40);
  const chars = [...bytes].map((byte) => alphabet[byte % alphabet.length]);
  return Array.from({ length: 10 }, (_, group) => chars.slice(group * 4, group * 4 + 4).join("")).join("-");
}
const cleanRecovery = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");

const text = (value: unknown, field: string, max: number, required = false): string => {
  if (value === undefined || value === null) {
    if (required) throw new CofresError(`Give the ${field}.`, 400);
    return "";
  }
  if (typeof value !== "string") throw new CofresError(`The ${field} is text.`, 400);
  if (required && !value.trim()) throw new CofresError(`Give the ${field}.`, 400);
  if (value.length > max) throw new CofresError(`The ${field} takes up to ${max} characters.`, 400);
  return value;
};

export class CofreSecrets {
  private readonly file: string;
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private readonly options: ScryptOptions;
  private data: Stored | null;
  private key: Buffer | null = null;
  private lockTimer: NodeJS.Timeout | null = null;
  private fails = 0;
  private waitUntil = 0;

  constructor(deps: { dataDir: string; now?: () => number; scrypt?: { N: number; r: number; p: number } }) {
    this.file = join(deps.dataDir, SECRETS_FILE);
    this.now = deps.now ?? Date.now;
    const cost = deps.scrypt ?? SCRYPT;
    this.options = { ...cost, maxmem: SCRYPT.maxmem };
    this.data = existsSync(this.file) ? (JSON.parse(readFileSync(this.file, "utf8")) as Stored) : null;
    if (this.data) this.options = { ...this.data.scrypt, maxmem: SCRYPT.maxmem };
    this.db = new DatabaseSync(join(deps.dataDir, SECRETS_LOG_DB));
    this.db.exec("CREATE TABLE IF NOT EXISTS access (at INTEGER NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, item TEXT, detail TEXT)");
  }

  close(): void {
    this.lock();
    this.db.close();
  }

  private save(): void {
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(temp, this.file);
  }

  record(who: string, action: SecretAccess["action"], item: string | null = null, detail: string | null = null): void {
    this.db.prepare("INSERT INTO access (at, who, action, item, detail) VALUES (?, ?, ?, ?, ?)").run(this.now(), who, action, item, detail);
    this.db.prepare("DELETE FROM access WHERE rowid NOT IN (SELECT rowid FROM access ORDER BY at DESC, rowid DESC LIMIT 2000)").run();
  }

  log(limit = 200): SecretAccess[] {
    return (this.db.prepare("SELECT * FROM access ORDER BY at DESC, rowid DESC LIMIT ?").all(Math.min(Math.max(limit, 1), 2000)) as Record<string, unknown>[])
      .map((row) => ({ at: Number(row.at), who: String(row.who), action: row.action as SecretAccess["action"], item: (row.item as string | null) ?? null, detail: (row.detail as string | null) ?? null }));
  }

  get isOpen(): boolean {
    return this.key !== null;
  }

  state(): SecretsState {
    return {
      set: this.data !== null, open: this.isOpen, lockMinutes: this.data?.lockMinutes ?? 15,
      items: (this.data?.items ?? []).map(({ id, name, kind, created, updated }) => ({ id, name, kind, created, updated })),
    };
  }

  private touch(): void {
    if (!this.key || !this.data) return;
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = setTimeout(() => this.lock("auto"), this.data.lockMinutes * 60_000);
    this.lockTimer.unref();
  }

  lock(reason: "person" | "auto" = "person"): void {
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = null;
    if (!this.key) return;
    this.key.fill(0);
    this.key = null;
    this.record(reason === "auto" ? "Arken" : "you", reason === "auto" ? "auto-lock" : "lock");
  }

  /** Sets the password the first time; answers the recovery key, shown once. */
  async setUp(password: unknown): Promise<string> {
    if (this.data) throw new CofresError("The Cofre Secrets already has a password.", 409);
    const chosen = text(password, "password", 512, true);
    if (chosen.length < PASSWORD_MIN) throw new CofresError(`Use at least ${PASSWORD_MIN} characters.`, 400);
    const dataKey = randomBytes(32);
    const recovery = newRecoveryKey();
    const passwordSalt = randomBytes(16), recoverySalt = randomBytes(16);
    this.data = {
      version: 1, scrypt: { N: Number(this.options.N), r: Number(this.options.r), p: Number(this.options.p) },
      password: { salt: passwordSalt.toString("base64"), key: seal(await scrypt(chosen, passwordSalt, this.options), dataKey, "password") },
      recovery: { salt: recoverySalt.toString("base64"), key: seal(await scrypt(cleanRecovery(recovery), recoverySalt, this.options), dataKey, "recovery") },
      lockMinutes: 15, items: [],
    };
    this.save();
    this.key = dataKey;
    this.record("you", "set-up");
    this.touch();
    return recovery;
  }

  async unlock(password: unknown): Promise<void> {
    const data = this.needsSetUp();
    if (this.now() < this.waitUntil) throw new CofresError("Too many wrong tries. Wait a minute.", 429);
    const key = await scrypt(text(password, "password", 512, true), Buffer.from(data.password.salt, "base64"), this.options);
    const dataKey = open(key, data.password.key, "password");
    if (!dataKey) {
      this.fails++;
      if (this.fails >= FAILS_BEFORE_WAIT) { this.fails = 0; this.waitUntil = this.now() + WAIT_MS; }
      this.record("you", "wrong-password");
      throw new CofresError("That password is not right.", 403);
    }
    this.fails = 0;
    this.key = dataKey;
    this.record("you", "unlock");
    this.touch();
  }

  /** A new password from the recovery key; answers a new recovery key, since the old one was just used. */
  async recover(recovery: unknown, password: unknown): Promise<string> {
    const data = this.needsSetUp();
    const chosen = text(password, "password", 512, true);
    if (chosen.length < PASSWORD_MIN) throw new CofresError(`Use at least ${PASSWORD_MIN} characters.`, 400);
    if (this.now() < this.waitUntil) throw new CofresError("Too many wrong tries. Wait a minute.", 429);
    const recoveryKey = await scrypt(cleanRecovery(text(recovery, "recovery key", 200, true)), Buffer.from(data.recovery.salt, "base64"), this.options);
    const dataKey = open(recoveryKey, data.recovery.key, "recovery");
    if (!dataKey) {
      this.fails++;
      if (this.fails >= FAILS_BEFORE_WAIT) { this.fails = 0; this.waitUntil = this.now() + WAIT_MS; }
      this.record("you", "wrong-recovery");
      throw new CofresError("That recovery key is not right.", 403);
    }
    return this.rewrap(dataKey, chosen, "recover");
  }

  /** A new password while open; also answers a new recovery key. */
  async changePassword(password: unknown): Promise<string> {
    this.needsOpen();
    const chosen = text(password, "password", 512, true);
    if (chosen.length < PASSWORD_MIN) throw new CofresError(`Use at least ${PASSWORD_MIN} characters.`, 400);
    return this.rewrap(Buffer.from(this.key!), chosen, "change-password");
  }

  private async rewrap(dataKey: Buffer, password: string, action: "recover" | "change-password"): Promise<string> {
    const data = this.data!;
    const recovery = newRecoveryKey();
    const passwordSalt = randomBytes(16), recoverySalt = randomBytes(16);
    data.password = { salt: passwordSalt.toString("base64"), key: seal(await scrypt(password, passwordSalt, this.options), dataKey, "password") };
    data.recovery = { salt: recoverySalt.toString("base64"), key: seal(await scrypt(cleanRecovery(recovery), recoverySalt, this.options), dataKey, "recovery") };
    this.save();
    this.key = dataKey;
    this.fails = 0;
    this.record("you", action);
    this.touch();
    return recovery;
  }

  setLockMinutes(minutes: unknown): SecretsState {
    const data = this.needsSetUp();
    if (!LOCK_MINUTES.includes(minutes as (typeof LOCK_MINUTES)[number])) throw new CofresError(`Lock after ${LOCK_MINUTES.join(", ")} minutes.`, 400);
    data.lockMinutes = minutes as number;
    this.save();
    this.touch();
    return this.state();
  }

  private needsSetUp(): Stored {
    if (!this.data) throw new CofresError("Set a password for the Cofre Secrets first.", 409);
    return this.data;
  }

  private needsOpen(): Stored {
    const data = this.needsSetUp();
    if (!this.key) throw new CofresError("The Cofre Secrets is locked.", 423);
    return data;
  }

  private payloadOf(input: Record<string, unknown>): SecretPayload {
    return {
      secret: text(input.secret, "secret", 20_000, true),
      ...(input.username ? { username: text(input.username, "username", 500) } : {}),
      ...(input.url ? { url: text(input.url, "address", 2_000) } : {}),
      ...(input.notes ? { notes: text(input.notes, "notes", 20_000) } : {}),
    };
  }

  saveItem(input: Record<string, unknown>, id?: string): SecretItem {
    const data = this.needsOpen();
    const name = text(input.name, "name", 200, true).trim();
    const kind = (input.kind ?? "login") as SecretKind;
    if (!KINDS.includes(kind)) throw new CofresError("A kind is login, card, note or key.", 400);
    if (data.items.some((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase())) throw new CofresError(`An item is already called ${name}.`, 409);
    const old = id ? data.items.find((one) => one.id === id) : undefined;
    if (id && !old) throw new CofresError("No item has that id.", 404);
    const payload = old && input.secret === undefined ? { ...this.reveal(old.id, "you", false), ...this.optional(input) } : this.payloadOf(input);
    const itemId = old?.id ?? randomUUID();
    const stored: StoredItem = {
      id: itemId, name, kind, created: old?.created ?? this.now(), updated: this.now(),
      sealed: seal(this.key!, Buffer.from(JSON.stringify(payload)), `item:${itemId}`),
    };
    data.items = old ? data.items.map((one) => (one.id === itemId ? stored : one)) : [...data.items, stored];
    this.save();
    this.record("you", old ? "edit" : "add", name);
    this.touch();
    const { sealed: _sealed, ...item } = stored;
    return item;
  }

  private optional(input: Record<string, unknown>): Partial<SecretPayload> {
    return {
      ...(input.username !== undefined ? { username: text(input.username, "username", 500) } : {}),
      ...(input.url !== undefined ? { url: text(input.url, "address", 2_000) } : {}),
      ...(input.notes !== undefined ? { notes: text(input.notes, "notes", 20_000) } : {}),
    };
  }

  remove(id: string): void {
    const data = this.needsOpen();
    const item = data.items.find((one) => one.id === id);
    if (!item) throw new CofresError("No item has that id.", 404);
    data.items = data.items.filter((one) => one.id !== id);
    this.save();
    this.record("you", "remove", item.name);
    this.touch();
  }

  find(nameOrId: string): SecretItem | null {
    const wanted = nameOrId.trim().toLowerCase();
    const item = this.data?.items.find((one) => one.id === nameOrId || one.name.toLowerCase() === wanted);
    if (!item) return null;
    const { sealed: _sealed, ...rest } = item;
    return rest;
  }

  /** The item's content; every call is in the access log under `who`. */
  reveal(id: string, who: string, log = true): SecretPayload {
    this.needsOpen();
    const item = this.data!.items.find((one) => one.id === id);
    if (!item) throw new CofresError("No item has that id.", 404);
    const plain = open(this.key!, item.sealed, `item:${item.id}`);
    if (!plain) throw new CofresError("That item could not be read.", 500);
    if (log) this.record(who, "reveal", item.name);
    this.touch();
    return JSON.parse(plain.toString("utf8")) as SecretPayload;
  }
}

