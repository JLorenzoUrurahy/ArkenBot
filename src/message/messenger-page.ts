import { t } from "@/lib/i18n";
import { returnHereAfterPairing } from "@/lib/after-pairing";

/** The phone messenger's own address: an installable app of its own beside the full app at `/`. */
export const MESSENGER_PAGE = "/message";

export const messengerTitle = (): string => t("message.appName");

export const onMessengerPage = (): boolean => typeof location !== "undefined" && location.pathname === MESSENGER_PAGE;

/** Pairing from the messenger lands back in the messenger, not in the full app. */
export const keepMessengerAfterPairing = (): void => returnHereAfterPairing(MESSENGER_PAGE);
