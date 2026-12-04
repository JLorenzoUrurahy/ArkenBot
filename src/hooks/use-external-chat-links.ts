import { useEffect, useState } from "react";
import { openChatLink } from "@/components/ThreadRefs";
import { useShowThreads } from "@/lib/thread-preferences";
import { useFinishedNotifications, useReportNotifications } from "@/lib/notification-preferences";
import { takeThreadLinkFromLocation, threadRefUrl } from "@/lib/thread-refs";
import { refreshWebPush } from "@/lib/web-push";
import { openThread, type Action, type AppState, type ThreadTarget } from "@/state/store";
import { WEB_PUSH_OPEN_MESSAGE } from "../../shared/web-push";

export function useExternalChatLinks(state: AppState, dispatch: (action: Action) => void): void {
  const [link, setLink] = useState<string | null>(null);
  const showThreads = useShowThreads();
  useEffect(() => {
    const fromAddress = takeThreadLinkFromLocation();
    if (fromAddress) setLink(fromAddress);
    return window.ogb?.onChatLink?.(setLink);
  }, []);
  useEffect(() => {
    const worker = typeof navigator === "undefined" ? undefined : navigator.serviceWorker;
    if (!worker) return;
    const onMessage = (event: MessageEvent) => {
      const { type, botId, threadId } = (event.data ?? {}) as { type?: unknown; botId?: unknown; threadId?: unknown };
      if (type === WEB_PUSH_OPEN_MESSAGE && typeof threadId === "string" && threadId && typeof botId === "string" && botId) setLink(threadRefUrl({ botId, threadId }));
    };
    worker.addEventListener("message", onMessage);
    return () => worker.removeEventListener("message", onMessage);
  }, []);
  useEffect(() => {
    if (!link || !state.hydrated) return;
    setLink(null);
    if (state.appSettingsOpen) dispatch({ type: "toggleAppSettings", open: false });
    if (state.shortcutsOpen) dispatch({ type: "toggleShortcuts", open: false });
    openChatLink(dispatch, link, state, showThreads);
  }, [link, state, showThreads, dispatch]);
}

/** A click on a notification main showed brought this page up, maybe a page just loaded for it. */
export function useDesktopNotificationOpens(state: AppState, dispatch: (action: Action) => void): void {
  const [target, setTarget] = useState<ThreadTarget | null>(null);
  const showThreads = useShowThreads();
  useEffect(() => window.ogb?.desktopNotifications?.onOpen(setTarget), []);
  useEffect(() => {
    if (!target || !state.hydrated) return;
    setTarget(null);
    openThread(dispatch, target, state, showThreads);
  }, [target, state, showThreads, dispatch]);
}

/** Keeps the server's copy of this browser's push subscription current: its session and its two switches. */
export function useWebPushRefresh(hydrated: boolean): void {
  const finished = useFinishedNotifications();
  const reports = useReportNotifications();
  useEffect(() => {
    if (hydrated) void refreshWebPush().catch(() => {});
  }, [hydrated, finished, reports]);
}
