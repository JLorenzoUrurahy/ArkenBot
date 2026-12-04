// Security: only an admin reaches the routes; a bot reaches the Cofres only through its internal capability, and every path
// goes through CofresFiles, which keeps it inside the Cofres folder.
import { createReadStream } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename } from "node:path";
import { pipeline } from "node:stream/promises";

import {
  COFRES_COPY_ROUTE, COFRES_DELETE_ROUTE, COFRES_FILE_ROUTE, COFRES_FILES_INTERNAL, COFRES_FOLDER_ROUTE, COFRES_LIST_ROUTE, COFRES_MOVE_ROUTE,
  COFRES_ORGANIZER_INTERNAL, COFRES_ORGANIZER_ROUTE, COFRES_ROUTE, COFRES_SEARCH_ROUTE, COFRES_TRASH_ROUTE, COFRES_UPLOAD_ROUTE, type Reminder,
} from "../../shared/cofres.ts";
import { DIGESTOR_INTERNAL, DIGESTOR_ROUTE } from "../../shared/digestor.ts";
import { COFRES_RECENT_ROUTE, PAINEL_LAYOUT_ROUTE } from "../../shared/painel.ts";
import type { RequestAuth } from "../request-auth.ts";
import { disposition, teamFileType } from "../routes/team-files.ts";
import { PASS, type RouteContext, type RouteHandler } from "../routes/table.ts";
import { Digestor, type DigestorDeps } from "./digestor.ts";
import { CofresError, CofresFiles, UPLOAD_MAX } from "./files.ts";
import { OrganizerStore } from "./organizer.ts";

const TICK_MS = 30_000;
const PURGE_MS = 6 * 3_600_000;
const BOT_TEXT_MAX = 60_000;

type Json = (res: ServerResponse, status: number, body: unknown) => void;
type Body = Record<string, unknown>;

export interface CofresDeps {
  dataDir: string;
  /** The first cofre's name and folders, in the person's language. */
  first(): { vault: string; folders: string[] };
  remind(reminder: Reminder): Promise<void> | void;
  digest?: Omit<DigestorDeps, "dataDir" | "now">;
  log?(line: string): void;
  now?(): number;
}

export interface CofresInternalContext {
  method: string;
  path: string;
  res: ServerResponse;
  json: Json;
  /** The calling bot, for the Digestor's messages. */
  botId?: string;
  readBody(): Promise<unknown>;
}

