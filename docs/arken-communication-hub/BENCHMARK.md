# Benchmark

## How to measure

Every settled turn books its system prompt by section in the usage ledger
(`promptBytes.sections`). Read a period back with:

- `GET /api/usage/prompt-profile?from=YYYY-MM-DD&to=YYYY-MM-DD[&botId=…]` (admin): sections
  ranked by bytes, the average system prompt, and the tokens the providers reported
  (input, cached input, output).
- The bot's own `usage_limits` tool with `{"scope":"bot"}`: its `prompt` field lists its
  largest sections.

Byte counts are measured when the prompt is sent. "Tokens" next to them are bytes ÷ 4, a
local estimate. The `reported` block holds the providers' own token counts.

## Baseline, 2026-12-10

Isolated fixture with a fake engine, one "oi" turn per bot, empty memory, no skills and
no connected apps. This is the floor every turn pays before tool definitions, memory and
history. Production bots carry more.

| Bot | System prompt | ≈ tokens | Stable / volatile |
|---|---|---|---|
| Starter bot (Chief of Staff) | 24,374 B | 6,094 | 21,878 / 2,496 |
| New plain bot | 20,831 B | 5,208 | 18,345 / 2,486 |

Largest sections on the plain bot (average bytes, share of the measured total):

| Section | Bytes | Share | What it is |
|---|---|---|---|
| coordination | 2,785 | 13.4% | How to work with teammates (5,663 on the Chief) |
| routine | 2,674 | 12.8% | How to use the trigger tool |
| credential | 2,435 | 11.7% | How to handle credentials |
| reply-habits | 2,324 | 11.2% | Reply style rules |
| memory-rules | 2,216 | 10.6% | How memory works |
| shell | 1,296 | 6.2% | Shell rules |
| computer-selection | 1,270 | 6.1% | Choosing a computer |
| files | 1,261 | 6.1% | Files |
| plan | 1,177 | 5.7% | The computer and browser in use |
| profile | 931 | 4.5% | Profile changes |

What this shows: about two thirds of a trivial turn's system prompt explains tools
(triggers, credentials, memory, computers, profile) that most simple turns never call.
On small allowances ARKEN already holds those sections back until their tool is listed
(`drivers/chat-lean-prompt.ts`). That cut the first Groq request from 20,183 to 9,117
bytes. Next, decide per engine from production profiles whether to do the same.

## Scenarios still to run

The mission's ten scenarios (greeting, classification, research, delegation,
coordinating five bots, two parallel tasks, a long conversation, switching model, a tool
task, a multi-bot content workflow) still need a before/after run. Record each one here
with the provider-reported tokens next to the measured bytes.
