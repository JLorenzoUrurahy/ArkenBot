import { describe, expect, it } from "vitest";

import { defaultSentinelOut, isInside } from "./paths.ts";

describe("sentinel paths", () => {
  it("keeps Sentinel's files in the platform's state folder, outside the data dir", () => {
    expect(defaultSentinelOut("/Users/arken/.openarkenbot", "darwin", "/Users/arken", {})).toBe("/Users/arken/Library/Application Support/openarkenbot-sentinel");
    expect(defaultSentinelOut("/home/arken/.openarkenbot", "linux", "/home/arken", {})).toBe("/home/arken/.local/state/openarkenbot-sentinel");
    expect(defaultSentinelOut("/home/arken/.openarkenbot", "linux", "/home/arken", { XDG_STATE_HOME: "/var/state/arken" })).toBe("/var/state/arken/openarkenbot-sentinel");
    // a relative XDG_STATE_HOME is invalid by the spec and ignored
    expect(defaultSentinelOut("/home/arken/.openarkenbot", "linux", "/home/arken", { XDG_STATE_HOME: "state" })).toBe("/home/arken/.local/state/openarkenbot-sentinel");
    expect(defaultSentinelOut("C:\\Users\\arken\\.openarkenbot", "win32", "C:\\Users\\arken", { LOCALAPPDATA: "D:\\Local" })).toBe("D:\\Local\\openarkenbot-sentinel");
  });

  it("gives any other data dir its own subfolder, the same one every time", () => {
    const other = defaultSentinelOut("/srv/omb-data", "linux", "/home/arken", {});
    expect(other).toMatch(/^\/home\/arken\/\.local\/state\/openarkenbot-sentinel\/data-[0-9a-f]{12}$/);
    expect(defaultSentinelOut("/srv/omb-data", "linux", "/home/arken", {})).toBe(other);
    expect(defaultSentinelOut("/srv/omb-data-2", "linux", "/home/arken", {})).not.toBe(other);
  });

  it("knows when a folder is inside another", () => {
    expect(isInside("/d/omb/sentinel", "/d/omb", "linux")).toBe(true);
    expect(isInside("/d/omb", "/d/omb", "linux")).toBe(true);
    expect(isInside("/d/omb-sentinel", "/d/omb", "linux")).toBe(false);
    expect(isInside("/d", "/d/omb", "linux")).toBe(false);
    expect(isInside("C:\\d\\omb\\x", "C:\\d\\omb", "win32")).toBe(true);
  });
});
