import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, FileText, Mic, Paperclip, SendHorizontal, Square, Users, X } from "lucide-react";
import { BotAvatar } from "@/components/Avatar";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { optionsCardRow } from "@/components/OptionsCardRow";
import { SetupOffer } from "@/components/SetupOffer";
import { VoiceNoteBubble, type VoiceNoteAttachment } from "@/components/VoiceNoteBubble";
import { cn } from "@/lib/cn";
import {
  attachmentImageUrl, composeMessage, discardUnsentUpload, fileAttachmentFromFile, imageAttachmentFromFile, isImageFile,
  splitTranscriptAttachments, type Attachment,
} from "@/lib/composer-attachments";
import { t } from "@/lib/i18n";
import { useComposerDictation } from "@/lib/use-composer-dictation";
import { visibleMessages } from "@/state/snapshot-navigation";
import { currentTaskBot, type Bot, type Group, type Message } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";

export interface ChatTarget {
  bot?: Bot;
  group?: Group;
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** What the messenger draws: what people and bots said, and the cards that ask the person something. */
export function shownInMessenger(message: Message): boolean {
  if (message.kind === "options") return Boolean(message.card) && !message.card?.dismissed;
  return message.kind === "text" && Boolean(message.text?.trim() || message.attachments?.length);
}

function Bubble({ message, outgoing, sender, threadId }: { message: Message; outgoing: boolean; sender?: string; threadId: string }) {
  const { display, images, files } = useMemo(() => splitTranscriptAttachments(message.text ?? ""), [message.text]);
  const voice = (message.attachments ?? []).filter((attachment): attachment is VoiceNoteAttachment => attachment.kind === "audio");
  const pictures = [...images.map((image) => image.path), ...(message.attachments ?? []).flatMap((attachment) => (attachment.kind === "image" ? [attachment.path] : []))];
  const documents = [...files.map((file) => file.name), ...(message.attachments ?? []).flatMap((attachment) => (attachment.kind === "file" ? [attachment.name] : []))];
  return <div className={cn("flex", outgoing ? "justify-end" : "justify-start")}>
    <div data-messenger-bubble={outgoing ? "out" : "in"}
      className={cn("max-w-[85%] rounded-2xl px-3 pb-1.5 pt-2 text-[15px] leading-[21px] text-[var(--messenger-ink)] shadow-[0_1px_0.5px_rgba(0,0,0,0.08)]",
        outgoing ? "rounded-ee-md bg-[var(--messenger-out)]" : "rounded-es-md bg-[var(--messenger-in)]")}>
      {sender && <div className="mb-0.5 text-[13px] font-semibold text-[var(--messenger-accent)]">{sender}</div>}
      {pictures.map((path) => {
        const url = attachmentImageUrl(path);
        return url ? <img key={path} src={url} alt="" className="mb-1 max-h-72 w-full rounded-xl object-cover" /> : null;
      })}
      {voice.map((attachment) => <VoiceNoteBubble key={attachment.path} attachment={attachment} className="mb-1" />)}
      {documents.map((name) => <div key={name} className="mb-1 flex items-center gap-2 rounded-xl bg-black/[0.04] px-2.5 py-2 text-[14px]">
        <FileText size={18} aria-hidden="true" className="shrink-0 text-[var(--messenger-accent)]" /><span dir="auto" className="min-w-0 truncate">{name}</span>
      </div>)}
      {display && (outgoing ? <p dir="auto" className="whitespace-pre-wrap break-words">{display}</p>
        : <div dir="auto" className="break-words [&_p]:my-0.5"><ChatMarkdown text={display} message={{ threadId, messageId: message.id }} /></div>)}
      <div className="mt-0.5 text-end text-[11px] text-[var(--messenger-muted)]">{message.queued ? t("message.queued") : time(message.at)}</div>
    </div>
  </div>;
}

function Composer({ target, threadId }: { target: ChatTarget; threadId: string }) {
  const dispatch = useStoreDispatch();
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const dictation = useComposerDictation({ draftId: `messenger:${threadId}`, text, onText: setText });

  useLayoutEffect(() => {
    const box = input.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 140)}px`;
  }, [text]);

  const attach = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(list)) {
        const attachment = isImageFile(file) ? await imageAttachmentFromFile(file) : await fileAttachmentFromFile(file, true);
        if (attachment) setAttachments((current) => [...current, attachment]);
        else setError(t("message.attachFailed"));
      }
    } catch {
      setError(t("message.attachFailed"));
    } finally {
      setUploading(false);
    }
  };

  const send = () => {
    const body = composeMessage(text.trim(), attachments);
    if (!body.trim() || uploading) return;
    dictation.stop();
    const onError = () => setError(t("message.sendFailed"));
    if (target.group) dispatch({ type: "sendGroup", groupId: target.group.id, text: body, threadId, onError });
    else if (target.bot) dispatch({ type: "send", botId: target.bot.id, text: body, threadId, onError });
    setText("");
    setAttachments([]);
  };

  const remove = (attachment: Attachment) => {
    discardUnsentUpload(attachment);
    setAttachments((current) => current.filter((one) => one !== attachment));
  };

  const ready = Boolean(text.trim() || attachments.length) && !uploading;
  return <div className="shrink-0 bg-[var(--messenger-wall)] px-2 pb-[max(env(safe-area-inset-bottom),8px)] pt-1">
    {(error || dictation.speechError) && <p role="alert" className="mx-2 mb-1 text-[13px] text-danger">{error ?? dictation.speechError}</p>}
    {attachments.length > 0 && <div className="mb-1 flex flex-wrap gap-1.5 px-1">
      {attachments.map((attachment, index) => <span key={index} className="flex max-w-[60%] items-center gap-1 rounded-full bg-[var(--messenger-surface)] py-1 pe-1 ps-2.5 text-[13px] text-[var(--messenger-ink)]">
        <span className="truncate">{"name" in attachment && attachment.name ? attachment.name : t("message.attachment")}</span>
        <button type="button" onClick={() => remove(attachment)} aria-label={t("message.removeAttachment")} className="flex size-6 items-center justify-center rounded-full text-[var(--messenger-muted)]"><X size={14} aria-hidden="true" /></button>
      </span>)}
    </div>}
    <div className="flex items-end gap-1.5">
      <div className="flex min-h-11 flex-1 items-end rounded-[22px] bg-[var(--messenger-surface)] ps-1 shadow-[0_1px_0.5px_rgba(0,0,0,0.08)]">
        <button type="button" data-messenger-attach onClick={() => picker.current?.click()} aria-label={t("message.attach")}
          className="flex size-11 shrink-0 items-center justify-center text-[var(--messenger-muted)]"><Paperclip size={20} aria-hidden="true" /></button>
        <input ref={picker} type="file" multiple hidden onChange={(event) => { void attach(event.target.files); event.target.value = ""; }} />
        <textarea ref={input} data-messenger-input value={text} onChange={(event) => setText(event.target.value)} rows={1} dir="auto"
          placeholder={t("message.placeholder")} aria-label={t("message.placeholder")}
          className="max-h-[140px] min-w-0 flex-1 resize-none bg-transparent py-2.5 pe-3 text-[16px] leading-[22px] text-[var(--messenger-ink)] outline-none placeholder:text-[var(--messenger-muted)]" />
      </div>
      {ready ? <button type="button" data-messenger-send onClick={send} aria-label={t("message.send")}
        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--messenger-accent)] text-[var(--messenger-accent-ink)]"><SendHorizontal size={20} aria-hidden="true" className="rtl:-scale-x-100" /></button>
        : dictation.ready && <button type="button" data-messenger-dictate onClick={dictation.toggle} aria-pressed={dictation.recording}
          aria-label={dictation.recording ? t("message.stopDictation") : t("message.dictate")} title={dictation.recording ? t("message.stopDictation") : t("message.dictate")}
          className={cn("flex size-11 shrink-0 items-center justify-center rounded-full text-[var(--messenger-accent-ink)]", dictation.recording ? "bg-danger" : "bg-[var(--messenger-accent)]")}>
          {dictation.recording ? <Square size={16} aria-hidden="true" /> : <Mic size={20} aria-hidden="true" />}
        </button>}
    </div>
  </div>;
}

/** One conversation laid out as a messenger: bubbles, the cards that ask the person something, and a plain composer. */
export function MessageChat({ target, onBack, onFiles }: { target: ChatTarget; onBack: () => void; onFiles: () => void }) {
  const bot = target.bot && currentTaskBot(target.bot);
  const group = target.group;
  const threadId = group?.threadId ?? bot?.threadId ?? "";
  const transcript = useMemo(() => (bot ? visibleMessages(bot) : group?.messages ?? []), [bot, group?.messages]);
  const messages = useMemo(() => transcript.filter(shownInMessenger), [transcript]);
  const working = Boolean(group ? group.working || group.busyBotId : bot?.busy);
  const scroller = useRef<HTMLDivElement>(null);
  const last = messages.at(-1);

  useEffect(() => {
    const box = scroller.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [last?.id, last?.text, working]);

  const name = group?.name ?? bot?.name ?? "";
  return <div className="flex min-h-0 flex-1 flex-col">
    <header className="flex shrink-0 items-center gap-1 bg-[var(--messenger-brand)] pb-2 pe-2 ps-1 pt-[max(env(safe-area-inset-top),8px)] text-[var(--messenger-brand-ink)]">
      <button type="button" data-messenger-back onClick={onBack} aria-label={t("message.back")} className="flex size-10 shrink-0 items-center justify-center rounded-full active:bg-white/10">
        <ChevronLeft size={24} aria-hidden="true" className="rtl:-scale-x-100" />
      </button>
      <button type="button" data-messenger-files onClick={onFiles} aria-label={t("message.files")} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-0.5 text-start active:bg-white/10">
        {target.bot ? <BotAvatar bot={target.bot} size={38} animated={false} />
          : <span className="flex size-[38px] shrink-0 items-center justify-center rounded-full bg-[var(--messenger-brand-soft)]"><Users size={18} aria-hidden="true" /></span>}
        <span className="flex min-w-0 flex-col">
          <span dir="auto" className="truncate text-[16px] font-semibold leading-5">{name}</span>
          <span className="truncate text-[12px] leading-4 opacity-85">{working ? t("chat.typing") : group ? t("message.roomMembers", { count: group.memberIds.length }) : t("message.bot")}</span>
        </span>
      </button>
    </header>
    <div ref={scroller} data-messenger-thread className="min-h-0 flex-1 overflow-y-auto bg-[var(--messenger-wall)] px-2.5 py-3">
      <div className="flex flex-col gap-1.5">
        {messages.length === 0 && <p className="mx-auto my-8 rounded-lg bg-[var(--messenger-surface)] px-3 py-1.5 text-[13px] text-[var(--messenger-muted)]">{t("message.startHere")}</p>}
        {messages.map((message) => {
          if (message.kind === "options") {
            const asker = message.from?.botId ?? bot?.id ?? "";
            const card = optionsCardRow({ message, transcript, botId: asker, botName: message.from?.name ?? bot?.name ?? name, botColor: message.from?.color ?? bot?.color, threadId });
            return card ? <div key={message.id} data-messenger-card className="max-w-[92%]">{card}</div> : null;
          }
          const outgoing = message.role === "user";
          const sender = group && !outgoing ? message.from?.name ?? message.sender?.name : undefined;
          return <div key={message.id} className="flex flex-col gap-1.5">
            <Bubble message={message} outgoing={outgoing} sender={sender} threadId={threadId} />
            {bot && message.setupOffer && <div data-messenger-card className="max-w-[92%]"><SetupOffer botId={bot.id} threadId={threadId} message={message} transcript={transcript} /></div>}
          </div>;
        })}
        {working && <div className="flex justify-start"><span data-messenger-typing className="rounded-2xl rounded-es-md bg-[var(--messenger-in)] px-3 py-2 text-[14px] text-[var(--messenger-muted)]">{t("chat.typing")}</span></div>}
      </div>
    </div>
    <Composer target={target} threadId={threadId} />
  </div>;
}
