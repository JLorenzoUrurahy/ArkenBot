import { useEffect, useRef, useState } from "react";
import { Bell, Inbox } from "lucide-react";
import { DesktopCapabilitiesProvider } from "@/components/DesktopCapabilities";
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
import { visibleMessages } from "@/state/snapshot-navigation";
import { currentTaskBot, openBot, StoreProvider } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { useTeamChats } from "@/state/team-chats";
import type { Conversation } from "./conversations";
import { MessageChat, shownInMessenger } from "./MessageChat";
import { MessageFiles } from "./MessageFiles";
import { FlowsButton, MessageFlowLauncher, useFlowRuns, WaitingFlows } from "./MessageFlows";
import { MessageList } from "./MessageList";
import "./messenger.css";
import { messengerTitle } from "./messenger-page";

const ROUND_BUTTON = "flex size-10 items-center justify-center rounded-full text-[var(--messenger-brand-ink)] active:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60";

function usePushOffer(): { offered: boolean; enable: () => void } {
  const [on, setOn] = useState(true);
  useEffect(() => { if (webPushSupport() === "ready") void webPushOn().then(setOn); }, []);
  return { offered: !on && webPushSupport() === "ready", enable: () => void enableWebPush().then(setOn, () => setOn(false)) };
}

function ExternalChatLinks() {
  useExternalChatLinks(useStoreSelector((state) => state), useStoreDispatch());
  return null;
}

function MessageShell() {
  const dispatch = useStoreDispatch();
  const config = useStoreSelector((state) => state.config);
  const bots = useStoreSelector((state) => state.bots);
  const groups = useStoreSelector((state) => state.groups);
  const hydrated = useStoreSelector((state) => state.hydrated === true);
  const connected = useStoreSelector((state) => state.connected);
  const selectedId = useStoreSelector((state) => state.selectedId);
  const newChat = useStoreSelector((state) => state.newChat);
  const showThreads = useShowThreads();
  useTeamChats(config);
  useInboxLoader(inboxVersion(bots) ?? "");
  useWebPushRefresh(hydrated);
  usePageLanguage(effectiveLanguage(useLanguageChoice(), config?.language), true);
  useEffect(() => { document.title = messengerTitle(); }, [hydrated]);
  const inbox = useInboxPanel();
  const inboxReady = useInboxReady();
  const inboxShown = inbox.open && inboxReady;
  const push = usePushOffer();

  const group = groups.find((candidate) => candidate.id === selectedId);
  const bot = group ? undefined : bots.find((candidate) => candidate.id === selectedId);
  const shownKey = `${selectedId ?? ""}:${(group ?? bot)?.threadId ?? ""}`;
  const [chatOpen, setChatOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [flowsOpen, setFlowsOpen] = useState(false);
  const flowRuns = useFlowRuns(hydrated);
  // Whatever opens a conversation from elsewhere (the inbox, a notification, a link) brings it on screen.
  const lastShown = useRef<string | null>(null);
  useEffect(() => {
    if (!hydrated) return;
    if (lastShown.current !== null && lastShown.current !== shownKey) { setChatOpen(true); closeInbox(); }
    lastShown.current = shownKey;
  }, [hydrated, shownKey]);

  usePhoneBack(true, (inboxShown || chatOpen || flowsOpen ? 1 : 0) + (filesOpen ? 1 : 0),
    () => (inboxShown ? closeInbox() : filesOpen ? setFilesOpen(false) : flowsOpen ? setFlowsOpen(false) : setChatOpen(false)));

  const open = (row: Conversation) => {
    if (row.bot) openBot(dispatch, row.bot, showThreads);
    else dispatch({ type: "select", id: row.id });
    setChatOpen(true);
    setFilesOpen(false);
  };
  const chatBot = bot && newChatBot(bot, newChat);
  const chat = chatOpen && (group || chatBot);

  const target = group ? { group } : chatBot ? { bot: chatBot } : null;
  const back = () => { setChatOpen(false); setFilesOpen(false); };

  return <div data-look="app" data-skin="daylight" data-messenger className="mx-auto flex h-full w-full max-w-[480px] flex-col bg-[var(--messenger-surface)] text-[var(--messenger-ink)]">
    <ExternalChatLinks />
    <LiveConnectionStrip connected={connected} hydrated={hydrated} />
    {chat && target && filesOpen ? <MessageFiles title={(group ?? chatBot)?.name ?? ""} threadId={(group ?? (chatBot && currentTaskBot(chatBot)))?.threadId ?? ""}
      messages={(group ? group.messages : chatBot ? visibleMessages(currentTaskBot(chatBot)) : []).filter(shownInMessenger)} onBack={() => setFilesOpen(false)} />
      : chat && target ? <MessageChat key={(group ?? chatBot)?.id} target={target} onBack={back} onFiles={() => setFilesOpen(true)} />
      : flowsOpen ? <MessageFlowLauncher runs={flowRuns.runs} onBack={() => setFlowsOpen(false)} onChanged={() => void flowRuns.reload()} />
      : <>
        <header className="flex shrink-0 items-center gap-1 bg-[var(--messenger-brand)] pb-3 pe-2 ps-4 pt-[max(env(safe-area-inset-top),12px)] text-[var(--messenger-brand-ink)]">
          <h1 className="min-w-0 flex-1 truncate text-[20px] font-semibold">{messengerTitle()}</h1>
          {push.offered && <button type="button" data-messenger-push onClick={push.enable} className={ROUND_BUTTON} aria-label={t("message.enableNotifications")} title={t("message.enableNotifications")}><Bell size={20} aria-hidden="true" /></button>}
          {flowRuns.allowed && <FlowsButton onClick={() => setFlowsOpen(true)} />}
          <button type="button" data-messenger-inbox onClick={() => openInbox()} className={ROUND_BUTTON} aria-label={t("inbox.panel.title")} title={t("inbox.panel.title")}><Inbox size={20} aria-hidden="true" /></button>
        </header>
        {flowRuns.allowed && <WaitingFlows runs={flowRuns.runs} onChanged={() => void flowRuns.reload()} />}
        {hydrated ? <MessageList bots={bots} groups={groups} onOpen={open} /> : <p role="status" className="px-6 py-10 text-center text-[14px] text-[var(--messenger-muted)]">{t("message.loading")}</p>}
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
