// Web Push message encryption (RFC 8291, aes128gcm of RFC 8188) and the VAPID header a push service asks for
// (RFC 8292). Only the browser that made the subscription can read what encryptWebPush returns: the push service
// relays ciphertext.
import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";

export interface VapidKeys {
  /** The P-256 public key, uncompressed, base64url: what a page passes as `applicationServerKey`. */
  publicKey: string;
  /** The P-256 private scalar, base64url. */
  privateKey: string;
}

const RECORD_SIZE = 4096;
/** One record: the size above less the 16-byte tag and the padding delimiter. */
export const WEB_PUSH_MAX_PLAINTEXT = RECORD_SIZE - 16 - 1;
const VAPID_LIFETIME_S = 12 * 60 * 60;

const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const fromB64u = (text: string) => Buffer.from(text, "base64url");
const hmac = (key: Uint8Array, data: Uint8Array) => createHmac("sha256", key).update(data).digest();

export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

export function validVapidKeys(keys: VapidKeys): boolean {
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(fromB64u(keys.privateKey));
    return b64u(ecdh.getPublicKey()) === keys.publicKey;
  } catch {
    return false;
  }
}

/** The `Authorization` value for one push service origin (`audience`). `subject` is a contact, mailto: or https:. */
export function vapidAuthorization(audience: string, subject: string, keys: VapidKeys, nowMs: number): string {
  const publicKey = fromB64u(keys.publicKey);
  const key = createPrivateKey({
    format: "jwk",
    key: { kty: "EC", crv: "P-256", d: keys.privateKey, x: b64u(publicKey.subarray(1, 33)), y: b64u(publicKey.subarray(33, 65)) },
  });
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud: audience, exp: Math.floor(nowMs / 1000) + VAPID_LIFETIME_S, sub: subject })));
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${keys.publicKey}`;
}

export interface WebPushRecipient {
  /** The subscription's `p256dh` key, base64url. */
  p256dh: string;
  /** The subscription's `auth` secret, base64url. */
  auth: string;
}

/** The request body for `Content-Encoding: aes128gcm`. `fixed` pins the per-message key and salt, for test vectors. */
export function encryptWebPush(plaintext: Uint8Array, recipient: WebPushRecipient, fixed?: { privateKey: Uint8Array; salt: Uint8Array }): Buffer {
  if (plaintext.length > WEB_PUSH_MAX_PLAINTEXT) throw new Error("web push payload is too long for one record");
  const uaPublic = fromB64u(recipient.p256dh);
  const authSecret = fromB64u(recipient.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length !== 16) throw new Error("invalid web push subscription keys");
  const ecdh = createECDH("prime256v1");
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const salt = fixed ? Buffer.from(fixed.salt) : randomBytes(16);

  const prkKey = hmac(authSecret, ecdh.computeSecret(uaPublic));
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const contentKey = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);

  const cipher = createCipheriv("aes-128-gcm", contentKey, nonce);
  const sealed = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, recordSize, Buffer.from([asPublic.length]), asPublic, sealed]);
}
