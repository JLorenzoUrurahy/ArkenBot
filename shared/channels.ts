/** The channels hub: where bots reach the person and their contacts, and how. */
export const CHANNELS_ROUTE = "/api/channels";
export const CHANNELS_SETTINGS_ROUTE = "/api/channels/settings";
export const CHANNELS_CONTACTS_ROUTE = "/api/channels/contacts";
export const CHANNELS_LOG_ROUTE = "/api/channels/log";
export const CHANNELS_PENDING_ROUTE = "/api/channels/pending";
export const CHANNELS_TEST_ROUTE = "/api/channels/test";
export const CHANNELS_NOTIFY_INTERNAL = "/api/internal/channels/notify";
export const CHANNELS_SEND_INTERNAL = "/api/internal/channels/send";

/** "push": the app's own notification, in the open app and as a closed-app alert where one is on. */
export const CHANNEL_IDS = ["push", "email"] as const;
export type ChannelId = (typeof CHANNEL_IDS)[number];

export type EmailProvider = "inherit" | "resend" | "smtp";

export interface ChannelContact {
  id: string;
  name: string;
  email: string | null;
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
  ownerEmail: string | null;
  defaults: ChannelId[];
  botsChoose: boolean;
  contacts: ChannelContact[];
  pending: PendingSend[];
}

export interface ChannelSettingsPatch {
  email?: { provider?: EmailProvider; resendKey?: string; smtpUrl?: string; from?: string | null };
  ownerEmail?: string | null;
  defaults?: ChannelId[];
  botsChoose?: boolean;
}
