import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { scrubHeldSecrets } from "../../shared/redact.ts";
import { OutboundRequestService } from "../outbound-requests.ts";
import { SecretsService, type SecretCard } from "./secrets-service.ts";

const services: SecretsService[] = [];
afterEach(() => { for (const one of services.splice(0)) one.close(); });

function fixture(holdMs = 5_000) {
  const outboundRequests = new OutboundRequestService();
  const cards: SecretCard[] = [];
  const closed: string[] = [];
  const service = new SecretsService({
    dataDir: mkdtempSync(join(tmpdir(), "secrets-service-")), outboundRequests, holdMs, scrypt: { N: 1 << 10, r: 8, p: 1 },
    showCard: ({ card }) => (cards.push(card), `m${cards.length}`), closeCard: (_thread, id) => void closed.push(id), botName: () => "Scout",
    lines: { title: () => "Use?", subtitle: (bot, item, reason) => `${bot}: ${item} for ${reason}` },
  });
  services.push(service);
  const call = (input: Record<string, unknown>) => service["tool"](input, "bot-1", "thread-1") as Promise<string>;
  const answer = async (behavior: "allow" | "deny") => {
    while (!cards.length) await new Promise((resolve) => setTimeout(resolve, 5));
    outboundRequests.resolve({ threadId: "thread-1", requestId: cards.at(-1)!.requestId, behavior });
  };
  return { service, cards, closed, call, answer };
}

describe("bots and the Cofre Secrets", () => {
  it("gives an item only after the person's Allow, and masks it everywhere after", async () => {
    const f = fixture();
    await f.service.vault.setUp("a long password");
    f.service.vault.saveItem({ name: "Banco", secret: "Senha#Do#Banco42", username: "ana" });
    expect(await f.call({ action: "list" })).toBe("- Banco (login)");
    const asked = f.call({ action: "use", item: "banco", reason: "pay the electricity bill" });
    await f.answer("allow");
    const text = await asked;
    expect(f.cards[0]!.subtitle).toBe("Scout: Banco for pay the electricity bill");
    expect(text).toContain("Senha#Do#Banco42");
    expect(scrubHeldSecrets("the password is Senha#Do#Banco42.")).toBe("the password is ••••••.");
    expect(f.service.vault.log().map((one) => one.action).slice(0, 3)).toEqual(["reveal", "approved", "asked"]);
  });

  it("gives nothing when the person declines, or after a locked vault stays locked", async () => {
    const f = fixture(50);
    await f.service.vault.setUp("a long password");
    f.service.vault.saveItem({ name: "Wi-Fi", kind: "note", secret: "rede-de-casa" });
    const declined = f.call({ action: "use", item: "Wi-Fi", reason: "join the network" });
    await f.answer("deny");
    expect(await declined).toContain("declined");
    const timedOut = await f.call({ action: "use", item: "Wi-Fi", reason: "join the network" });
    expect(timedOut).toContain("in time");
    expect(f.closed).toEqual(["m2"]);
    f.service.vault.lock();
    const locked = f.call({ action: "use", item: "Wi-Fi", reason: "join the network" });
    await f.answer("allow");
    expect(await locked).toContain("stayed locked");
    await expect(f.call({ action: "use", item: "Nope", reason: "x" })).rejects.toThrow("No item");
    await expect(f.call({ action: "use", item: "Wi-Fi" })).rejects.toThrow("reason");
  });
});
