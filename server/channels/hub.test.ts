import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { MailMessage } from "../sign-in-mail.ts";
import { CHANNELS_FILE, ChannelsHub } from "./hub.ts";

const hubs: ChannelsHub[] = [];
afterEach(() => {
  for (const hub of hubs.splice(0)) hub.close();
});

function fixture(env: NodeJS.ProcessEnv = {}, failMail = false) {
  const dataDir = mkdtempSync(join(tmpdir(), "channels-"));
  const mails: { provider: string; message: MailMessage }[] = [];
  const notices: { title: string; body: string }[] = [];
  const make = () => {
    const hub = new ChannelsHub({
      dataDir, env, log: () => {},
      pushNotice: (notice) => notices.push({ title: notice.title, body: notice.body }),
      transport: (provider) => ({
        async sendMail(message) {
          if (failMail) throw new Error("mailbox full");
          mails.push({ provider, message });
        },
      }),
    });
    hubs.push(hub);
    return hub;
  };
  return { dataDir, mails, notices, make, hub: make() };
}

const bot = { botId: "bot_1", botName: "Scout", threadId: "th_1" };

describe("ChannelsHub settings", () => {
  it("seals credentials, never shows them again, and keeps the file for its owner only", () => {
    const f = fixture();
    const state = f.hub.update({ email: { provider: "resend", resendKey: "re_secret_key", from: "ArkenBot <a@b.test>" }, ownerEmail: "Me@Example.com" });
    expect(state.email).toMatchObject({ provider: "resend", hasResendKey: true, hasSmtpUrl: false, ready: true, from: "ArkenBot <a@b.test>" });
    expect(state.ownerEmail).toBe("me@example.com");
    expect(JSON.stringify(state)).not.toContain("re_secret_key");
    expect(readFileSync(join(f.dataDir, CHANNELS_FILE), "utf8")).not.toContain("re_secret_key");
    if (process.platform !== "win32") expect(statSync(join(f.dataDir, CHANNELS_FILE)).mode & 0o777).toBe(0o600);
    expect(f.make().state().email.hasResendKey).toBe(true);
  });

  it("keeps a saved key when the form sends it back empty, and refuses a bad SMTP address or sender", () => {
    const f = fixture();
    f.hub.update({ email: { provider: "resend", resendKey: "re_1", from: "a@b.test" } });
    expect(f.hub.update({ email: { resendKey: "" } }).email.hasResendKey).toBe(true);
    expect(() => f.hub.update({ email: { smtpUrl: "https://nope" } })).toThrow("smtps:// or smtp://");
    expect(() => f.hub.update({ email: { from: "no address" } })).toThrow("sender");
    expect(() => f.hub.update({ ownerEmail: "not-an-email" })).toThrow("not an email address");
  });

  it("borrows the sign-in code sender until a channel sender of its own is saved", () => {
    const f = fixture({ OMB_SIGNIN_RESEND_KEY: "re_env", OMB_SIGNIN_MAIL_FROM: "codes@b.test" });
    expect(f.hub.state().email).toMatchObject({ provider: "inherit", inheritsFrom: "resend", ready: true });
    expect(fixture().hub.state().email).toMatchObject({ inheritsFrom: null, ready: false });
  });
});

describe("notify", () => {
  it("goes to the app by default, and also by email when the defaults say so", async () => {
    const f = fixture({ OMB_SIGNIN_RESEND_KEY: "re_env", OMB_SIGNIN_MAIL_FROM: "codes@b.test" });
    expect(await f.hub.notify(bot, { message: "Report ready" })).toBe("Notice sent: in the app.");
    expect(f.notices).toEqual([{ title: "Scout", body: "Report ready" }]);
    f.hub.update({ defaults: ["push", "email"] });
    expect(await f.hub.notify(bot, { message: "x" })).toContain("not by email: the person has no email");
    f.hub.update({ ownerEmail: "me@example.com" });
    expect(await f.hub.notify(bot, { message: "Done", title: "Weekly report" })).toBe("Notice sent: in the app; by email.");
    expect(f.mails.at(-1)).toEqual({ provider: "resend", message: { from: "codes@b.test", to: "me@example.com", subject: "Weekly report", text: "Done" } });
  });

  it("takes the bot's channel choice only when the person lets bots choose", async () => {
    const f = fixture({ OMB_SIGNIN_RESEND_KEY: "re_env", OMB_SIGNIN_MAIL_FROM: "codes@b.test" });
    f.hub.update({ ownerEmail: "me@example.com" });
    await f.hub.notify(bot, { message: "a", channels: ["email"] });
    expect(f.mails).toHaveLength(0);
    f.hub.update({ botsChoose: true });
    expect(await f.hub.notify(bot, { message: "b", channels: ["email"] })).toBe("Notice sent: by email.");
    expect(f.notices).toHaveLength(1);
  });

  it("logs what went out and what failed", async () => {
    const f = fixture({ OMB_SIGNIN_SMTP_URL: "smtp://localhost:25", OMB_SIGNIN_SMTP_FROM: "a@b.test" }, true);
    f.hub.update({ ownerEmail: "me@example.com", defaults: ["email"] });
    expect(await f.hub.notify(bot, { message: "Hello" })).toBe("Notice sent: not by email (mailbox full).");
    expect(f.hub.logEntries()).toMatchObject([{ channel: "email", recipient: "me@example.com", status: "failed", detail: "mailbox full", botName: "Scout" }]);
  });
});

