# Task board

A persisted board of cards that people and bots both read and move. It sits beside the Team Board
([team-board.md](team-board.md)), whose room tools are `board_add`, `board_list` and `board_update`; the task board is the
one `task_board` tool.

Everything lives in `task-board.json` in the data directory (mode 0600, written atomically). Types are in
`shared/task-board.ts`, rules in `server/task-board/service.ts`, routes, tools and notices in
`server/task-board/wiring.ts`, and the page in `src/components/task-board/`.

## Workspaces and who sees what

A board belongs to one workspace: a team's scope, the same one other team data uses (`chiefScope` in
`shared/bot-owner.ts`): `owner:<email>` for a Team Cloud member's bots, otherwise `section:<department>`.

- A bot reaches the boards of its own workspace. A Chief of Staff also reaches the departments it manages.
- A person reaches the workspaces of the bots they can see; an admin reaches all of them.
- A card's assignee and recipient must belong to the board's workspace. Anything outside it answers 404, or 403 when
  naming someone from another team.

## Cards

| Spec field | Field | Notes |
|---|---|---|
| id | `id` | |
| titulo | `title` | |
| board_id | `boardId` | |
| workflow | `workflow` | free text, or one of the board's `allowedWorkflows` (the first is the default) |
| agente_remetente | `sender` | who created it |
| agente_responsavel | `assignee` | default: the creator |
| agente_destinatario | `recipient` | optional |
| status | `status` | see below |
| prioridade | `priority` | `low`, `normal`, `high`, `urgent` |
| descricao | `description` | |
| subtarefas | `subtasks` | `[{ text, done }]` |
| arquivos | `files` | paths or links |
| dependencias | `dependencies` | card ids on the same board, no loops |
| proxima_acao | `nextAction` | |
| bloqueios | `blockers` | required while `BLOCKED`, cleared when the card leaves it |
| prazo_coluna | `columnDueAt` | deadline in the current column; overrides the SLA |
| entrou_na_coluna_em | `enteredColumnAt` | reset by every status change |
| historico | `history` | `[{ at, by, from?, to?, note? }]`, the last 500 |
| criado_em / atualizado_em | `createdAt` / `updatedAt` | |

An actor is a bot id, or `person:<email>` (`person:owner` on a personal install).

Pipeline: `RESEARCHED → AWAITING_APPROVAL → APPROVED → WRITING → IN_PRODUCTION → IN_EDITING → QUALITY_CHECK →
READY_TO_PUBLISH → SCHEDULED → PUBLISHED`. `ON_HOLD`, `BLOCKED`, `FAILED` and `ARCHIVED` are reachable from any column.
Any move is allowed; the board records it.

A move resets `enteredColumnAt`, clears the old column deadline and can hand the card to a new assignee in one step.

## Boards and SLA

A board has a name, a workspace, optional allowed workflows and an SLA: hours per status. A card is overdue when it
is past `columnDueAt`, or past `enteredColumnAt` + the SLA of its column. Published, failed and archived cards are never
overdue. Overdue cards show a red badge; nothing blocks them. An archived board refuses writes and can be restored.

## Notices

Through the bots' notices thread ("Task board") with the same delivery and hourly cap as incidents, and the person
notification for people. The one who made the change is never told.

| Event | Told |
|---|---|
| card created for someone else | the assignee |
| moved | the new assignee (if it changed hands) and the sender |
| moved to `BLOCKED` | the sender, the new assignee and the team's Chief of Staff, with the reason |
| moved to `PUBLISHED`, `FAILED` or `ARCHIVED` | the sender |
| handed over (`assign`) | the new assignee |
| overdue | the assignee and the Chief of Staff, once per deadline |

A sweep runs every minute and wakes a sleeping server at the next deadline.

## Bot tool

One tool, `task_board`, with an `action`: `help`, `create_board`, `list_boards`, `update_board` (rename, workflows, SLA),
`archive_board` (`restore: true` brings one back), `create`, `list` (filters `board`, `workflow`, `status`, `assignee`,
`overdue`), `get`, `move`, `update`, `comment`, `assign`. Arguments sit beside `action`, or in a `fields` object that is
merged in. Boards and people are named by id or name. Every card call answers with the whole updated card, names
included.

It is one tool rather than one per action because the Antigravity and Gemini CLIs drop tools once the session's tool
definitions pass their byte budget, and the agents list was at that budget. Its definition is a single line; `help`
answers with the full guide (`TOOL_HELP` in `server/task-board/wiring.ts`), and the notices name the actions to use.

## Routes

| Route | |
|---|---|
| `GET /api/task-board` | boards, workspaces and actors the caller reaches; `?archived=1` adds archived boards |
| `GET /api/task-board/cards?boardId=` | the board's cards; also `workflow`, `status`, `assignee`, `overdue` |
| `GET /api/task-board/cards/:id` | one card |
| `POST /api/task-board/boards`, `PATCH /api/task-board/boards/:id` | create; rename, workflows, SLA, `archived` |
| `POST /api/task-board/cards`, `PATCH /api/task-board/cards/:id` | create; edit |
| `POST /api/task-board/cards/:id/move`, `/comment`, `/assign` | as the tools |

Every change sends a `task-board.changed` frame with the board id, and the page reloads what it shows.

## The page

Sidebar → Task board. A board picker with "New board…", a settings button (name, allowed workflows, SLA per column,
archive) and "New card". Filters by workflow and assignee. One column per status; drag a card to another column to
move it (moving to Blocked asks why). A card opens its detail: status and assignee pickers (the keyboard's way to move
it), description, subtask checkboxes, files, the column deadline, next action, history and a note box.
