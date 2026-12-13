import { t } from "@/lib/i18n";
import { replaceUrl } from "@/lib/replace-url";

/** The phone messenger's own address: an installable app of its own beside the full app at `/`. */
export const MESSENGER_PAGE = "/message";

export const messengerTitle = (): string => t("message.appName");

export const onMessengerPage = (): boolean => typeof location !== "undefined" && location.pathname === MESSENGER_PAGE;

/** Pairing from the messenger lands back in the messenger, not in the full app. */
export function keepMessengerAfterPairing(): void {
  const params = new URLSearchParams(location.search);
  if (params.has("next")) return;
  params.set("next", MESSENGER_PAGE);
  replaceUrl(`${location.pathname}?${params}${location.hash}`);
}
