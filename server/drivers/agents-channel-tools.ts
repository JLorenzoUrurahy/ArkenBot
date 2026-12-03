import { CHANNELS_NOTIFY_INTERNAL, CHANNELS_SEND_INTERNAL } from "../../shared/channels.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const CHANNEL_TOOL_NAMES: ReadonlySet<string> = new Set(["notify", "write_to_contact"]);

export async function callChannelTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const path = name === "notify" ? CHANNELS_NOTIFY_INTERNAL : CHANNELS_SEND_INTERNAL;
  const { ok, body } = await context.client.apiResponse(path, { method: "POST", body: JSON.stringify(args) });
  return ok ? { text: String(body.text ?? "Done.") } : { text: String(body.error ?? "It could not be sent. Try again shortly."), isError: true };
}

export const CHANNEL_TOOL_DEFINITIONS = [
  {
    name: "notify",
    description: "Tell the person something they should not miss, outside this chat: in the app and on the channels they chose (email, Telegram, WhatsApp). Use it when they asked to be told, or for news that cannot wait for them to open this chat.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        message: { type: "string", minLength: 1, maxLength: 4000, description: "Complete on its own." },
        title: { type: "string", maxLength: 200, description: "Optional: a short title, also the email's subject." },
        channels: { type: "array", items: { type: "string", enum: ["push", "email", "telegram", "whatsapp"] }, description: "Optional: used only if the person lets bots choose channels; else their default channels are used." },
      },
      required: ["message"],
    },
  },
  {
    name: "write_to_contact",
    description: "Write to one of the person's contacts (Settings → Channels) by email, WhatsApp or Telegram, never to a bot. It goes at once only to contacts the person lets bots write to freely; otherwise it waits for the person's approval. Never send the person's secrets.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        to: { type: "string", maxLength: 254, description: "The contact's name or email." },
        message: { type: "string", minLength: 1, maxLength: 4000, description: "Complete on its own, written as the person would want it." },
        subject: { type: "string", maxLength: 200, description: "Optional: the email's subject." },
        channel: { type: "string", enum: ["email", "telegram", "whatsapp"], description: "Optional: used only if the person lets bots choose channels." },
      },
      required: ["to", "message"],
    },
  },
];
