import { mkdtempSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CofresFiles, cleanPath } from "./files.ts";

async function fixture() {
  const dataDir = mkdtempSync(join(tmpdir(), "cofres-"));
  let now = Date.UTC(2026, 0, 1);
  const files = new CofresFiles(dataDir, () => now);
  await files.ensure({ vault: "Main", folders: ["Notes", "Files"] });
  return { dataDir, files, later: (days: number) => { now += days * 86_400_000; } };
}

describe("the Cofres files", () => {
  it("lists the newest files first for the home panel", async () => {
    const { dataDir, files } = await fixture();
    await files.writeText("Main/Notes/Old.md", "a");
    await files.writeText("Main/Notes/New.md", "b");
    utimesSync(join(dataDir, "Cofres", "Main", "Notes", "Old.md"), new Date(2020, 0, 1), new Date(2020, 0, 1));
    expect((await files.recent()).map((one) => one.path)).toEqual(["Main/Notes/New.md", "Main/Notes/Old.md"]);
    expect(await files.recent(1)).toHaveLength(1);
  });

  it("starts with one cofre and keeps every path inside the folder", async () => {
    const { dataDir, files } = await fixture();
    expect((await files.list()).map((one) => one.path)).toEqual(["Main"]);
    expect((await files.list("Main")).map((one) => one.name)).toEqual(["Files", "Notes"]);
    expect(cleanPath("\\Main//Notes/./Plan.md")).toBe("Main/Notes/Plan.md");
    expect(() => cleanPath("Main/../../etc/passwd")).toThrow("not a path inside");
    symlinkSync(tmpdir(), join(dataDir, "Cofres", "Main", "out"));
    await expect(files.writeText("Main/out/x.md", "no")).rejects.toThrow("outside the Cofres");
    expect((await files.list("Main")).map((one) => one.name)).not.toContain("out");
  });

  it("writes, appends, moves, copies and finds notes", async () => {
    const { files } = await fixture();
    await files.writeText("Main/Notes/Plan.md", "---\ntags: [arken]\n---\n# Plan\nCall the bank on Monday.\n");
    await files.writeText("Main/Notes/Plan.md", "- and the notary\n", "append");
    await expect(files.writeText("Main/Notes/Plan.md", "x", "create")).rejects.toThrow("already at");
    expect(await files.readText("Main/Notes/Plan.md")).toContain("- and the notary");
    await files.move("Main/Notes/Plan.md", "Main/Projects/2026/Plan.md");
    await files.copy("Main/Projects", "Main/Projects copy");
    await expect(files.move("Main/Projects", "Main/Projects/inner")).rejects.toThrow("into itself");
    expect(await files.search("notary")).toEqual([
      { path: "Main/Projects/2026/Plan.md", kind: "file", snippet: expect.stringContaining("notary") },
      { path: "Main/Projects copy/2026/Plan.md", kind: "file", snippet: expect.stringContaining("notary") },
    ]);
    expect((await files.search("2026")).map((hit) => hit.path)).toEqual(["Main/Projects/2026", "Main/Projects copy/2026"]);
  });

  it("names uploads so nothing is overwritten", async () => {
    const { files } = await fixture();
    expect((await files.upload("Main/Files", "photo.jpg", Buffer.from("a"))).path).toBe("Main/Files/photo.jpg");
    expect((await files.upload("Main/Files", "../photo.jpg", Buffer.from("b"))).path).toBe("Main/Files/photo (2).jpg");
    await expect(files.upload("", "x.txt", Buffer.from("c"))).rejects.toThrow("inside a cofre");
  });

  it("keeps deleted things for 30 days and puts them back", async () => {
    const { files, later } = await fixture();
    await files.writeText("Main/Notes/a.md", "one");
    const item = await files.trash("Main/Notes/a.md");
    expect(item.expiresAt - item.deletedAt).toBe(30 * 86_400_000);
    await files.writeText("Main/Notes/a.md", "two");
    expect((await files.restore(item.id)).path).toBe("Main/Notes/a (restored).md");
    await files.trash("Main/Notes");
    later(29);
    expect(await files.purgeExpired()).toBe(0);
    later(2);
    expect(await files.purgeExpired()).toBe(1);
    expect(await files.trashed()).toEqual([]);
    writeFileSync(join(files.root, "Main", "loose.txt"), "x");
    expect((await files.list("Main")).map((one) => one.name)).toEqual(["Files", "loose.txt"]);
  });
});
