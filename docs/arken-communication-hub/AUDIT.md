# ARKEN Communication Hub — audit and feature matrix

Read-only audit of this repository on branch `feature/arken-communication-hub`, plus the
public references named in the mission. Every "exists" below points at code; nothing here
is presumed.

## Where ARKEN comes from

- Imported from OpenMausBot as one squashed commit (`0589082`, 2026-12-01), package
  version **0.1.190**. The upstream commit hash was not kept, so an exact upstream diff
  is not possible from this repository alone. To compare, add the upstream as a remote
  and diff against the tag `v0.1.190`.
- ARKEN-only changes since the import (43 commits): rename to ArkenBot, team task board
  (`kanban` tool), Groq free-tier allowance and lean tools, short instructions for small
  allowances, confidential bots, per-bot backups through app settings, Models-by-bot card,
  and this branch's prompt profiler.
- Issue #4301 was measured on upstream 0.1.139. ARKEN is newer and already ships the
  find_tool/use_tool bridge that the issue cites (PR #4182), so the numbers in the issue are
  not ARKEN's. ARKEN's own numbers are in [BENCHMARK.md](BENCHMARK.md).

## Feature matrix

Status words: **exists** (built and tested here), **partial**, **missing**.

| Feature | Reference | ARKEN status | Code to reuse | Work left | Regression risk | Priority |
|---|---|---|---|---|---|---|
| Per-turn prompt profiler | #4301 | **exists (this branch)**: system prompt by section, per turn | `server/prompt-profile.ts`, `UsageRow.promptBytes.sections` | Tool-list and history bytes per turn (driver side); UI card | Low | P1 |
| Model picks simple vs complex turns | Gateway spec | exists: deterministic `classifyTurn` sends simple turns to the fast model of the same provider | `server/turn-route.ts` | None for now | — | — |
| Ordered backups, return to preferred model | Gateway spec | exists: up to 5 per bot; moves back after the reset | `host/limit-takeover.ts`, `limit-failover.ts` | Per-provider circuit breaker | Medium | P3 |
| Retry with backoff and jitter | Gateway spec | exists: 3 tries, 1/3/8 s ±25% | `drivers/retry.ts` | — | — | — |
| Money and token caps | Budget spec | exists: daily/monthly USD and tokens, server-wide and per bot | `usage-caps-config.ts`, `spend.ts` | Per-project and per-provider caps; "free only" and "local only" modes | Medium | P2 |
| Dynamic tool loading | #4301, harness plan | partial: `find_tools` with BM25 and compact schemas, but only for small allowances; Claude defers tools natively | `drivers/chat-lean-tools.ts`, `agents-claude-defer.ts` | Wider use, driven by profiler numbers | Medium | P1 |
| Prompt sections only when their tool is listed | #4301 | partial: only for small allowances | `drivers/chat-lean-prompt.ts` | Decide per engine from measurements | Medium | P1 |
| Prompt caching | #4301 | exists: stable/volatile halves; OpenRouter Claude `cache_control`; keep-warm pings | `system-prompt.ts`, `claude-keepwarm.ts` | Report the cache hit rate per bot | Low | P2 |
| Conversation compaction | Harness plan | exists: host fold near the context limit, keeps the last 2 exchanges; history stays in the store | `host/conversation-compaction.ts` | Earlier compaction for HTTP chat engines, which resend the whole transcript | Medium | P1 |
| Memory recall | Spec §12 | exists: keyword/FTS recall of topic notes, ≤6,000 chars per turn; per-bot and per-person layers | `docs/memory.md`, `message-db-memory-index.ts` | Semantic retrieval (embeddings) | Low | P4 |
| Peer messaging | #1803 | partial: `coordinate_bots` with structured calls, runtime states (enqueued/admitted/started/progress/parked/answered), asides, a live peer roster | `runtime/`, `coordinator.ts`, `peer-roster.ts` | Per-recipient receipt states shown to the sender; a store-only (silent) delivery mode | Medium | P2 |
| Loop protection | Spec §4.5 | exists: depth 4, 24 requests, 48 executions, 5 failures in a row, no assigning back to an ancestor, deduplicated sibling asks; rooms cap turns and posts | `runtime/types.ts`, `room-post-budget.ts` | — | — | — |
| Concurrency | Concurrency plan | exists: independent threads per bot, thread caps, memory gate, per-bot lanes in rooms | `bot-thread-limits.ts`, `engine-memory.ts` | Priority classes across bots | High | P4 |
| Task board | Mission Control | exists: team kanban | `server/task-board/` | Dependencies and costs per card | Medium | P3 |
| Approvals | Mission Control | exists: approval cards and modes | `approval-levels.md` | A single inbox of every pending approval | Low | P3 |
| Event timeline | Mission Control | partial: usage traces with turn trees and tool receipts | `usage-trace/` | Unified filterable timeline | Low | P3 |
| Mission Control dashboard | crates/mission-control-dashboard | missing | Settings → Spending, Models by bot, traces | Its own view; reference only, not a dependency | Medium | P5 |
| No-LLM checks before routines | Gateway spec | exists for routines with `checks` (calendar, mail): hash/cursor, ≤24 AI runs a day | `host/routine-checks.ts` | Plain schedules still always wake the AI | Low | P2 |

## References and licences

| Project | What we take | Licence | Taken as |
|---|---|---|---|
| milind-soni/OpenMausBot | The base itself | Same as this repository | Base |
| Issue #4301 | Measurement method; the per-turn split it asks for | — | Requirements |
| Issue #1803 | Receipt states, asides, live roster | — | Requirements |
| Simple-With-Us/BotFleet | Channel and thread ideas; it is an OpenMausBot fork | Apache-2.0 | Ideas only so far; no code copied |
| can1357/oh-my-pi | Peer bus ideas (receipts injected/woken/failed) | MIT | Ideas only; no code copied |
| crates/mission-control-dashboard | Panel list for our own dashboard | MIT | Ideas only; no code copied |

No third-party code has been copied on this branch, so no NOTICE entries are needed yet.
