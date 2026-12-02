import { createDecipheriv, createECDH, createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { webPushEndpoint } from "../shared/web-push.ts";
import { MAX_WEB_PUSH_SUBSCRIPTIONS, WEB_PUSH_COALESCE_MS, WEB_PUSH_FILE, WebPush, webPushSubscribeSchema } from "./web-push.ts";

const hmac = (key: Uint8Array, data: Uint8Array) => createHmac("sha256", key).update(data).digest();

function browser(endpoint = "https://fcm.googleapis.com/fcm/send/abc") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = Buffer.alloc(16, 9);
  const body = { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") }, finished: true, reports: true };
  const open = (sealedBody: Buffer) => {
    const salt = sealedBody.subarray(0, 16);
    const asPublic = sealedBody.subarray(21, 21 + sealedBody[20]!);
    const sealed = sealedBody.subarray(21 + sealedBody[20]!);
    const prkKey = hmac(auth, ecdh.computeSecret(asPublic));
    const prk = hmac(salt, hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic, Buffer.from([1])])));
    const decipher = createDecipheriv("aes-128-gcm", hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12));
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    const padded = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
    return JSON.parse(padded.subarray(0, padded.length - 1).toString("utf8"));
  };
  return { body, open };
}

function fixture(options: { status?: number; live?: string[] } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "web-push-"));
  const calls: { url: string; headers: Record<string, string>; body: Buffer }[] = [];
  const logs: string[] = [];
  let now = 1_800_000_000_000;
  const live = new Set(options.live ?? []);
  const make = () => new WebPush({
    dataDir,
    live: (key) => live.has(key),
    subject: () => "https://arken.example",
    now: () => now,
    log: (line) => logs.push(line),
    fetchImpl: (async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), headers: init.headers as Record<string, string>, body: Buffer.from(init.body as Uint8Array) });
      return new Response(null, { status: options.status ?? 201 });
    }) as unknown as typeof fetch,
  });
  return { dataDir, calls, logs, live, make, push: make(), advance: (ms: number) => { now += ms; } };
}

const notice = (over: Record<string, unknown> = {}) => ({ kind: "approval", botId: "bot_1", botName: "Scout", threadId: "th_1", title: "Scout needs approval", body: "Run **deploy**?", ...over });
const everyone = () => true;

