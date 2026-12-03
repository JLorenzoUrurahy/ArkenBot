import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { OrganizerStore } from "../server/cofres/organizer.ts";
import { PAINEL_WINDOWS, painelLayoutOf, painelOrder } from "./painel.ts";

describe("the home panel's layout", () => {
  it("names every window once, whatever was stored", () => {
    const layout = painelLayoutOf({ mode: "custom", order: ["files", "files", "nope", 3], hidden: ["tasks", "x"] });
    expect(layout.order[0]).toBe("files");
    expect([...layout.order].sort()).toEqual([...PAINEL_WINDOWS].sort());
    expect(layout).toMatchObject({ mode: "custom", hidden: ["tasks"], pinned: [] });
    expect(painelLayoutOf("junk").mode).toBe("auto");
  });

  it("puts pinned windows first, then the busiest in auto mode or the person's order in custom mode", () => {
    const weight = (one: string) => (one === "notices" ? 5 : one === "todos" ? 2 : 0);
    const auto = painelLayoutOf({ pinned: ["secrets"], hidden: ["files"] });
    expect(painelOrder(auto, weight).slice(0, 4)).toEqual(["secrets", "notices", "todos", "tasks"]);
    expect(painelOrder(auto, weight)).not.toContain("files");
    const custom = painelLayoutOf({ mode: "custom", order: ["brainstorm", "tasks"] });
    expect(painelOrder(custom, weight).slice(0, 2)).toEqual(["brainstorm", "tasks"]);
  });

  it("keeps one layout per person", () => {
    const store = new OrganizerStore(mkdtempSync(join(tmpdir(), "painel-")));
    store.saveLayout("ana@example.com", { mode: "custom", order: ["files"] });
    expect(store.layout("ana@example.com")).toMatchObject({ mode: "custom", order: expect.arrayContaining(["files"]) });
    expect(store.layout("ana@example.com").order[0]).toBe("files");
    expect(store.layout("owner").mode).toBe("auto");
    store.close();
  });
});
