// Credentials kept at rest encrypted (AES-256-GCM) under a key in its own file, both readable by the server's user only.
// It keeps a copied settings file or a stray backup of it from holding the keys in plain text; anyone who can read the key
// file as well can read them, as the server itself must.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";

export const sealedSchema = z.object({ iv: z.string(), data: z.string(), tag: z.string() }).strict();
export type Sealed = z.infer<typeof sealedSchema>;

export class SecretBox {
  private key: Buffer | null = null;
  private readonly keyFile: string;

  constructor(keyFile: string) {
    this.keyFile = keyFile;
  }

  private secretKey(): Buffer {
    if (this.key) return this.key;
    try {
      const stored = Buffer.from(readFileSync(this.keyFile, "utf8").trim(), "base64");
      if (stored.length === 32) return (this.key = stored);
    } catch {
    }
    const made = randomBytes(32);
    mkdirSync(dirname(this.keyFile), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.keyFile, `${made.toString("base64")}\n`, { mode: 0o600 });
    return (this.key = made);
  }

  seal(text: string): Sealed {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.secretKey(), iv);
    const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return { iv: iv.toString("base64"), data: data.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
  }

  /** Null when the key file changed since it was sealed: the credential has to be entered again. */
  open(sealed: Sealed): string | null {
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.secretKey(), Buffer.from(sealed.iv, "base64"));
      decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
      return Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
}
