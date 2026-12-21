import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Phone } from "lucide-react";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { useOnCall } from "@/lib/call";
import { requestCallStart } from "@/lib/call-start-request";
import { t } from "@/lib/i18n";
import { isLiveCallRunning, useLiveMedia } from "@/lib/live-call-media";
import { masterBotOf, takeMasterVoiceAsk } from "@/lib/master-voice-link";
import { useShowThreads } from "@/lib/thread-preferences";
import { openBot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

type Stage = "opening" | "pressing" | "waiting" | "tap" | "done";

export const PRESS_RETRY_MS = 100;
export const PRESS_TRIES = 50;
export const TAP_AFTER_MS = 1500;

/** `/master/voz`: opens the main bot and presses its call button. A phone that holds the microphone until the page is
 * touched gets one large button to start the call with. */
export function MasterVoiceLink() {
  const hydrated = useStoreSelector((state) => state.hydrated === true);
  const bots = useStoreSelector((state) => state.bots);
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const [stage, setStage] = useState<Stage>(() => (takeMasterVoiceAsk() ? "opening" : "done"));
  const [botId, setBotId] = useState<string | null>(null);
  const onCall = useOnCall();
  const media = useLiveMedia();
  const live = botId !== null && media.botId === botId && isLiveCallRunning(media.phase);
  const starting = live && media.phase === "starting";
  const calling = botId !== null && (live ? !starting : onCall === botId);

  useEffect(() => {
    if (stage !== "opening" || !hydrated) return;
    const bot = masterBotOf(bots);
    if (!bot) return setStage("done");
    openBot(dispatch, bot, showThreads);
    setBotId(bot.id);
    setStage("pressing");
  }, [stage, hydrated, bots, dispatch, showThreads]);

  useEffect(() => {
    if (stage !== "pressing" || !botId) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const press = () => {
      if (requestCallStart(botId)) return setStage("waiting");
      if (++tries >= PRESS_TRIES) return setStage("tap");
      timer = setTimeout(press, PRESS_RETRY_MS);
    };
    press();
    return () => clearTimeout(timer);
  }, [stage, botId]);

  useEffect(() => {
    if (stage === "done") return;
    if (calling) return setStage("done");
    if (stage !== "waiting" || starting) return;
    const timer = setTimeout(() => setStage("tap"), TAP_AFTER_MS);
    return () => clearTimeout(timer);
  }, [stage, calling, starting]);

  if (stage !== "tap" || !botId) return null;
  const name = bots.find((bot) => bot.id === botId)?.name ?? "";
  return createPortal(
    <StartCallSheet
      name={name}
      onStart={() => {
        setStage("waiting");
        requestCallStart(botId);
      }}
      onClose={() => setStage("done")}
    />,
    document.body,
  );
}

function StartCallSheet({ name, onStart, onClose }: { name: string; onStart: () => void; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDialog(dialogRef, onClose);
  return (
    <div className="ui-scrim fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="master-voice-title"
        aria-describedby="master-voice-why"
        tabIndex={-1}
        data-master-voice
        className="ui-modal flex w-full max-w-[360px] outline-none flex-col items-center gap-5 px-6 py-8 text-center"
      >
        <h2 id="master-voice-title" dir="auto" className="text-[20px] font-semibold leading-7 text-ink">{name}</h2>
        <button
          type="button"
          onClick={onStart}
          aria-label={t("masterVoice.start")}
          className="flex size-28 items-center justify-center rounded-full bg-ink text-app transition-opacity hover:opacity-90 active:opacity-80"
        >
          <Phone size={44} aria-hidden="true" />
        </button>
        <span aria-hidden="true" className="text-[17px] font-medium leading-6 text-ink">{t("masterVoice.start")}</span>
        <p id="master-voice-why" className="text-[14px] leading-5 text-ink-secondary">{t("masterVoice.why")}</p>
        <button type="button" onClick={onClose} className="ui-button ui-button-pill ui-button-lg">{t("notice.notNow")}</button>
      </div>
    </div>
  );
}
