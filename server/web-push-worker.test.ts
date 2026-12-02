import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { WEB_PUSH_OPEN_MESSAGE, WEB_PUSH_WORKER_PATH } from "../shared/web-push.ts";

describe("the web push worker", () => {
  const source = readFileSync(new URL(`../public${WEB_PUSH_WORKER_PATH}`, import.meta.url), "utf8");

  it("is served at the path pages register, and posts the message pages listen for", () => {
    expect(source).toContain(`type: "${WEB_PUSH_OPEN_MESSAGE}"`);
  });

  it("opens a closed app on the chat link the web app reads from its address", () => {
    expect(source).toContain("?thread=${encodeURIComponent(threadId)}");
    expect(source).toContain("&bot=${encodeURIComponent(botId)}");
  });

  it("answers no requests, so it can never serve a stale page", () => {
    expect(source).not.toMatch(/addEventListener\(\s*["']fetch["']/);
  });
});
