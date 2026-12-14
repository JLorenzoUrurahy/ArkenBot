import { useMemo } from "react";
import { ChevronLeft, FileText, Image as ImageIcon, Mic } from "lucide-react";
import { collectMessageFiles } from "@/components/AttachmentGallery";
import { saveFailureText, useLocalFileSave } from "@/components/AttachmentPreview";
import { splitTranscriptAttachments } from "@/lib/composer-attachments";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";

export interface ConversationFile {
  key: string;
  name: string;
  kind: "image" | "audio" | "file";
  path: string;
  messageId: string;
  at: number;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

/** Every picture, voice note and document the conversation's loaded messages carry or link to, newest first. */
export function conversationFiles(messages: readonly Message[]): ConversationFile[] {
  const found = new Map<string, ConversationFile>();
  const add = (message: Message, kind: ConversationFile["kind"], path: string, name = baseName(path)) => {
    if (!found.has(path)) found.set(path, { key: `${message.id}:${path}`, name, kind, path, messageId: message.id, at: message.at });
  };
  for (const message of messages) {
    if (message.kind !== "text") continue;
    const { images, files } = splitTranscriptAttachments(message.text ?? "");
    for (const image of images) add(message, "image", image.path, image.name);
    for (const file of files) add(message, "file", file.path, file.name);
    for (const attachment of message.attachments ?? []) {
      if (attachment.kind === "image") add(message, "image", attachment.path, attachment.name);
      else if (attachment.kind === "audio") add(message, "audio", attachment.path, t("message.voiceNote"));
      else add(message, "file", attachment.path, attachment.name);
    }
    if (message.role === "bot" && message.text) for (const file of collectMessageFiles(message.text, [...found.keys()])) add(message, "file", file.path, file.name);
  }
  return [...found.values()].sort((a, b) => b.at - a.at);
}

const ICONS = { image: ImageIcon, audio: Mic, file: FileText } as const;

function FileRow({ file, threadId }: { file: ConversationFile; threadId: string }) {
  const save = useLocalFileSave(file.path, file.name, { threadId, messageId: file.messageId });
  const Icon = ICONS[file.kind];
  const note = save.state === "saving" ? t("message.downloading") : save.state === "saved" ? t("message.downloaded") : save.state === "failed" ? saveFailureText(save)
    : new Date(file.at).toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  return <button type="button" data-messenger-file={file.kind} onClick={() => void save.save()} disabled={save.state === "saving"}
    className="flex w-full items-center gap-3 rounded-xl bg-[var(--messenger-surface)] px-3 py-3 text-start shadow-[0_1px_0.5px_rgba(0,0,0,0.08)] active:bg-[var(--messenger-search)]">
    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--messenger-out)] text-[var(--messenger-accent)]"><Icon size={20} aria-hidden="true" /></span>
    <span className="flex min-w-0 flex-col">
      <span dir="auto" className="truncate text-[15px] font-medium text-[var(--messenger-ink)]">{file.name}</span>
      <span role={save.state === "failed" ? "alert" : undefined} className={save.state === "failed" ? "text-[12px] text-danger" : "text-[12px] text-[var(--messenger-muted)]"}>{note}</span>
    </span>
  </button>;
}

export function MessageFiles({ messages, threadId, title, onBack }: { messages: readonly Message[]; threadId: string; title: string; onBack: () => void }) {
  const files = useMemo(() => conversationFiles(messages), [messages]);
  return <div className="flex min-h-0 flex-1 flex-col">
    <header className="flex shrink-0 items-center gap-1 bg-[var(--messenger-brand)] pb-2 pe-2 ps-1 pt-[max(env(safe-area-inset-top),8px)] text-[var(--messenger-brand-ink)]">
      <button type="button" data-messenger-files-back onClick={onBack} aria-label={t("message.back")} className="flex size-10 shrink-0 items-center justify-center rounded-full active:bg-white/10">
        <ChevronLeft size={24} aria-hidden="true" className="rtl:-scale-x-100" />
      </button>
      <span className="flex min-w-0 flex-col">
        <span className="text-[17px] font-semibold leading-5">{t("message.files")}</span>
        <span dir="auto" className="truncate text-[12px] leading-4 opacity-85">{title}</span>
      </span>
    </header>
    <div data-messenger-file-list className="min-h-0 flex-1 overflow-y-auto bg-[var(--messenger-wall)] p-3">
      {files.length === 0 && <p className="mx-auto mt-10 max-w-[260px] text-center text-[14px] text-[var(--messenger-muted)]">{t("message.noFiles")}</p>}
      <ul className="flex flex-col gap-2">
        {files.map((file) => <li key={file.key}><FileRow file={file} threadId={threadId} /></li>)}
      </ul>
    </div>
  </div>;
}
