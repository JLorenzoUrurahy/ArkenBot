// The task board as the server runs it: the people's routes, the bots' task_board tool, a frame for every change, the
// overdue sweep, and each notice delivered the way an incident reaches a bot.
// Security: a team's boards and cards are its workspace's (chiefScope: a department, or a member's own bots on a Team
// Cloud). A bot reaches only its own workspace, and a Chief also the departments it manages; a person reaches the
// workspaces whose bots they can see. Every id a call names is checked against those workspaces.
import { chiefScope } from "../../shared/bot-owner.ts";
import {
  isPersonActor, isTaskStatus, TASK_BOARD_ROUTE, TASK_PIPELINE, TASK_PRIORITIES, TASK_SIDE_STATUSES, type TaskActor, type TaskBoard, type TaskBoardFrame, type TaskBoardsResponse,
  type TaskCardView, type TaskWorkspace,
} from "../../shared/task-board.ts";
import type { RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "../routes/table.ts";
import type { ServerLineKey } from "../server-lines.ts";
import { sectionKey } from "../store.ts";
import { createTaskBoards, TaskBoardError, type TaskNotice } from "./service.ts";

/** What `task_board` with action help answers: the tool's own definition stays short to fit the CLIs' list budget. */
const TOOL_HELP = [
  "task_board: your team's task boards, which people see and move too. Pass action and its arguments side by side, e.g. {action: \"move\", id, status}; a fields object is merged in too.",
  "Boards: list_boards {archived?} | create_board {name, allowedWorkflows?, team?} | update_board {board, name?, allowedWorkflows?, sla?} | archive_board {board, restore?}. A board is named by id or name. sla is hours per status, e.g. {\"AWAITING_APPROVAL\": 48}; null removes one.",
  "Cards: create {board, title, workflow?, assignee?, recipient?, status?, priority?, description?, subtasks?, files?, dependencies?, nextAction?, blockers?, columnDueAt?} | list {board?, workflow?, status?, assignee?, overdue?} | get {id} | move {id, status, note?, blockers?, assignee?} | update {id, any card field} | comment {id, note} | assign {id, assignee?, recipient? (empty clears), note?}.",
  `Statuses, in order: ${TASK_PIPELINE.join(", ")}. From any column: ${TASK_SIDE_STATUSES.join(", ")}. BLOCKED needs blockers. Priorities: ${TASK_PRIORITIES.join(", ")}.`,
  "subtasks are [{text, done}]; files are paths or links; dependencies are card ids on the same board; columnDueAt is an ISO time with offset (empty clears it). The assignee defaults to you; people and bots are named by id or name within the board's team.",
  "Every card change answers with the whole card. Moving a card tells its new assignee and its sender; BLOCKED also tells the team's Chief of Staff; a card past its column deadline or SLA is overdue.",
].join("\n");

export const TASK_BOARD_TOOL_PATH = "/api/internal/task-board";
const SWEEP_MS = 60_000;
const BODY_MAX = 256 * 1024;

export interface TaskBoardBot {
  id: string;
  name: string;
  section?: string;
  chiefOfStaff?: boolean;
  managedSections?: string[];
  hidden?: boolean;
  createdBy?: string;
  reportsTo?: string;
  defaultBot?: { person?: string };
}

export interface TaskBoardPerson {
  actor: TaskActor;
  name: string;
  /** The workspace whose bots this person owns, on a Team Cloud. */
  workspaceId?: string;
}

export interface TaskBoardWiringDeps {
  dataDir: string;
  bots(): readonly TaskBoardBot[];
  /** The people a card can name. */
  people(): readonly TaskBoardPerson[];
  /** The caller as a card actor, or null when the request is not a person's. */
  personOf(auth: RequestAuth): TaskActor | null;
  /** The workspaces a person reaches: all on a personal install or for an admin, else those of the bots they can see. */
  personSees(auth: RequestAuth, bot: TaskBoardBot): boolean;
  isAdmin(auth: RequestAuth): boolean;
  broadcast(frame: TaskBoardFrame): void;
  /** A line and a turn for a bot, as an incident reaches its Chief (chief-notices.ts `botNotice`). */
  noticeBot(bot: TaskBoardBot, text: { chip: string; body: string; title: string }): void;
  /** The person's own notification, as they get one for an incident. */
  noticePerson(person: TaskActor, text: { title: string; body: string }): void;
  /** The line a notice says, in the reader's language. */
  line(key: TaskLineKey, params: Record<string, string>): string;
  now?: () => number;
  log?(text: string): void;
}

export const TASK_LINES = {
  title: "server.taskBoard.title", chip: "server.taskBoard.chip", moved: "server.taskBoard.moved", blocked: "server.taskBoard.blocked",
  ended: "server.taskBoard.ended", assigned: "server.taskBoard.assigned", overdue: "server.taskBoard.overdue",
} as const satisfies Record<string, ServerLineKey>;
export type TaskLineKey = keyof typeof TASK_LINES;

const workspaceOf = (bot: TaskBoardBot): string => chiefScope(bot);
const json = (text: unknown) => JSON.stringify(text);

export function createTaskBoardHost(deps: TaskBoardWiringDeps) {
  const bots = () => deps.bots().filter((bot) => !bot.hidden);
  const people = () => deps.people();

  /** The workspaces a bot works in: its own, and as a Chief, the departments it manages. */
  function botWorkspaces(bot: TaskBoardBot): string[] {
    const own = workspaceOf(bot);
    if (!bot.chiefOfStaff || own.startsWith("owner:")) return [own];
    return [...new Set([own, ...(bot.managedSections ?? []).map((section) => `section:${sectionKey(section)}`)])];
  }

  function actorIn(workspaceId: string, actor: TaskActor): boolean {
    if (isPersonActor(actor)) return people().some((person) => person.actor === actor && (!person.workspaceId || person.workspaceId === workspaceId));
    const bot = bots().find((one) => one.id === actor);
    return Boolean(bot && botWorkspaces(bot).includes(workspaceId));
  }

  const service = createTaskBoards({ dataDir: deps.dataDir, actorIn, ...(deps.now ? { now: deps.now } : {}) });
  service.onChange((boardId, cardId) => deps.broadcast({ kind: "task-board.changed", boardId, ...(cardId ? { cardId } : {}) }));

  function workspaces(): TaskWorkspace[] {
    const seen = new Map<string, TaskWorkspace>();
    for (const bot of bots()) {
      for (const id of botWorkspaces(bot)) {
        if (seen.has(id)) continue;
        const name = id.startsWith("section:") ? id.slice("section:".length) : people().find((person) => person.workspaceId === id)?.name ?? id.slice("owner:".length);
        seen.set(id, { id, name });
      }
    }
    return [...seen.values()];
  }

  const chiefOf = (workspaceId: string): TaskBoardBot | undefined => {
    const chiefs = bots().filter((bot) => bot.chiefOfStaff);
    return chiefs.find((bot) => workspaceOf(bot) === workspaceId) ?? chiefs.find((bot) => botWorkspaces(bot).includes(workspaceId));
  };

  const actorName = (actor: TaskActor | undefined): string => {
    if (!actor) return "";
    return isPersonActor(actor) ? people().find((person) => person.actor === actor)?.name ?? actor : deps.bots().find((bot) => bot.id === actor)?.name ?? actor;
  };

  function deliver(notice: TaskNotice): void {
    const { card, board } = notice;
    const params = {
      card: card.title, board: board.name, status: card.status, by: actorName(notice.by) || "OpenArkenBot", id: card.id,
      blockers: card.blockers, due: notice.dueAt ? new Date(notice.dueAt).toISOString() : "",
    };
    const body = deps.line(notice.kind, params);
    const chip = deps.line("chip", params);
    const title = deps.line("title", params);
    const targets = new Set<TaskActor>(notice.to);
    const chief = notice.chief ? chiefOf(board.workspaceId) : undefined;
    if (chief && chief.id !== notice.by) targets.add(chief.id);
    for (const actor of targets) {
      try {
        if (isPersonActor(actor)) { deps.noticePerson(actor, { title, body }); continue; }
        const bot = bots().find((one) => one.id === actor);
        if (bot) deps.noticeBot(bot, { chip, body, title });
      } catch (error) {
        deps.log?.(`task board notice: ${String(error)}`);
      }
    }
  }
  service.onNotice(deliver);

  function withNames(card: TaskCardView) {
    return { ...card, assigneeName: actorName(card.assignee), senderName: actorName(card.sender), ...(card.recipient ? { recipientName: actorName(card.recipient) } : {}) };
  }

  function summary(card: TaskCardView) {
    const { history, description, ...rest } = withNames(card);
    return { ...rest, description: description.length > 200 ? `${description.slice(0, 199)}…` : description, historyEntries: history.length };
  }

  function boardIn(reach: readonly string[], boardId: unknown): TaskBoard {
    if (typeof boardId !== "string" || !boardId) throw new TaskBoardError("boardId is required.");
    const board = service.boards.get(boardId);
    if (!reach.includes(board.workspaceId)) throw new TaskBoardError("There is no such board.", 404);
    return board;
  }
  const cardIn = (reach: readonly string[], cardId: unknown): TaskCardView => {
    if (typeof cardId !== "string" || !cardId) throw new TaskBoardError("id is required.");
    const board = service.cards.boardOf(cardId);
    if (!reach.includes(board.workspaceId)) throw new TaskBoardError("There is no such card.", 404);
    return service.cards.get(cardId);
  };

  function personReach(auth: RequestAuth): string[] {
    const ids = workspaces().map((one) => one.id);
    if (deps.isAdmin(auth)) return ids;
    const seen = bots().filter((bot) => deps.personSees(auth, bot)).flatMap(botWorkspaces);
    return ids.filter((id) => seen.includes(id));
  }

  /** A bot names another bot or a person by id or by name; names resolve within the board's team. */
  function resolveActor(value: unknown, workspaceId: string): unknown {
    if (typeof value !== "string" || !value.trim()) return value;
    const wanted = value.trim().replace(/^@/, "");
    if (actorIn(workspaceId, wanted)) return wanted;
    const lower = wanted.toLowerCase();
    const hits = [
      ...bots().filter((bot) => botWorkspaces(bot).includes(workspaceId)).map((bot) => ({ id: bot.id, name: bot.name })),
      ...people().filter((person) => !person.workspaceId || person.workspaceId === workspaceId).map((person) => ({ id: person.actor, name: person.name })),
    ].filter((one) => one.name.toLowerCase() === lower);
    if (hits.length === 1) return hits[0]!.id;
    if (hits.length > 1) throw new TaskBoardError(`More than one in this team is called "${wanted}": use the id (${hits.map((one) => one.id).join(", ")}).`);
    return wanted;
  }

  function filterOf(input: Record<string, unknown>, boardIds: string[], workspaceId?: string) {
    const status = input.status;
    if (status !== undefined && status !== "" && !isTaskStatus(status)) throw new TaskBoardError("status is not a status.");
    const assignee = typeof input.assignee === "string" && input.assignee ? String(workspaceId ? resolveActor(input.assignee, workspaceId) : input.assignee) : undefined;
    const overdue = input.overdue === true || input.overdue === "true" || input.overdue === "1" ? true : input.overdue === false || input.overdue === "false" ? false : undefined;
    return {
      boardIds,
      ...(typeof input.workflow === "string" && input.workflow ? { workflow: input.workflow } : {}),
      ...(isTaskStatus(status) ? { status } : {}),
      ...(assignee ? { assignee } : {}),
      ...(overdue === undefined ? {} : { overdue }),
    };
  }

  function listing(reach: readonly string[], archived: boolean): TaskBoardsResponse {
    const shown = workspaces().filter((one) => reach.includes(one.id));
    const actors = [
      ...bots().flatMap((bot) => botWorkspaces(bot).filter((id) => reach.includes(id)).map((workspaceId) => ({ id: bot.id, name: bot.name, workspaceId }))),
      ...people().flatMap((person) => (person.workspaceId ? [person.workspaceId] : shown.map((one) => one.id)).filter((id) => reach.includes(id)).map((workspaceId) => ({ id: person.actor, name: person.name, workspaceId }))),
    ];
    return { workspaces: shown, boards: service.boards.list(reach, archived), actors };
  }

  const routes: RouteHandler = async ({ req, res, url, path, method, auth, json: send, readBody }: RouteContext) => {
    if (path !== TASK_BOARD_ROUTE && !path.startsWith(`${TASK_BOARD_ROUTE}/`)) return PASS;
    res.setHeader("Cache-Control", "no-store");
    const me = deps.personOf(auth);
    if (!me) { req.resume(); return send(res, 403, { error: "Sign in to open the task board." }); }
    const reach = personReach(auth);
    const rest = path.slice(TASK_BOARD_ROUTE.length).split("/").filter(Boolean);
    try {
      if (method === "GET" && rest.length === 0) return send(res, 200, listing(reach, url.searchParams.get("archived") === "1"));
      if (method === "GET" && rest[0] === "cards" && rest.length === 1) {
        const board = boardIn(reach, url.searchParams.get("boardId"));
        const query = Object.fromEntries(url.searchParams);
        return send(res, 200, { board, cards: service.cards.list(filterOf(query, [board.id])).map(withNames) });
      }
      if (method === "GET" && rest[0] === "cards" && rest.length === 2) return send(res, 200, { card: withNames(cardIn(reach, rest[1])) });
      if (method !== "POST" && method !== "PATCH") { req.resume(); return send(res, 405, { error: "Method not allowed" }); }
      const body = Object(await readBody(req, BODY_MAX)) as Record<string, unknown>;
      if (rest[0] === "boards" && rest.length === 1 && method === "POST") {
        const workspaceId = String(body.workspaceId ?? "");
        if (!reach.includes(workspaceId)) throw new TaskBoardError("Pick one of your teams for the board.", 404);
        return send(res, 201, { board: service.boards.create({ name: body.name, workspaceId, allowedWorkflows: body.allowedWorkflows }) });
      }
      if (rest[0] === "boards" && rest.length === 2 && method === "PATCH") {
        boardIn(reach, rest[1]);
        return send(res, 200, { board: service.boards.update(rest[1]!, body) });
      }
      if (rest[0] === "cards" && rest.length === 1 && method === "POST") {
        const board = boardIn(reach, body.boardId);
        return send(res, 201, { card: withNames(service.cards.create(board.id, body, me)) });
      }
      if (rest[0] === "cards" && rest.length >= 2) {
        const card = cardIn(reach, rest[1]);
        const action = rest[2];
        if (!action && method === "PATCH") return send(res, 200, { card: withNames(service.cards.update(card.id, body, me)) });
        if (action === "move" && method === "POST") return send(res, 200, { card: withNames(service.cards.move(card.id, body, me)) });
        if (action === "comment" && method === "POST") return send(res, 200, { card: withNames(service.cards.comment(card.id, body.note, me)) });
        if (action === "assign" && method === "POST") return send(res, 200, { card: withNames(service.cards.assign(card.id, body, me)) });
      }
      return send(res, 404, { error: "Not found" });
    } catch (error) {
      if (!(error instanceof TaskBoardError)) throw error;
      if (!req.readableEnded) req.resume();
      return send(res, error.status, { error: error.message });
    }
  };

  interface ToolContext {
    method: string;
    path: string;
    res: RouteContext["res"];
    json: RouteContext["json"];
    botId: string;
    readBody(): Promise<unknown>;
  }

  /** The bots' task_board tool. Each answer is JSON a model reads; a card change answers with the whole card. */
  const toolRoutes = async (ctx: ToolContext): Promise<typeof PASS | void> => {
    if (!ctx.path.startsWith(`${TASK_BOARD_TOOL_PATH}/`)) return PASS;
    if (ctx.method !== "POST") return ctx.json(ctx.res, 405, { error: "method not allowed" });
    const bot = bots().find((one) => one.id === ctx.botId);
    if (!bot) return ctx.json(ctx.res, 403, { error: "Only a bot of this server can use the task board." });
    const reach = botWorkspaces(bot);
    const raw = Object(await ctx.readBody()) as Record<string, unknown>;
    const { fields, ...named } = raw;
    const input: Record<string, unknown> = { ...(fields && typeof fields === "object" && !Array.isArray(fields) ? fields as Record<string, unknown> : {}), ...named };
    const action = ctx.path.slice(TASK_BOARD_TOOL_PATH.length + 1);
    const answer = (value: unknown) => ctx.json(ctx.res, 200, { text: json(value) });
    const boardFor = (raw: unknown): TaskBoard => {
      if (typeof raw === "string" && raw.trim()) {
        const live = service.boards.list(reach, true);
        const byId = live.find((one) => one.id === raw.trim());
        if (byId) return byId;
        const byName = live.filter((one) => one.name.toLowerCase() === raw.trim().toLowerCase() && !one.archivedAt);
        if (byName.length === 1) return byName[0]!;
      }
      const live = service.boards.list(reach);
      throw new TaskBoardError(`Name a board by id or name. Your team's boards: ${live.map((one) => `${one.name} (${one.id})`).join(", ") || "none yet; create one with task_board create_board"}.`, 404);
    };
    try {
      switch (action) {
        case "help":
          return ctx.json(ctx.res, 200, { text: TOOL_HELP });
        case "create_board": {
          const workspaceId = typeof input.team === "string" && reach.includes(input.team) ? input.team : workspaceOf(bot);
          return answer({ board: service.boards.create({ name: input.name, workspaceId, allowedWorkflows: input.allowedWorkflows }) });
        }
        case "list_boards":
          return answer({ boards: service.boards.list(reach, input.archived === true), teams: workspaces().filter((one) => reach.includes(one.id)) });
        case "update_board":
          return answer({ board: service.boards.update(boardFor(input.board).id, { name: input.name, allowedWorkflows: input.allowedWorkflows, sla: input.sla }) });
        case "archive_board":
          return answer({ board: service.boards.update(boardFor(input.board).id, { archived: input.restore !== true }) });
        case "create": {
          const board = boardFor(input.board);
          const fields = { ...input, assignee: resolveActor(input.assignee, board.workspaceId), recipient: resolveActor(input.recipient, board.workspaceId) };
          return answer({ card: withNames(service.cards.create(board.id, fields, bot.id)) });
        }
        case "list": {
          const boards = input.board ? [boardFor(input.board)] : service.boards.list(reach);
          const filter = filterOf(input, boards.map((one) => one.id), boards.length === 1 ? boards[0]!.workspaceId : workspaceOf(bot));
          return answer({ cards: service.cards.list(filter).map(summary) });
        }
        case "get":
          return answer({ card: withNames(cardIn(reach, input.id)) });
        case "move": {
          const card = cardIn(reach, input.id);
          const board = service.boards.get(card.boardId);
          return answer({ card: withNames(service.cards.move(card.id, { ...input, assignee: resolveActor(input.assignee, board.workspaceId) }, bot.id)) });
        }
        case "update":
          return answer({ card: withNames(service.cards.update(cardIn(reach, input.id).id, input, bot.id)) });
        case "comment":
          return answer({ card: withNames(service.cards.comment(cardIn(reach, input.id).id, input.note, bot.id)) });
        case "assign": {
          const card = cardIn(reach, input.id);
          const board = service.boards.get(card.boardId);
          return answer({ card: withNames(service.cards.assign(card.id, { ...input, assignee: resolveActor(input.assignee, board.workspaceId), recipient: resolveActor(input.recipient, board.workspaceId) }, bot.id)) });
        }
        default:
          return ctx.json(ctx.res, 404, { error: "Not found" });
      }
    } catch (error) {
      if (error instanceof TaskBoardError) return ctx.json(ctx.res, error.status, { error: error.message });
      throw error;
    }
  };

  let timer: NodeJS.Timeout | null = null;
  const sweep = () => {
    try { service.sweep(); } catch (error) { deps.log?.(`task board sweep: ${String(error)}`); }
  };

  return {
    service, routes, toolRoutes, sweep,
    start() { if (timer) return; timer = setInterval(sweep, SWEEP_MS); timer.unref(); sweep(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
    nextDueAt: () => service.nextDueAt(),
  };
}
