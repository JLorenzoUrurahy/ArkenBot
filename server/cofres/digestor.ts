import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_DIGESTOR, DIGESTOR_SOURCES, digestorSettingsOf, type DigestorSettings, type DigestorState } from "../../shared/digestor.ts";
import { writeFileAtomic } from "../atomic.ts";
import { CofresError } from "./files.ts";

export const DIGESTOR_FILE = "digestor.json";

export interface DigestorDeps {
  dataDir: string;
  /** Starts the main bot's summary turn; false when there is no main bot. */
  start(prompt: string): Promise<boolean>;
  /** Sends the person a message on their channels from the main bot; answers where it went. */
  notify(title: string, message: string): Promise<string>;
  isMain(botId: string): boolean;
  defaultTimeZone(): string;
  now?(): number;
}

interface Stored extends DigestorState {
  /** The day `sentToday` counts. */
  countDay: string | null;
}

/** The local wall clock in `timeZone`: the day as YYYY-MM-DD, minutes since midnight and the weekday (0 = Sunday). */
export function wallClock(at: number, timeZone: string): { day: string; minutes: number; weekday: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
  }).formatToParts(at).map((part) => [part.type, part.value]));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday!);
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday };
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function inQuietHours(settings: DigestorSettings, minutes: number): boolean {
  const from = minutesOf(settings.quietFrom);
  const to = minutesOf(settings.quietTo);
  if (from === to) return false;
  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

export class Digestor {
  private readonly deps: DigestorDeps;
  private readonly file: string;
  private stored: Stored;
  private running = false;

  constructor(deps: DigestorDeps) {
    this.deps = deps;
    this.file = join(deps.dataDir, DIGESTOR_FILE);
    this.stored = this.read();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private read(): Stored {
    const base = { ...DEFAULT_DIGESTOR, timeZone: this.deps.defaultTimeZone() };
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Stored>;
      return { settings: digestorSettingsOf(raw.settings, base), lastRun: raw.lastRun ?? null, sentToday: Number(raw.sentToday) || 0, countDay: raw.countDay ?? null };
    } catch {
      return { settings: base, lastRun: null, sentToday: 0, countDay: null };
    }
  }

  private save(): void {
    writeFileAtomic(this.file, JSON.stringify(this.stored), { mode: 0o600 });
  }

  private today(): { day: string; minutes: number; weekday: number } {
    const clock = wallClock(this.now(), this.stored.settings.timeZone);
    if (this.stored.countDay !== clock.day) Object.assign(this.stored, { countDay: clock.day, sentToday: 0 });
    return clock;
  }

  state(): DigestorState {
    this.today();
    const { settings, lastRun, sentToday } = this.stored;
    return { settings, lastRun, sentToday };
  }

  update(value: unknown): DigestorState {
    this.stored.settings = digestorSettingsOf(value, this.stored.settings);
    this.save();
    return this.state();
  }

  /** Starts the summary once its time has come on a day its frequency covers; true when it started one. */
  async tick(): Promise<boolean> {
    const { settings } = this.stored;
    if (!settings.enabled || this.running) return false;
    const clock = this.today();
    if (this.stored.lastRun === clock.day || clock.minutes < minutesOf(settings.at)) return false;
    if (settings.frequency === "weekdays" && (clock.weekday === 0 || clock.weekday === 6)) return false;
    if (settings.frequency === "weekly" && clock.weekday !== settings.weekday) return false;
    this.running = true;
    try {
      const started = await this.deps.start(this.prompt(clock.day));
      if (started) {
        this.stored.lastRun = clock.day;
        this.save();
      }
      return started;
    } finally {
      this.running = false;
    }
  }

  private prompt(day: string): string {
    const sources = DIGESTOR_SOURCES.filter((one) => this.stored.settings.sources[one]);
    return [
      `[Digestor · summary for ${day}]`,
      `Follow your digestor skill: make the person's summary from these sources: ${sources.join(", ") || "none"}.`,
      "Send it with the cofres tool, action digest; it keeps to the person's quiet hours and daily limit.",
    ].join("\n");
  }

  /** The main bot's message to the person's channels, inside quiet hours and the daily limit. */
  async send(botId: string, input: Record<string, unknown>): Promise<string> {
    if (!this.deps.isMain(botId)) throw new CofresError("Only the main bot sends the Digestor's messages.", 403);
    const message = typeof input.content === "string" ? input.content.trim() : "";
    if (!message) throw new CofresError("Put the message in content.", 400);
    const title = typeof input.path === "string" && input.path.trim() ? input.path.trim().slice(0, 120) : "Digestor";
    const { settings } = this.stored;
    const clock = this.today();
    if (inQuietHours(settings, clock.minutes)) throw new CofresError(`It is the person's quiet time until ${settings.quietTo}. Keep this for the next summary.`, 409);
    if (this.stored.sentToday >= settings.dailyLimit) throw new CofresError(`The Digestor already sent today's ${settings.dailyLimit} messages. Keep this for the next summary.`, 429);
    const where = await this.deps.notify(title, message.slice(0, 4_000));
    this.stored.sentToday++;
    this.save();
    return `${where} (${this.stored.sentToday} of ${settings.dailyLimit} today)`;
  }

  settingsText(): string {
    const { settings, lastRun, sentToday } = this.state();
    return JSON.stringify({ ...settings, lastRun, sentToday });
  }
}
