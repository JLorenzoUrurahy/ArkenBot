import { describe, expect, it } from "vitest";
import type { Message } from "@/state/store";
import { shownInMessenger } from "./MessageChat";
import { conversationFiles } from "./MessageFiles";

const message = (fields: Partial<Message>): Message => ({ id: fields.id ?? "m", role: "bot", kind: "text", at: 1, ...fields });

describe("what the messenger shows", () => {
  it("keeps what was said and the cards that ask, and leaves out tool steps and dismissed cards", () => {
    expect(shownInMessenger(message({ text: "hi" }))).toBe(true);
    expect(shownInMessenger(message({ text: "  " }))).toBe(false);
    expect(shownInMessenger(message({ kind: "activity", text: "Bash" }))).toBe(false);
    expect(shownInMessenger(message({ kind: "options", card: { title: "Allow?", subtitle: "", options: [] } }))).toBe(true);
    expect(shownInMessenger(message({ kind: "options", card: { title: "Allow?", subtitle: "", options: [], dismissed: true } }))).toBe(false);
  });

  it("lists each picture, voice note and document once, newest first", () => {
    const files = conversationFiles([
      message({ id: "a", role: "user", at: 1, text: "<attached-file path=\"/up/report.pdf\" name=\"report.pdf\" />" }),
      message({ id: "b", at: 2, attachments: [{ kind: "audio", path: "/up/note.mp3", mime: "audio/mpeg" }, { kind: "image", path: "/up/chart.png", mime: "image/png", name: "chart.png" }] }),
      message({ id: "c", at: 3, role: "user", text: "again\n<attached-file path=\"/up/report.pdf\" name=\"report.pdf\" />" }),
    ]);
    expect(files.map((file) => [file.kind, file.name, file.messageId])).toEqual([["audio", "Voice note", "b"], ["image", "chart.png", "b"], ["file", "report.pdf", "a"]]);
  });
});