describe("WebPush", () => {
  it("makes one key pair, keeps it across restarts, and stores the file for its owner only", () => {
    const f = fixture();
    const { publicKey } = f.push.answer("session:a");
    expect(Buffer.from(publicKey, "base64url")).toHaveLength(65);
    expect(f.push.answer("session:b")).toEqual({ publicKey, endpoint: null });
    expect(f.make().answer("session:a").publicKey).toBe(publicKey);
    if (process.platform !== "win32") expect(statSync(join(f.dataDir, WEB_PUSH_FILE)).mode & 0o777).toBe(0o600);
  });

  it("sends a subscribed browser the notification, readable by that browser alone, with a VAPID header for its push service", async () => {
    const f = fixture();
    const chrome = browser();
    expect(f.push.subscribe("session:a", chrome.body).endpoint).toBe(chrome.body.endpoint);
    f.push.offer(notice(), everyone);
    await f.push.flush();
    expect(f.calls).toHaveLength(1);
    const call = f.calls[0]!;
    expect(call.url).toBe(chrome.body.endpoint);
    expect(call.headers).toMatchObject({ "content-encoding": "aes128gcm", ttl: "600", urgency: "high" });
    expect(call.headers.authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    expect(JSON.parse(Buffer.from(call.headers.authorization!.split(".")[1]!, "base64url").toString())).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "https://arken.example" });
    expect(call.headers.topic).toMatch(/^[\w-]{32}$/);
    expect(chrome.open(call.body)).toEqual({ title: "Scout needs approval", body: "Run deploy?", tag: "openarkenbot:bot_1", botId: "bot_1", threadId: "th_1" });
    expect(call.body.includes(Buffer.from("Scout"))).toBe(false);
  });

  it("leaves a browser alone while its page is open, when the frame is not for it, and for a repeat inside the window", async () => {
    const f = fixture({ live: ["session:open"] });
    f.push.subscribe("session:open", browser("https://fcm.googleapis.com/fcm/send/open").body);
    f.push.subscribe("session:other", browser("https://fcm.googleapis.com/fcm/send/other").body);
    f.push.subscribe("session:closed", browser("https://fcm.googleapis.com/fcm/send/closed").body);
    f.push.offer(notice(), (key) => key !== "session:other");
    f.push.offer(notice(), everyone);
    await f.push.flush();
    expect(f.calls.map((call) => call.url)).toEqual(["https://fcm.googleapis.com/fcm/send/closed", "https://fcm.googleapis.com/fcm/send/other"]);
    f.advance(WEB_PUSH_COALESCE_MS);
    f.live.delete("session:open");
    f.push.offer(notice(), everyone);
    await f.push.flush();
    expect(f.calls).toHaveLength(5);
  });

  it("honours the browser's own switches for finished replies and routine reports, at normal urgency", async () => {
    const f = fixture();
    const quiet = browser();
    f.push.subscribe("session:a", { ...quiet.body, finished: false, reports: true });
    f.push.offer(notice({ kind: "done" }), everyone);
    f.push.offer(notice({ kind: "done", routine: true, threadId: "th_2" }), everyone);
    await f.push.flush();
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.headers.urgency).toBe("normal");
    expect(quiet.open(f.calls[0]!.body).threadId).toBe("th_2");
  });

  it("forgets a subscription the push service says is gone, and keeps one after a passing error", async () => {
    const gone = fixture({ status: 410 });
    gone.push.subscribe("session:a", browser().body);
    gone.push.offer(notice(), everyone);
    await gone.push.flush();
    expect(gone.push.count()).toBe(0);
    expect(gone.make().count()).toBe(0);

    const busy = fixture({ status: 503 });
    busy.push.subscribe("session:a", browser().body);
    busy.push.offer(notice(), everyone);
    await busy.push.flush();
    expect(busy.push.count()).toBe(1);
    expect(busy.logs).toEqual(["[web-push] fcm.googleapis.com answered 503"]);
  });

  it("keeps one subscription for a session and one session for a browser, and drops it when the session ends", () => {
    const f = fixture();
    const first = browser("https://fcm.googleapis.com/fcm/send/one");
    f.push.subscribe("session:a", first.body);
    f.push.subscribe("session:a", browser("https://fcm.googleapis.com/fcm/send/two").body);
    expect(f.push.count()).toBe(1);
    f.push.subscribe("session:b", browser("https://fcm.googleapis.com/fcm/send/two").body);
    expect(f.push.answer("session:a").endpoint).toBeNull();
    expect(f.push.answer("session:b").endpoint).toBe("https://fcm.googleapis.com/fcm/send/two");
    f.push.forget("session:b");
    expect(f.make().count()).toBe(0);
    expect(() => f.push.subscribe("companion:x", first.body)).toThrow("invalid web push session");
  });

  it("refuses one browser more than its limit", () => {
    const f = fixture();
    for (let index = 0; index < MAX_WEB_PUSH_SUBSCRIPTIONS; index += 1) f.push.subscribe(`session:${index}`, browser(`https://fcm.googleapis.com/fcm/send/${index}`).body);
    expect(() => f.push.subscribe("session:more", browser("https://fcm.googleapis.com/fcm/send/more").body)).toThrow(/already alerts 50 browsers/);
  });

  it("starts empty from a file it cannot read, and says so", () => {
    const f = fixture();
    writeFileSync(join(f.dataDir, WEB_PUSH_FILE), JSON.stringify({ version: 1, vapid: { publicKey: "x", privateKey: "y" }, subscriptions: [] }));
    expect(f.make().count()).toBe(0);
    expect(f.logs).toEqual(["[web-push] the saved browser subscriptions could not be read; browsers subscribe again from Settings"]);
    expect(JSON.parse(readFileSync(join(f.dataDir, WEB_PUSH_FILE), "utf8")).vapid.publicKey).toBe("x");
  });
});

describe("web push endpoints", () => {
  it("accepts the browsers' push services over https and nothing else", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"]) {
      expect(webPushEndpoint(ok)?.href, ok).toBe(ok);
    }
    for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://user@fcm.googleapis.com/x", "https://127.0.0.1/x", "https://fcm.googleapis.com.evil.example/x", "https://evil.example/fcm.googleapis.com", "https://push.apple.com.evil.example/x", "not a url"]) {
      expect(webPushEndpoint(bad), bad).toBeNull();
    }
  });

  it("validates a subscription's shape before it is stored", () => {
    const good = browser().body;
    expect(webPushSubscribeSchema.safeParse(good).success).toBe(true);
    expect(webPushSubscribeSchema.safeParse({ ...good, endpoint: "https://evil.example/x" }).success).toBe(false);
    expect(webPushSubscribeSchema.safeParse({ ...good, keys: { ...good.keys, auth: "AAAA" } }).success).toBe(false);
    expect(webPushSubscribeSchema.safeParse({ ...good, extra: 1 }).success).toBe(false);
  });
});
