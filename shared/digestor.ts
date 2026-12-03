/** The Digestor: the main bot's habit of filing what the person sends it and sending a summary on a schedule. */
export const DIGESTOR_ROUTE = "/api/cofres/digestor";
export const DIGESTOR_INTERNAL = "/api/internal/cofres/digest";

export const DIGESTOR_SOURCES = ["email", "calendar", "cofres", "notices"] as const;
export type DigestorSource = (typeof DIGESTOR_SOURCES)[number];

export interface DigestorSettings {
  enabled: boolean;
  /** "weekly" runs on `weekday` (0 = Sunday). */
  frequency: "daily" | "weekdays" | "weekly";
  weekday: number;
  /** "HH:MM" in `timeZone`. */
  at: string;
  /** No message reaches the person's channels from `quietFrom` until `quietTo`; equal times mean no quiet hours. */
  quietFrom: string;
  quietTo: string;
  /** Messages the Digestor may send the person in one day, the summary included. */
  dailyLimit: number;
  sources: Record<DigestorSource, boolean>;
  /** An IANA zone, like America/Sao_Paulo. */
  timeZone: string;
}

export interface DigestorState {
  settings: DigestorSettings;
  /** The day (YYYY-MM-DD in the settings' zone) of the last summary, or null. */
  lastRun: string | null;
  sentToday: number;
}

export const DEFAULT_DIGESTOR: DigestorSettings = {
  enabled: false, frequency: "daily", weekday: 1, at: "08:00", quietFrom: "22:00", quietTo: "07:00", dailyLimit: 6,
  sources: { email: true, calendar: true, cofres: true, notices: true }, timeZone: "UTC",
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const zoneOk = (zone: unknown): zone is string => {
  if (typeof zone !== "string" || !zone) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; }
};

/** Whatever was stored or sent, as complete settings; anything not understood keeps `base`'s value. */
export function digestorSettingsOf(value: unknown, base: DigestorSettings = DEFAULT_DIGESTOR): DigestorSettings {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const time = (key: "at" | "quietFrom" | "quietTo") => (typeof raw[key] === "string" && TIME.test(raw[key]) ? raw[key] : base[key]);
  const sources = (raw.sources && typeof raw.sources === "object" ? raw.sources : {}) as Record<string, unknown>;
  const limit = Number(raw.dailyLimit);
  const weekday = Number(raw.weekday);
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : base.enabled,
    frequency: raw.frequency === "daily" || raw.frequency === "weekdays" || raw.frequency === "weekly" ? raw.frequency : base.frequency,
    weekday: Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 ? weekday : base.weekday,
    at: time("at"), quietFrom: time("quietFrom"), quietTo: time("quietTo"),
    dailyLimit: Number.isInteger(limit) && limit >= 1 && limit <= 50 ? limit : base.dailyLimit,
    sources: Object.fromEntries(DIGESTOR_SOURCES.map((one) => [one, typeof sources[one] === "boolean" ? sources[one] : base.sources[one]])) as Record<DigestorSource, boolean>,
    timeZone: zoneOk(raw.timeZone) ? raw.timeZone : base.timeZone,
  };
}
