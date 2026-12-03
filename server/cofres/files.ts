// Security: every path is relative to the Cofres folder, and its nearest existing ancestor must resolve inside it, so
// neither "..", an absolute path nor a symlink reaches anything else. The trash lives outside that folder.
import { randomUUID } from "node:crypto";
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, sep } from "node:path";

import type { CofreEntry, SearchHit, TrashItem } from "../../shared/cofres.ts";
import { scrubHeldSecrets } from "../../shared/redact.ts";

export const COFRES_DIR = "Cofres";
export const COFRES_TRASH_DIR = "cofres-trash";
export const TRASH_DAYS = 30;
export const TEXT_MAX = 2 * 1024 * 1024;
export const UPLOAD_MAX = 50 * 1024 * 1024;
const SEARCH_SCAN = 5_000;
const SEARCH_RESULTS = 50;
const TEXT_EXTENSIONS = new Set([".md", ".txt", ".markdown", ".csv", ".json", ".yaml", ".yml", ".canvas"]);

export class CofresError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** "Notes/Plan.md" from what a person or a bot typed; "" is the Cofres folder itself. */
export function cleanPath(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw new CofresError("A path is text, like Main/Notes/Plan.md.", 400);
  const parts = value.replace(/\\/g, "/").split("/").filter((part) => part !== "" && part !== ".");
  for (const part of parts) {
    if (part === ".." || part.includes("\0") || part.length > 255) throw new CofresError(`${JSON.stringify(value)} is not a path inside the Cofres.`, 400);
  }
  return parts.join("/");
}

export const isTextPath = (path: string) => TEXT_EXTENSIONS.has(extname(path).toLowerCase());

export class CofresFiles {
  readonly root: string;
  private readonly trashDir: string;
  private readonly now: () => number;

  constructor(dataDir: string, now: () => number = Date.now) {
    this.root = join(dataDir, COFRES_DIR);
    this.trashDir = join(dataDir, COFRES_TRASH_DIR);
    this.now = now;
  }

