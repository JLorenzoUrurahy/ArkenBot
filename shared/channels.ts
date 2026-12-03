/** The channels hub: where bots reach the person and their contacts, and how. */
export const CHANNELS_ROUTE = "/api/channels";
export const CHANNELS_SETTINGS_ROUTE = "/api/channels/settings";
export const CHANNELS_CONTACTS_ROUTE = "/api/channels/contacts";
export const CHANNELS_LOG_ROUTE = "/api/channels/log";
export const CHANNELS_PENDING_ROUTE = "/api/channels/pending";
export const CHANNELS_TEST_ROUTE = "/api/channels/test";
export const CHANNELS_NOTIFY_INTERNAL = "/api/internal/channels/notify";
export const CHANNELS_SEND_INTERNAL = "/api/internal/channels/send";
export const CHANNELS_LINK_ROUTE = "/api/channels/link";
export const CHANNELS_WHATSAPP_CHECK_ROUTE = "/api/channels/whatsapp/check";
/** Where Evolution posts incoming WhatsApp messages; the secret that follows it is the only credential. */
export const WHATSAPP_HOOK_PREFIX = "/api/channels/whatsapp/hook/";

/** "push": the app's own notification, in the open app and as a closed-app alert where one is on. */
export const CHANNEL_IDS = ["push", "email", "telegram", "whatsapp"] as const;
export type ChannelId = (typeof CHANNEL_IDS)[number];

/** The channels that carry messages both ways, to a chat address a person links themself. */
export const CHAT_CHANNELS = ["telegram", "whatsapp"] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

export type EmailProvider = "inherit" | "resend" | "smtp";

export interface ChannelContact {
  id: string;
  name: string;
  email: string | null;
  /** The Telegram chat linked by the contact, or null. */
  telegram: string | null;
  /** The contact's WhatsApp number, digits only, or null. */
  whatsapp: string | null;
  /** May give the bots orders through a channel (read when channels carry messages in). */
  canCommand: boolean;
  /** Bots may send to this contact without asking first. */
  sendFreely: boolean;
}

export interface PendingSend {
  id: string;
  at: number;
  botId: string;
  botName: string;
  threadId: string;
  contactId: string;
  contactName: string;
  channel: ChannelId;
  subject: string | null;
  message: string;
}

export interface ChannelLogEntry {
  id: string;
  at: number;
  direction: "out" | "in";
  channel: ChannelId;
  recipient: string;
  botName: string | null;
  subject: string | null;
  preview: string;
  status: "sent" | "failed" | "pending" | "rejected";
  detail: string | null;
}

export interface ChannelsState {
  email: {
    provider: EmailProvider;
    from: string | null;
    hasResendKey: boolean;
    hasSmtpUrl: boolean;
    /** What "inherit" uses: the sign-in code sender of this server's settings file, if any. */
    inheritsFrom: "resend" | "smtp" | null;
    ready: boolean;
  };
  telegram: {
    hasToken: boolean;
    botUsername: string | null;
    /** The person's own Telegram chat is linked. */
    ownerLinked: boolean;
    /** The last error reading Telegram, or null while it works. */
    problem: string | null;
  };
  whatsapp: {
    serverUrl: string | null;
    instance: string | null;
    hasApiKey: boolean;
    /** Where the person connects the assistant's number in Evolution's manager. */
    managerUrl: string;
    /** The person's own WhatsApp number, digits only. */
    ownerNumber: string | null;
    /** Evolution's last word on the instance: "open" once a phone is connected. */
    connection: string | null;
    /** Evolution was told where to send incoming messages. */
    webhook: boolean;
    problem: string | null;
  };
  ownerEmail: string | null;
  defaults: ChannelId[];
  botsChoose: boolean;
  contacts: ChannelContact[];
  pending: PendingSend[];
}

/** A one-time link a person opens in Telegram to tie their chat to the person (contactId null) or a contact. */
export interface ChannelLink {
  url: string;
  expiresAt: number;
}

export interface ChannelSettingsPatch {
  email?: { provider?: EmailProvider; resendKey?: string; smtpUrl?: string; from?: string | null };
  ownerEmail?: string | null;
  defaults?: ChannelId[];
  botsChoose?: boolean;
  /** A BotFather token to save, or null to forget the token and every linked chat. */
  telegramToken?: string | null;
  /** Evolution API settings to save, or null to forget them. */
  whatsapp?: { serverUrl?: string; apiKey?: string; instance?: string; managerUrl?: string | null; ownerNumber?: string | null } | null;
}