describe("send", () => {
  it("sends at once to a contact bots may message freely, and holds anything else for approval", async () => {
    const f = fixture({ OMB_SIGNIN_RESEND_KEY: "re_env", OMB_SIGNIN_MAIL_FROM: "codes@b.test" });
    f.hub.saveContact({ name: "Ana", email: "ana@example.com", sendFreely: true });
    const bruno = f.hub.saveContact({ name: "Bruno", email: "bruno@example.com" });
    expect(await f.hub.send(bot, { to: "ana", message: "Hi Ana", subject: "Hello" })).toBe("Sent to Ana by email.");
    expect(f.mails.at(-1)?.message).toMatchObject({ to: "ana@example.com", subject: "Hello", text: "Hi Ana" });
    expect(await f.hub.send(bot, { to: "bruno@example.com", message: "Hi Bruno" })).toContain("Waiting for the person's approval");
    expect(f.mails).toHaveLength(1);
    expect(f.notices.at(-1)?.title).toBe("Scout wants to message Bruno");
    const [pending] = f.hub.state().pending;
    expect(pending).toMatchObject({ contactId: bruno.id, message: "Hi Bruno", botName: "Scout" });
    expect(f.make().state().pending).toHaveLength(1);
    await f.hub.decide(pending!.id, true);
    expect(f.mails.at(-1)?.message).toMatchObject({ to: "bruno@example.com", subject: "A message from Scout", text: "Hi Bruno" });
    expect(f.hub.state().pending).toEqual([]);
    expect(f.hub.logEntries().map((entry) => entry.status)).toEqual(["sent", "pending", "sent"]);
  });

  it("drops a rejected send, and keeps a send whose delivery failed waiting", async () => {
    const ok = fixture({ OMB_SIGNIN_RESEND_KEY: "re_env", OMB_SIGNIN_MAIL_FROM: "codes@b.test" });
    ok.hub.saveContact({ name: "Bruno", email: "bruno@example.com" });
    await ok.hub.send(bot, { to: "Bruno", message: "x" });
    await ok.hub.decide(ok.hub.state().pending[0]!.id, false);
    expect(ok.mails).toEqual([]);
    expect(ok.hub.logEntries()[0]!.status).toBe("rejected");

    const failing = fixture({ OMB_SIGNIN_RESEND_KEY: "re_env", OMB_SIGNIN_MAIL_FROM: "codes@b.test" }, true);
    failing.hub.saveContact({ name: "Bruno", email: "bruno@example.com" });
    await failing.hub.send(bot, { to: "Bruno", message: "x" });
    await expect(failing.hub.decide(failing.hub.state().pending[0]!.id, true)).rejects.toThrow("mailbox full");
    expect(failing.hub.state().pending).toHaveLength(1);
  });

  it("refuses an unknown contact by naming the ones there are, and a contact with no address", async () => {
    const f = fixture({ OMB_SIGNIN_RESEND_KEY: "re_env", OMB_SIGNIN_MAIL_FROM: "codes@b.test" });
    f.hub.saveContact({ name: "Ana", email: "ana@example.com" });
    f.hub.saveContact({ name: "Carla" });
    await expect(f.hub.send(bot, { to: "Zé", message: "x" })).rejects.toThrow("Contacts: Ana, Carla");
    await expect(f.hub.send(bot, { to: "Carla", message: "x" })).rejects.toThrow("no address");
    await expect(fixture().hub.send(bot, { to: "x", message: "x" })).rejects.toThrow("none yet");
  });

  it("keeps contact names and emails unique, and removes a contact's waiting sends with it", async () => {
    const f = fixture({ OMB_SIGNIN_RESEND_KEY: "re_env", OMB_SIGNIN_MAIL_FROM: "codes@b.test" });
    const ana = f.hub.saveContact({ name: "Ana", email: "ana@example.com" });
    expect(() => f.hub.saveContact({ name: "ana" })).toThrow("that name");
    expect(() => f.hub.saveContact({ name: "Other", email: "ANA@example.com" })).toThrow("that email");
    expect(f.hub.saveContact({ id: ana.id, name: "Ana Lima", email: "ana@example.com", canCommand: true }).canCommand).toBe(true);
    await f.hub.send(bot, { to: "Ana Lima", message: "x" });
    expect(f.hub.removeContact(ana.id)).toBe(true);
    expect(f.hub.state().pending).toEqual([]);
  });
});
