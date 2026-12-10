# ARKEN Communication Hub — implementation status

Branch: `feature/arken-communication-hub`, cut from `claude/funny-albattani-vl3mo5`
(everything on that branch is included). Nothing on this branch is deployed.

Read [AUDIT.md](AUDIT.md) first: most of the mission already exists in ARKEN, and the
plan below only builds what is missing.

## Done

### Phase 0 — audit
- Architecture audit: model selection, fallback, retries, rate limits, cost tracking,
  context building, caching, memory, inter-bot messaging, routines, local models,
  overload protection. Findings and the feature matrix are in [AUDIT.md](AUDIT.md).
- References read: issues #4301 and #1803, BotFleet, oh-my-pi, mission-control-dashboard
  (licences recorded; no code copied).
- Baseline test run: see "Baseline tests" below.

### Phase 1, step 1 — token profiler
- Every turn (direct and room) books its system prompt by section:
  `UsageRow.promptBytes.sections` (`server/usage-ledger.ts`, `promptBytesFor`).
- `server/prompt-profile.ts` ranks the sections over a period.
- `GET /api/usage/prompt-profile` (admin), and a `prompt` field in the bot's own
  `usage_limits` result.
- Tests: `server/prompt-profile.test.ts` (unit and ledger round trip),
  `server/prompt-profile.e2e.test.ts` (a real turn on an isolated fixture),
  `server/request-auth.test.ts` (route is admin-only).
- First measurements: [BENCHMARK.md](BENCHMARK.md).

## Next concrete actions, in order

1. **Profile tool lists and history per turn.** In `drivers/openai-chat.ts`, measure the
   bytes of tool definitions and replayed history for each request and book them next to
   `promptBytes` (driver → host event). For Claude and Codex, record the bytes of the
   agents MCP tool list the turn exposed.
2. **Earlier compaction for HTTP chat engines.** `openai-chat.ts` resends the whole
   transcript; fold it at a byte budget rather than near the context limit. Measure before
   and after with step 1.
3. **Guides on demand beyond small allowances.** Only if production profiles confirm the
   baseline (two thirds of a simple turn is tool guides): extend
   `drivers/chat-lean-prompt.ts` to other HTTP engines, behind a per-bot setting.
4. **Receipts for peer messages (#1803 S1).** Expose per-recipient states
   (queued/delivered/started/answered/failed) to the sender from the runtime's events.
5. **Silent delivery.** A `store_only` / `next_turn` mode for coordinate_bots updates.
6. **Free-only and local-only modes** on top of the existing caps.
7. Mission Control view, built from existing data (usage, traces, board, approvals).

## Baseline tests

The full server and shared suite (`npx vitest run server shared`) did not finish in this
container: it was stopped after 50 minutes. CI's 8 Linux and 8 Windows shards are the
reference for the full suite. Locally, `server/phone-relay.test.ts` has 2 tests that time out
with and without this branch's changes; they are not caused by this work.

## Decisions

- No new service, database or dependency. The profiler reuses the append-only usage ledger.
- Sizes are bytes measured when the prompt is sent. A token estimate (bytes ÷ 4) is always
  labelled as one, and provider counts are kept separate.
- Section ids are validated on the way into the ledger: lowercase id, at most 80 per row,
  positive sizes only. Rows never carry prompt text.
