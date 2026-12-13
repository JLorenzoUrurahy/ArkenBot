import { useEffect, useRef, useState } from "react";
import { Bell, ChevronLeft, Inbox } from "lucide-react";
import { ChatView } from "@/components/ChatView";
import { DesktopCapabilitiesProvider } from "@/components/DesktopCapabilities";
import { GroupView } from "@/components/GroupView";
import { HandoffExchangeHost } from "@/components/HandoffExchange";
import { InboxPanel } from "@/components/inbox/InboxPanel";
import { LiveCallHost } from "@/components/LiveCallHost";
import { LiveConnectionStrip } from "@/components/LiveConnectionStrip";
import { ThreadRefsProvider } from "@/components/ThreadRefs";
import { useExternalChatLinks, useWebPushRefresh } from "@/hooks/use-external-chat-links";
import { usePhoneBack } from "@/hooks/use-phone-back";
import { t } from "@/lib/i18n";
import { effectiveLanguage, useLanguageChoice, usePageLanguage } from "@/lib/language-preference";
import { useSessionEnded } from "@/lib/session-ended";
import { useShowThreads } from "@/lib/thread-preferences";
import { enableWebPush, webPushOn, webPushSupport } from "@/lib/web-push";
import { PairPage } from "@/pair/PairPage";
import { closeInbox, inboxVersion, openInbox, useInboxLoader, useInboxPanel, useInboxReady } from "@/state/inbox";
import { newChatBot } from "@/state/new-chat";
import { openBot, StoreProvider, useStore } from "@/state/store";
import { useTeamChats } from "@/state/team-chats";
import type { Conversation } from "./conversations";
import { MessageList } from "./MessageList";
import { messengerTitle } from "./messenger-page";

const ROUND_BUTTON = "flex size-10 items-center justify-center rounded-full text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

function usePushOffer(): { offered: boolean; enable: () => void } {
  const [on, setOn] = useState(true);
  useEffect(() => { if (webPushSupport() === "ready") void webPushOn().then(setOn); }, []);
  return { offered: !on && webPushSupport() === "ready", enable: () => void enableWebPush().then(setOn, () => setOn(false)) };
}

function MessageShell() {
  const { state, dispatch } = useStore();
  const showThreads = useShowThreads();
  useTeamChats(state.config);
  useInboxLoader(inboxVersion(state.bots) ?? "");
  useExternalChatLinks(state, dispatch);
  useWebPushRefresh(state.hydrated === true);
  usePageLanguage(effectiveLanguage(useLanguageChoice(), state.config?.language), true);
  useEffect(() => { document.title = messengerTitle(); }, [state.hydrated]);
  const inbox = useInboxPanel();
  const inboxReady = useInboxReady();
  const inboxShown = inbox.open && inboxReady;
  const push = usePushOffer();

  const group = state.groups.find((candidate) => candidate.id === state.selectedId);
  const bot = group ? undefined : state.bots.find((candidate) => candidate.id === state.selectedId);
  const shownKey = `${state.selectedId ?? ""}:${(group ?? bot)?.threadId ?? ""}`;
  const [chatOpen, setChatOpen] = useState(false);
  // Whatever opens a conversation from elsewhere (the inbox, a notification, a link) brings it on screen.
  const lastShown = useRef<string | null>(null);
  useEffect(() => {
    if (!state.hydrated) return;
    if (lastShown.current !== null && lastShown.current !== shownKey) { setChatOpen(true); closeInbox(); }
    lastShown.current = shownKey;
  }, [state.hydrated, shownKey]);

  usePhoneBack(true, inboxShown || chatOpen ? 1 : 0, () => (inboxShown ? closeInbox() : setChatOpen(false)));

  const open = (row: Conversation) => {
    if (row.bot) openBot(dispatch, row.bot, showThreads);
    else dispatch({ type: "select", id: row.id });
    setChatOpen(true);
  };
  const chatBot = bot && newChatBot(bot, state.newChat);
  const chat = chatOpen && (group || chatBot);

  return <div data-look="app" data-messenger className="mx-auto flex h-full w-full max-w-[480px] flex-col bg-app text-ink">
    <LiveConnectionStrip connected={state.connected} hydrated={state.hydrated === true} />
    {chat ? <div className="relative flex min-h-0 flex-1">
      <button type="button" data-messenger-back aria-label={t("message.back")} onClick={() => setChatOpen(false)}
        className="absolute start-3 top-3 z-30 flex size-9 items-center justify-center rounded-full border border-hairline bg-card text-ink">
        <ChevronLeft size={20} aria-hidden="true" className="rtl:-scale-x-100" />
      </button>
      {group ? <GroupView key={group.id} group={group} /> : chatBot && <HandoffExchangeHost bot={chatBot}><ChatView bot={chatBot} /></HandoffExchangeHost>}
    </div> : <>
      <header className="flex shrink-0 items-center gap-1 px-4 pb-2 pt-3">
        <h1 className="min-w-0 flex-1 truncate text-[22px] font-semibold">{messengerTitle()}</h1>
        {push.offered && <button type="button" data-messenger-push onClick={push.enable} className={ROUND_BUTTON} aria-label={t("message.enableNotifications")} title={t("message.enableNotifications")}><Bell size={20} aria-hidden="true" /></button>}
        <button type="button" data-messenger-inbox onClick={() => openInbox()} className={ROUND_BUTTON} aria-label={t("inbox.panel.title")} title={t("inbox.panel.title")}><Inbox size={20} aria-hidden="true" /></button>
      </header>
      {state.hydrated ? <MessageList bots={state.bots} groups={state.groups} onOpen={open} /> : <p role="status" className="px-6 py-10 text-center text-[14px] text-ink-secondary">{t("message.loading")}</p>}
    </>}
    {inboxShown && <InboxPanel />}
  </div>;
}

/** The phone messenger: the same conversations, inbox and server as the full app, laid out for one hand. */
export function MessageApp() {
  const ended = useSessionEnded();
  if (ended) return <PairPage initialCode={null} reason={t("pair.sessionEnded")} />;
  return <DesktopCapabilitiesProvider>
    <StoreProvider>
      <ThreadRefsProvider>
        <MessageShell />
      </ThreadRefsProvider>
      <LiveCallHost />
    </StoreProvider>
  </DesktopCapabilitiesProvider>;
}
