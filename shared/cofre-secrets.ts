/** The Cofre Secrets: items sealed under the person's own password, which bots may use only with the person's yes each time. */
export const SECRETS_ROUTE = "/api/cofre-secrets";
export const SECRETS_SETUP_ROUTE = "/api/cofre-secrets/setup";
export const SECRETS_UNLOCK_ROUTE = "/api/cofre-secrets/unlock";
export const SECRETS_LOCK_ROUTE = "/api/cofre-secrets/lock";
export const SECRETS_RECOVER_ROUTE = "/api/cofre-secrets/recover";
export const SECRETS_PASSWORD_ROUTE = "/api/cofre-secrets/password";
export const SECRETS_SETTINGS_ROUTE = "/api/cofre-secrets/settings";
export const SECRETS_ITEMS_ROUTE = "/api/cofre-secrets/items";
export const SECRETS_LOG_ROUTE = "/api/cofre-secrets/log";
export const SECRETS_REQUESTS_ROUTE = "/api/cofre-secrets/requests";
export const SECRETS_INTERNAL = "/api/internal/cofre-secrets";

export type SecretKind = "login" | "card" | "note" | "key";

export interface SecretItem {
  id: string;
  name: string;
  kind: SecretKind;
  created: number;
  updated: number;
}

export interface SecretsState {
  /** A password has been set. */
  set: boolean;
  open: boolean;
  /** Minutes without use before it locks itself. */
  lockMinutes: number;
  items: SecretItem[];
}

export interface SecretAccess {
  at: number;
  /** "you", "Arken", or the bot's name. */
  who: string;
  action: "set-up" | "unlock" | "lock" | "auto-lock" | "wrong-password" | "wrong-recovery" | "recover" | "change-password"
    | "add" | "edit" | "remove" | "reveal" | "asked" | "approved" | "denied";
  item: string | null;
  detail: string | null;
}

/** A bot asking to use an item, waiting for the person. */
export interface SecretUseRequest {
  id: string;
  at: number;
  botId: string;
  botName: string;
  threadId: string;
  item: string;
  /** What the bot says it needs the item for. */
  reason: string;
}
