import { describe, expect, it } from "vitest";

import { capabilityRow } from "./capabilities";

const servers = [{ name: "notes", enabled: true }, { name: "mail", enabled: true }, { name: "old", enabled: false }];

describe("capability rows", () => {
  it("gives every switched-on server to a bot with no server list, and blocks one switched off for everyone", () => {
    const row = capabilityRow({ id: "b", name: "Pepper", approvalMode: "ask" }, servers);
    expect(row.servers).toEqual({ notes: "allowed", mail: "allowed", old: "blocked" });
    expect(row).toMatchObject({ approval: "ask", sends: "ask", nativeLimited: false, toolsOff: 0, confidential: false });
  });

  it("reads the server list, a denied server, a partly allowed one and the app levels", () => {
    const row = capabilityRow({
      id: "b", name: "Scout", mcpServers: ["notes", "mail"], outbound: { policy: "allow" }, confidential: true,
      toolScope: { allow: ["native:read", "mcp:notes:search"], deny: ["mcp:mail:*"] },
      connectorScopes: { apps: { gmail: "read", slack: "write" } }, toolsOff: ["web"],
    }, servers);
    expect(row.servers).toEqual({ notes: "read", mail: "blocked", old: "blocked" });
    expect(row.apps).toEqual({ gmail: "read", slack: "allowed" });
    expect(row).toMatchObject({ sends: "allow", nativeLimited: true, toolsOff: 1, confidential: true });
  });

  it("blocks a server left out of an allow list that names other servers' tools", () => {
    expect(capabilityRow({ id: "b", name: "x", toolScope: { allow: ["native:*", "mcp:notes:*"] } }, servers).servers)
      .toEqual({ notes: "allowed", mail: "blocked", old: "blocked" });
  });
});