  /** Creates the folder, and the first cofre with its two folders when there is none yet. */
  async ensure(first: { vault: string; folders: string[] }): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const entries = (await readdir(this.root)).filter((name) => !name.startsWith("."));
    if (entries.length) return;
    for (const folder of first.folders) await mkdir(join(this.root, first.vault, folder), { recursive: true });
  }

  private async resolve(raw: string): Promise<string> {
    const path = cleanPath(raw);
    const absolute = path ? join(this.root, ...path.split("/")) : this.root;
    let probe = absolute;
    for (;;) {
      try {
        const real = await realpath(probe);
        const rootReal = await realpath(this.root);
        if (real !== rootReal && !real.startsWith(`${rootReal}${sep}`)) throw new CofresError("That path leads outside the Cofres.", 400);
        return absolute;
      } catch (error) {
        if (error instanceof CofresError) throw error;
        if ((error as NodeJS.ErrnoException).code !== "ENOENT" || probe === this.root) throw error;
        probe = dirname(probe);
      }
    }
  }

  private async kindOf(absolute: string): Promise<"folder" | "file" | null> {
    try {
      const info = await lstat(absolute);
      if (info.isSymbolicLink()) return null;
      return info.isDirectory() ? "folder" : "file";
    } catch {
      return null;
    }
  }

  private async needs(path: string, kind?: "folder" | "file"): Promise<string> {
    const absolute = await this.resolve(path);
    const found = await this.kindOf(absolute);
    if (!found || (kind && found !== kind)) throw new CofresError(`Nothing is at ${path || "the Cofres"}${kind ? ` (a ${kind})` : ""}.`, 404);
    return absolute;
  }

  private async free(path: string): Promise<string> {
    if (!path) throw new CofresError("Give a name.", 400);
    const absolute = await this.resolve(path);
    if (await this.kindOf(absolute)) throw new CofresError(`Something is already at ${path}.`, 409);
    return absolute;
  }

  async list(path = ""): Promise<CofreEntry[]> {
    const absolute = await this.needs(path, "folder");
    const entries: CofreEntry[] = [];
    for (const entry of await readdir(absolute, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) continue;
      const info = await stat(join(absolute, entry.name));
      entries.push({
        name: entry.name, path: path ? `${path}/${entry.name}` : entry.name, kind: entry.isDirectory() ? "folder" : "file",
        size: entry.isDirectory() ? 0 : info.size, modified: info.mtimeMs,
      });
    }
    return entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "folder" ? -1 : 1));
  }

  /** The files changed most recently, newest first. */
  async recent(limit = 12): Promise<CofreEntry[]> {
    const found: CofreEntry[] = [];
    const queue = [this.root];
    let scanned = 0;
    while (queue.length && scanned < SEARCH_SCAN) {
      const folder = queue.shift()!;
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
        scanned++;
        const absolute = join(folder, entry.name);
        if (entry.isDirectory()) { queue.push(absolute); continue; }
        if (!entry.isFile()) continue;
        const info = await stat(absolute);
        found.push({ name: entry.name, path: relative(this.root, absolute).split(sep).join("/"), kind: "file", size: info.size, modified: info.mtimeMs });
      }
    }
    return found.sort((a, b) => b.modified - a.modified).slice(0, Math.max(1, Math.min(limit, 50)));
  }

  /** The file's absolute path for streaming, once it is known to be a file inside the Cofres. */
  async fileFor(path: string): Promise<{ absolute: string; size: number }> {
    const absolute = await this.needs(cleanPath(path), "file");
    return { absolute, size: (await stat(absolute)).size };
  }

  async readText(path: string): Promise<string> {
    const { absolute, size } = await this.fileFor(path);
    if (size > TEXT_MAX) throw new CofresError(`${path} is larger than ${TEXT_MAX / 1024 / 1024} MB.`, 413);
    return readFile(absolute, "utf8");
  }

  async writeText(path: string, content: string, mode: "create" | "replace" | "append" = "replace"): Promise<CofreEntry> {
    const clean = cleanPath(path);
    if (!clean.includes("/")) throw new CofresError("A file goes inside a cofre: Main/Notes/Plan.md.", 400);
    if (Buffer.byteLength(content) > TEXT_MAX) throw new CofresError(`Text files take up to ${TEXT_MAX / 1024 / 1024} MB.`, 413);
    if (scrubHeldSecrets(content) !== content) throw new CofresError("That text holds a secret; secrets stay in the Cofre Secrets.", 400);
    const absolute = await this.resolve(clean);
    const existing = await this.kindOf(absolute);
    if (existing === "folder") throw new CofresError(`${clean} is a folder.`, 409);
    if (existing && mode === "create") throw new CofresError(`Something is already at ${clean}.`, 409);
    await mkdir(dirname(absolute), { recursive: true });
    await this.resolve(clean);
    if (mode === "append" && existing) await writeFile(absolute, content, { flag: "a" });
    else await writeFile(absolute, content);
    return this.entry(clean);
  }

  /** Saves an uploaded file under a name that is free, adding " (2)" and so on when it is taken. */
  async upload(folder: string, name: string, bytes: Buffer): Promise<CofreEntry> {
    if (bytes.length > UPLOAD_MAX) throw new CofresError(`Files take up to ${UPLOAD_MAX / 1024 / 1024} MB.`, 413);
    const parent = cleanPath(folder);
    const base = cleanPath(basename(name.replace(/\\/g, "/")));
    if (!parent || !base || base.includes("/")) throw new CofresError("Upload into a folder inside a cofre, with a file name.", 400);
    await this.needs(parent, "folder");
    const ext = extname(base);
    const stem = base.slice(0, base.length - ext.length);
    for (let n = 1; n < 1_000; n++) {
      const path = `${parent}/${n === 1 ? base : `${stem} (${n})${ext}`}`;
      const absolute = await this.resolve(path);
      if (await this.kindOf(absolute)) continue;
      await writeFile(absolute, bytes, { flag: "wx" });
      return this.entry(path);
    }
    throw new CofresError("Too many files have that name.", 409);
  }

  async makeFolder(path: string): Promise<CofreEntry> {
    const clean = cleanPath(path);
    const absolute = await this.free(clean);
    await mkdir(absolute, { recursive: true });
    return this.entry(clean);
  }

  async move(from: string, to: string): Promise<CofreEntry> {
    const source = cleanPath(from);
    const target = cleanPath(to);
    if (!source) throw new CofresError("The Cofres folder itself cannot move.", 400);
    if (target === source || target.startsWith(`${source}/`)) throw new CofresError("A folder cannot move into itself.", 400);
    const absolute = await this.needs(source);
    const destination = await this.free(target);
    await mkdir(dirname(destination), { recursive: true });
    await rename(absolute, destination);
    return this.entry(target);
  }

  async copy(from: string, to: string): Promise<CofreEntry> {
    const source = cleanPath(from);
    const target = cleanPath(to);
    if (!source) throw new CofresError("The Cofres folder itself cannot be copied.", 400);
    if (target.startsWith(`${source}/`)) throw new CofresError("A folder cannot be copied into itself.", 400);
    const absolute = await this.needs(source);
    const destination = await this.free(target);
    await mkdir(dirname(destination), { recursive: true });
    await cp(absolute, destination, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    return this.entry(target);
  }

  async entry(path: string): Promise<CofreEntry> {
    const absolute = await this.needs(path);
    const info = await stat(absolute);
    return { name: basename(absolute), path, kind: info.isDirectory() ? "folder" : "file", size: info.isDirectory() ? 0 : info.size, modified: info.mtimeMs };
  }

  async trash(path: string): Promise<TrashItem> {
    const clean = cleanPath(path);
    if (!clean) throw new CofresError("The Cofres folder itself cannot go to the trash.", 400);
    const absolute = await this.needs(clean);
    const kind = (await this.kindOf(absolute))!;
    const id = randomUUID();
    const holder = join(this.trashDir, id);
    await mkdir(holder, { recursive: true, mode: 0o700 });
    await rename(absolute, join(holder, "item"));
    const item: TrashItem = { id, path: clean, kind, deletedAt: this.now(), expiresAt: this.now() + TRASH_DAYS * 86_400_000 };
    await writeFile(join(holder, "item.json"), JSON.stringify(item));
    return item;
  }

  async trashed(): Promise<TrashItem[]> {
    let ids: string[];
    try {
      ids = await readdir(this.trashDir);
    } catch {
      return [];
    }
    const items: TrashItem[] = [];
    for (const id of ids) {
      try {
        items.push(JSON.parse(await readFile(join(this.trashDir, id, "item.json"), "utf8")) as TrashItem);
      } catch {
        continue;
      }
    }
    return items.sort((a, b) => b.deletedAt - a.deletedAt);
  }

  /** Puts an item back where it was, or beside it with " (restored)" when that place is taken. */
  async restore(id: string): Promise<CofreEntry> {
    const item = (await this.trashed()).find((one) => one.id === id);
    if (!item) throw new CofresError("That is no longer in the trash.", 404);
    const ext = item.kind === "file" ? extname(item.path) : "";
    let target = item.path;
    for (let n = 1; await this.kindOf(await this.resolve(target)); n++) target = `${item.path.slice(0, item.path.length - ext.length)} (restored${n > 1 ? ` ${n}` : ""})${ext}`;
    const destination = await this.resolve(target);
    await mkdir(dirname(destination), { recursive: true });
    await rename(join(this.trashDir, id, "item"), destination);
    await rm(join(this.trashDir, id), { recursive: true, force: true });
    return this.entry(target);
  }

  async purge(id: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new CofresError("That is no longer in the trash.", 404);
    await rm(join(this.trashDir, id), { recursive: true, force: true });
  }

  /** Removes what has been in the trash for more than 30 days; returns how many. */
  async purgeExpired(): Promise<number> {
    let gone = 0;
    for (const item of await this.trashed()) {
      if (item.expiresAt > this.now()) continue;
      await this.purge(item.id);
      gone++;
    }
    return gone;
  }

  async search(query: string, under = ""): Promise<SearchHit[]> {
    const wanted = query.trim().toLowerCase();
    if (!wanted) return [];
    const start = await this.needs(cleanPath(under), "folder");
    const hits: SearchHit[] = [];
    const queue = [start];
    let scanned = 0;
    while (queue.length && hits.length < SEARCH_RESULTS && scanned < SEARCH_SCAN) {
      const folder = queue.shift()!;
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
        scanned++;
        const absolute = join(folder, entry.name);
        const path = relative(this.root, absolute).split(sep).join("/");
        if (entry.isDirectory()) queue.push(absolute);
        if (entry.name.toLowerCase().includes(wanted)) {
          hits.push({ path, kind: entry.isDirectory() ? "folder" : "file", snippet: null });
        } else if (entry.isFile() && isTextPath(entry.name) && (await stat(absolute)).size <= TEXT_MAX) {
          const text = await readFile(absolute, "utf8");
          const at = text.toLowerCase().indexOf(wanted);
          if (at >= 0) hits.push({ path, kind: "file", snippet: text.slice(Math.max(0, at - 60), at + wanted.length + 60).replace(/\s+/g, " ").trim() });
        }
        if (hits.length >= SEARCH_RESULTS) break;
      }
    }
    return hits;
  }
}
