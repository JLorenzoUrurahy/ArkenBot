import { describe, expect, it } from "vitest";

import { cliCommand, cliPrefix } from "./cli-invocation.ts";

describe("cliPrefix", () => {
  it("prints commands the way the CLI was started", () => {
    expect(cliPrefix({}, "/home/me/.npm/_npx/1a2b/node_modules/openarkenbot/dist-server/openarkenbot.js")).toBe("npx openarkenbot");
    expect(cliPrefix({ npm_command: "exec" }, "/repo/node_modules/vitest/vitest.mjs"), "another tool run by npx").toBe("openarkenbot");
    expect(cliPrefix({ npm_lifecycle_event: "omb" }, "/repo/server/openarkenbot.ts")).toBe("pnpm omb");
    expect(cliPrefix({ OMB_CLI_PREFIX: "docker compose exec omb openarkenbot" }, "/app/dist-server/openarkenbot.js")).toBe("docker compose exec omb openarkenbot");
    expect(cliPrefix({}, "/usr/lib/node_modules/openarkenbot/dist-server/openarkenbot.js")).toBe("openarkenbot");
    expect(cliCommand("pair", {}, "C:\\Users\\me\\AppData\\Local\\npm-cache\\_npx\\9\\node_modules\\openarkenbot\\x.js")).toBe("npx openarkenbot pair");
  });
});
