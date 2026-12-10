import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";

import { encryptWebPush, generateVapidKeys, validVapidKeys, vapidAuthorization, WEB_PUSH_MAX_PLAINTEXT } from "./web-push-crypto.ts";

const b64u = (text: string) => Buffer.from(text, "base64url");
const hmac = (key: Uint8Array, data: Uint8Array) => createHmac("sha256", key).update(data).digest();

/** What a browser does with the body: RFC 8291 section 3.4, with its own private key. */
function decryptAsBrowser(body: Buffer, uaPrivate: Buffer, authSecret: Buffer): string {
  const salt = body.subarray(0, 16);
  const idLength = body[20]!;
  const asPublic = body.subarray(21, 21 + idLength);
  const sealed = body.subarray(21 + idLength);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivate);
  const prkKey = hmac(authSecret, ecdh.computeSecret(asPublic));
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const decipher = createDecipheriv("aes-128-gcm", hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12));
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const padded = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  expect(padded[padded.length - 1]).toBe(2);
  return padded.subarray(0, padded.length - 1).toString("utf8");
}

describe("encryptWebPush", () => {
  // RFC 8291, appendix A.
  const vector = {
    plaintext: "When I grow up, I want to be a watermelon",
    asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
    uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
    uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    salt: "DGv6ra1nlYgDCS1FRnbzlw",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
    body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  };

  it("produces the RFC 8291 example message byte for byte", () => {
    const body = encryptWebPush(Buffer.from(vector.plaintext), { p256dh: vector.uaPublic, auth: vector.auth }, { privateKey: b64u(vector.asPrivate), salt: b64u(vector.salt) });
    expect(body.toString("base64url")).toBe(vector.body);
  });

  it("uses a fresh key and salt for each message, and the browser's key opens it", () => {
    const browser = createECDH("prime256v1");
    browser.generateKeys();
    const recipient = { p256dh: browser.getPublicKey().toString("base64url"), auth: Buffer.alloc(16, 7).toString("base64url") };
    const first = encryptWebPush(Buffer.from("olá, Arken"), recipient);
    const second = encryptWebPush(Buffer.from("olá, Arken"), recipient);
    expect(first.equals(second)).toBe(false);
    expect(decryptAsBrowser(first, browser.getPrivateKey(), Buffer.alloc(16, 7))).toBe("olá, Arken");
  });

  it("refuses a payload over one record and keys of the wrong shape", () => {
    const recipient = { p256dh: vector.uaPublic, auth: vector.auth };
    expect(() => encryptWebPush(Buffer.alloc(WEB_PUSH_MAX_PLAINTEXT + 1), recipient)).toThrow("too long");
    expect(encryptWebPush(Buffer.alloc(WEB_PUSH_MAX_PLAINTEXT), recipient).length).toBe(16 + 4 + 1 + 65 + 4096);
    expect(() => encryptWebPush(Buffer.from("x"), { p256dh: vector.uaPublic, auth: "AAAA" })).toThrow("invalid web push subscription keys");
    expect(() => encryptWebPush(Buffer.from("x"), { p256dh: "AAAA", auth: vector.auth })).toThrow("invalid web push subscription keys");
  });
});

describe("VAPID", () => {
  it("makes a key pair whose public half matches its private half", () => {
    const keys = generateVapidKeys();
    expect(b64u(keys.publicKey)).toHaveLength(65);
    expect(validVapidKeys(keys)).toBe(true);
    expect(validVapidKeys({ ...keys, publicKey: generateVapidKeys().publicKey })).toBe(false);
    expect(validVapidKeys({ publicKey: "x", privateKey: "" })).toBe(false);
  });

  it("signs the push service's origin, a 12-hour expiry and the contact with ES256", () => {
    const keys = generateVapidKeys();
    const now = 1_800_000_000_000;
    const header = vapidAuthorization("https://fcm.googleapis.com", "https://arken.example", keys, now);
    const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header)!;
    expect(match[4]).toBe(keys.publicKey);
    expect(JSON.parse(b64u(match[1]!).toString())).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(b64u(match[2]!).toString())).toEqual({ aud: "https://fcm.googleapis.com", exp: now / 1000 + 12 * 60 * 60, sub: "https://arken.example" });
    const point = b64u(keys.publicKey);
    const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(`${match[1]}.${match[2]}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, b64u(match[3]!))).toBe(true);
  });
});