async function readBytes(req: IncomingMessage, max: number): Promise<Buffer> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > max) throw new CofresError(`Files take up to ${max / 1024 / 1024} MB.`, 413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new CofresError(`Files take up to ${max / 1024 / 1024} MB.`, 413);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");
/** Whose panel layout: the signed-in person, or the machine's owner on a session-less loopback request. */
const personOf = (auth: RequestAuth): string => (auth.kind === "session" ? auth.session.email ?? auth.session.id : "owner");
const writeMode = (value: unknown): "create" | "replace" | "append" => (value === "create" || value === "append" ? value : "replace");

export class Cofres {
  readonly files: CofresFiles;
  readonly organizer: OrganizerStore;
  readonly digestor: Digestor | null;
  private readonly deps: CofresDeps;
  private readonly timers: NodeJS.Timeout[] = [];
  private ready: Promise<void> | null = null;

  constructor(deps: CofresDeps) {
    this.deps = deps;
    this.files = new CofresFiles(deps.dataDir, deps.now);
    this.organizer = new OrganizerStore(deps.dataDir, deps.now);
    this.digestor = deps.digest ? new Digestor({ ...deps.digest, dataDir: deps.dataDir, ...(deps.now ? { now: deps.now } : {}) }) : null;
  }

  private ensure(): Promise<void> {
    this.ready ??= this.files.ensure(this.deps.first()).catch((error: unknown) => {
      this.ready = null;
      throw error;
    });
    return this.ready;
  }

  start(): void {
    void this.ensure().catch((error: unknown) => this.deps.log?.(`cofres: ${String(error)}`));
    const tick = () => {
      void this.sendDue();
      void this.digestor?.tick().catch((error: unknown) => this.deps.log?.(`digestor: ${String(error)}`));
    };
    const purge = () => void this.files.purgeExpired().catch((error: unknown) => this.deps.log?.(`cofres trash: ${String(error)}`));
    this.timers.push(setInterval(tick, TICK_MS), setInterval(purge, PURGE_MS));
    for (const timer of this.timers) timer.unref();
    purge();
  }

  stop(): void {
    for (const timer of this.timers.splice(0)) clearInterval(timer);
    this.organizer.close();
  }

  async sendDue(): Promise<number> {
    const due = this.organizer.takeDue();
    for (const reminder of due) {
      try {
        await this.deps.remind(reminder);
      } catch (error) {
        this.deps.log?.(`cofres reminder: ${String(error)}`);
      }
    }
    return due.length;
  }

  private digestorOrFail(): Digestor {
    if (!this.digestor) throw new CofresError("The Digestor is not available on this server.", 404);
    return this.digestor;
  }

  routes(): RouteHandler {
    return async ({ req, res, url, path, method, auth, json, readBody }: RouteContext): Promise<typeof PASS | void> => {
      if (path !== COFRES_ROUTE && !path.startsWith(`${COFRES_ROUTE}/`)) return PASS;
      res.setHeader("Cache-Control", "no-store");
      if (!auth.scopes.includes("admin")) { req.resume(); return json(res, 403, { error: "Only an admin can open the Cofres." }); }
      try {
        await this.ensure();
        const query = (key: string) => url.searchParams.get(key) ?? "";
        if (path === COFRES_LIST_ROUTE && method === "GET") return json(res, 200, { path: query("path"), entries: await this.files.list(query("path")) });
        if (path === COFRES_FILE_ROUTE && method === "GET") return await this.serve(res, query("path"), query("download") === "1");
        if (path === COFRES_UPLOAD_ROUTE && method === "PUT") return json(res, 201, await this.files.upload(query("path"), query("name"), await readBytes(req, UPLOAD_MAX)));
        if (path === COFRES_SEARCH_ROUTE && method === "GET") return json(res, 200, { hits: await this.files.search(query("q"), query("path")) });
        if (path === COFRES_TRASH_ROUTE && method === "GET") return json(res, 200, { items: await this.files.trashed() });
        if (path === COFRES_ORGANIZER_ROUTE && method === "GET") return json(res, 200, this.organizer.all());
        if (path === COFRES_RECENT_ROUTE && method === "GET") return json(res, 200, { entries: await this.files.recent(Number(query("limit")) || 12) });
        if (path === PAINEL_LAYOUT_ROUTE && method === "GET") return json(res, 200, this.organizer.layout(personOf(auth)));
        if (path === DIGESTOR_ROUTE && method === "GET") return json(res, 200, this.digestorOrFail().state());
        if (method !== "POST" && method !== "PUT") { req.resume(); return json(res, 405, { error: "Method not allowed" }); }
        const body = Object(await readBody(req, 4 * 1024 * 1024)) as Body;
        if (path === COFRES_FILE_ROUTE) return json(res, 200, await this.files.writeText(str(body.path), str(body.content), writeMode(body.mode)));
        if (path === COFRES_FOLDER_ROUTE) return json(res, 201, await this.files.makeFolder(str(body.path)));
        if (path === COFRES_MOVE_ROUTE) return json(res, 200, await this.files.move(str(body.from), str(body.to)));
        if (path === COFRES_COPY_ROUTE) return json(res, 201, await this.files.copy(str(body.from), str(body.to)));
        if (path === COFRES_DELETE_ROUTE) return json(res, 200, await this.files.trash(str(body.path)));
        if (path === `${COFRES_TRASH_ROUTE}/restore`) return json(res, 200, await this.files.restore(str(body.id)));
        if (path === `${COFRES_TRASH_ROUTE}/purge`) return (await this.files.purge(str(body.id)), json(res, 200, { ok: true }));
        if (path === PAINEL_LAYOUT_ROUTE) return json(res, 200, this.organizer.saveLayout(personOf(auth), body));
        if (path === DIGESTOR_ROUTE) return json(res, 200, this.digestorOrFail().update(body));
        if (path === COFRES_ORGANIZER_ROUTE) return json(res, 200, { item: this.organize(body), ...this.organizer.all() });
        return json(res, 404, { error: "Not found" });
      } catch (error) {
        if (!(error instanceof CofresError)) throw error;
        if (!req.readableEnded) req.resume();
        return json(res, error.status, { error: error.message });
      }
    };
  }

  private async serve(res: ServerResponse, path: string, download: boolean): Promise<void> {
    const { absolute, size } = await this.files.fileFor(path);
    const name = basename(absolute);
    const served = teamFileType(name);
    const attach = download || !served.preview;
    res.writeHead(200, {
      "content-type": attach ? "application/octet-stream" : served.type, "content-length": String(size),
      "content-disposition": disposition(attach ? "attachment" : "inline", name),
      "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'", "cache-control": "private, no-store",
    });
    await pipeline(createReadStream(absolute), res).catch(() => {});
  }

  private organize(body: Body) {
    const action = body.action, kind = body.kind;
    if (action !== "add" && action !== "update" && action !== "remove") throw new CofresError("action is add, update or remove.", 400);
    if (kind !== "project" && kind !== "todo" && kind !== "reminder") throw new CofresError("kind is project, todo or reminder.", 400);
    return this.organizer.apply(action, kind, typeof body.id === "string" ? body.id : null, body);
  }

  /** What the bots' tools call; answers are text a model reads. */
  internal() {
    return async (ctx: CofresInternalContext): Promise<typeof PASS | void> => {
      if (ctx.path !== COFRES_FILES_INTERNAL && ctx.path !== COFRES_ORGANIZER_INTERNAL && ctx.path !== DIGESTOR_INTERNAL) return PASS;
      if (ctx.method !== "POST") return ctx.json(ctx.res, 405, { error: "method not allowed" });
      const input = Object(await ctx.readBody()) as Body;
      try {
        await this.ensure();
        const text = ctx.path === DIGESTOR_INTERNAL
          ? input.action === "digest_settings" ? this.digestorOrFail().settingsText() : await this.digestorOrFail().send(ctx.botId ?? "", input)
          : ctx.path === COFRES_FILES_INTERNAL ? await this.fileTool(input) : this.organizerTool(input);
        return ctx.json(ctx.res, 200, { text });
      } catch (error) {
        if (error instanceof CofresError) return ctx.json(ctx.res, error.status, { error: error.message });
        throw error;
      }
    };
  }

  private async fileTool(input: Body): Promise<string> {
    const path = str(input.path);
    switch (input.action) {
      case "list": {
        const entries = await this.files.list(path);
        if (!entries.length) return `${path || "The Cofres"} is empty.`;
        return entries.map((one) => `${one.kind === "folder" ? "[folder]" : "[file]"} ${one.path}${one.kind === "file" ? ` (${one.size} bytes)` : ""}`).join("\n");
      }
      case "read": {
        const content = await this.files.readText(path);
        return content.length > BOT_TEXT_MAX ? `${content.slice(0, BOT_TEXT_MAX)}\n[… cut at ${BOT_TEXT_MAX} characters of ${content.length}]` : content;
      }
      case "write": {
        const entry = await this.files.writeText(path, str(input.content), writeMode(input.mode));
        return `Saved ${entry.path} (${entry.size} bytes).`;
      }
      case "mkdir": return `Made the folder ${(await this.files.makeFolder(path)).path}.`;
      case "move": return `Moved to ${(await this.files.move(path, str(input.to))).path}.`;
      case "copy": return `Copied to ${(await this.files.copy(path, str(input.to))).path}.`;
      case "delete": return `Moved ${(await this.files.trash(path)).path} to the trash; it stays there 30 days.`;
      case "search": {
        const hits = await this.files.search(str(input.query), path);
        return hits.length ? hits.map((hit) => (hit.snippet ? `${hit.path}: …${hit.snippet}…` : hit.path)).join("\n") : "Nothing matches.";
      }
      default: throw new CofresError("action is list, read, write, mkdir, move, copy, delete or search.", 400);
    }
  }

  private organizerTool(input: Body): string {
    if (input.action === "list") {
      const { projects, todos, reminders } = this.organizer.all();
      const lines = [
        "Projects:", ...projects.map((one) => `- ${one.name} [${one.status}] id ${one.id}${one.link ? ` → ${one.link}` : ""}`),
        "To-dos:", ...todos.map((one) => `- [${one.done ? "x" : " "}] ${one.title}${one.due ? ` (due ${one.due})` : ""}${one.projectId ? ` project ${one.projectId}` : ""} id ${one.id}${one.link ? ` → ${one.link}` : ""}`),
        "Reminders:", ...reminders.map((one) => `- ${one.title} at ${new Date(one.at).toISOString()}${one.done ? " (done)" : one.sentAt ? " (sent)" : ""} id ${one.id}${one.link ? ` → ${one.link}` : ""}`),
      ];
      return lines.join("\n");
    }
    const item = this.organize(input);
    const kind = String(input.kind);
    return item ? `${input.action === "add" ? "Added" : "Updated"} the ${kind}: ${JSON.stringify(item)}` : `Removed the ${kind}.`;
  }
}
