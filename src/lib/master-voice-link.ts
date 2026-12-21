import { replaceUrl } from "@/lib/replace-url";

/** A link a phone shortcut opens: the main bot's conversation, with its call button pressed. It carries no secret: the
 * session is the browser's own sign-in cookie. */
export const MASTER_VOICE_PAGE = "/master/voz";

let asked = false;

export function takeMasterVoiceFromLocation(): void {
  if (location.pathname !== MASTER_VOICE_PAGE) return;
  asked = true;
  replaceUrl(`/${location.hash}`);
}

export function takeMasterVoiceAsk(): boolean {
  const was = asked;
  asked = false;
  return was;
}

interface MainBotCandidate {
  id: string;
  hidden?: boolean;
  chiefOfStaff?: boolean;
  defaultBot?: unknown;
}

/** The same bot the server treats as main: the Chief of Staff, else the default bot, else the first one. */
export function masterBotOf<T extends MainBotCandidate>(bots: readonly T[]): T | undefined {
  const shown = bots.filter((bot) => !bot.hidden);
  return shown.find((bot) => bot.chiefOfStaff && bot.defaultBot) ?? shown.find((bot) => bot.chiefOfStaff)
    ?? shown.find((bot) => bot.defaultBot) ?? shown[0];
}
