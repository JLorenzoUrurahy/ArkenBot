# Groq allowance

A Groq account's free plan is small: for each chat model, 30 requests and 8,000 tokens a minute, 1,000 requests and
200,000 tokens a day ([rate limits](https://console.groq.com/docs/rate-limits)). A bot's full tool list alone is larger
than one minute. Three things make a bot on Groq workable inside that.

## Lean tools

While the account's tokens a minute are 30,000 or fewer (8,000 is assumed until Groq's headers say), a turn's tool
definitions get about a fifth of the minute: 6,000 bytes on the free plan. When the bot's tools do not fit, the request
lists `ask_user`, `find_tools` and the tools the conversation searched for, most recent first, each with a compacted
schema. `find_tools` takes keywords, lists the three best matches from the next step on, and
runs no model. A tool that is not listed still runs when called by name. A bot whose tools fit is listed them all.

## Short instructions

On the same small allowance, the system prompt leaves out the sections that only explain tools (automations,
credentials and threads, profile changes, skill authoring, memory writes, choosing a computer). Each one is sent from
the request in which one of its tools is listed. Identity, the bot's own instructions, who is speaking, the roster and
the reply rules are always sent. Measured on the fixture, a bot's first request went from 20,183 to 9,117 bytes.

## The count

`groq-allowance.json` in the data directory keeps, per model: requests a day and tokens a minute from Groq's
`x-ratelimit-*` headers, tokens used in the last 24 hours as counted here, and until when Groq refuses the model.
Groq reports tokens a day only when it refuses, so that figure is an estimate until then. Settings → Usage shows the
card **Groq allowance**; `GET /api/groq-allowance` returns the same rows.

The person is told once at 50, 75, 90 and 100% of a model's requests and of its tokens, through the bot that runs on
that model.

## Refusals

- For the minute (a wait of 90 seconds or less): the turn waits and asks again, also after tool calls, since nothing
  ran.
- For the day (a longer wait): the turn ends as a usage limit on that model, with Groq's reset time, and the limit
  takeover hands it to the bot's backup. The conversation goes back to Groq once the reset has passed.
- A request refused as too large for the minute is sent again smaller, by the share Groq's counts say fits.

## Backups

A bot on Groq may have Claude or Codex as a backup. The reverse is refused: Groq keeps no workspace files, so a Claude
or Codex bot moved there would lose its files and shell.

## Confidential bots

A bot marked **Confidential** (its Access settings, or `confidential: true` on `PATCH /api/bots/:id`) never runs on
Groq: not as its model, not as its own backup, not as the installation's backup, not in a room. Saving Groq on such a
bot is refused, and so is marking a bot that still uses Groq. The helper model that writes titles and suggestions is
set for the whole installation and is not covered: keep it off Groq when any bot is confidential.
