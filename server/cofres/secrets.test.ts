import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CofreSecrets, SECRETS_FILE } from "./secrets.ts";

const cheap = { N: 1 << 10, r: 8, p: 1 };
const fixture = () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cofre-secrets-"));
  return { dataDir, vault: new CofreSecrets({ dataDir, scrypt: cheap }) };
};

describe("the Cofre Secrets", () => {
  it("seals items under the password, never storing it or the content", async () => {
    const { dataDir, vault } = fixture();
    const recovery = await vault.setUp("correct horse battery");
    expect(recovery).toMatch(/^([A-Z0-9]{4}-){9}[A-Z0-9]{4}$/);
    const item = vault.saveItem({ name: "Banco", kind: "login", username: "ana", secret: "s3nh4-do-banco" });
    const file = readFileSync(join(dataDir, SECRETS_FILE), "utf8");
    for (const leaked of ["correct horse battery", "s3nh4-do-banco", "ana", recovery]) expect(file).not.toContain(leaked);
    vault.lock();
    expect(() => vault.reveal(item.id, "you")).toThrow("locked");
    await expect(vault.unlock("wrong password!")).rejects.toThrow("not right");
    await vault.unlock("correct horse battery");
    expect(vault.reveal(item.id, "Scout")).toEqual({ username: "ana", secret: "s3nh4-do-banco" });
    expect(vault.log().map((one) => one.action).slice(0, 4)).toEqual(["reveal", "unlock", "wrong-password", "lock"]);
  });

  it("opens again after a restart, and the recovery key sets a new password", async () => {
    const { dataDir, vault } = fixture();
    const recovery = await vault.setUp("first password 1");
    const item = vault.saveItem({ name: "Wi-Fi", kind: "note", secret: "casa123" });
    vault.close();
    const again = new CofreSecrets({ dataDir });
    expect(again.state()).toMatchObject({ set: true, open: false, items: [{ name: "Wi-Fi", kind: "note" }] });
    await expect(again.recover("AAAA-BBBB", "second password 2")).rejects.toThrow("not right");
    const next = await again.recover(recovery.toLowerCase().replace(/-/g, " "), "second password 2");
    expect(next).not.toBe(recovery);
    again.lock();
    await expect(again.unlock("first password 1")).rejects.toThrow("not right");
    await again.unlock("second password 2");
    expect(again.reveal(item.id, "you").secret).toBe("casa123");
    again.close();
  });

  it("asks for a long password, unique names and a known lock time", async () => {
    const { vault } = fixture();
    await expect(vault.setUp("short")).rejects.toThrow("at least 10");
    await vault.setUp("long enough password");
    vault.saveItem({ name: "Gmail", secret: "x" });
    expect(() => vault.saveItem({ name: "gmail", secret: "y" })).toThrow("already called");
    expect(() => vault.setLockMinutes(7)).toThrow("Lock after");
    expect(vault.setLockMinutes(5).lockMinutes).toBe(5);
    vault.close();
  });
});
