import { approvalModeFor, type ApprovalMode } from "../../../shared/approval-mode";
import type { ToolScope } from "../../../shared/tool-scope";

export type Grant = "allowed" | "read" | "blocked";

export interface CapabilityBot {
  id: string;
  name: string;
  approvalMode?: unknown;
  autoApprove?: unknown;
  outbound?: { policy: "ask" | "allow" };
  mcpServers?: readonly string[] | null;
  toolScope?: ToolScope;
  toolsOff?: readonly string[];
  connectorScopes?: { apps: Record<string, "read" | "write"> };
  confidential?: boolean;
}

export interface CapabilityRow {
  id: string;
  name: string;
  approval: ApprovalMode;
  sends: "ask" | "allow";
  servers: Record<string, Grant>;
  nativeLimited: boolean;
  toolsOff: number;
  apps: Record<string, Grant>;
  confidential: boolean;
}

/** What the tool selection says about `server`: off when it is denied whole or left out of an allow list that names
 * MCP tools; read when only some of its tools are allowed. */
function scopeGrant(scope: ToolScope | undefined, server: string): Grant | null {
  if (scope?.deny?.includes(`mcp:${server}:*`)) return "blocked";
  const allowed = scope?.allow?.filter((selector) => selector.startsWith("mcp:"));
  if (!allowed?.length) return null;
  if (allowed.includes(`mcp:${server}:*`)) return null;
  return allowed.some((selector) => selector.startsWith(`mcp:${server}:`)) ? "read" : "blocked";
}

export function capabilityRow(bot: CapabilityBot, servers: readonly { name: string; enabled: boolean }[]): CapabilityRow {
  const listed: Record<string, Grant> = {};
  for (const server of servers) {
    const on = server.enabled && (!bot.mcpServers || bot.mcpServers.includes(server.name));
    listed[server.name] = on ? scopeGrant(bot.toolScope, server.name) ?? "allowed" : "blocked";
  }
  const apps: Record<string, Grant> = {};
  for (const [app, level] of Object.entries(bot.connectorScopes?.apps ?? {})) apps[app] = level === "write" ? "allowed" : "read";
  const allow = bot.toolScope?.allow;
  return {
    id: bot.id,
    name: bot.name,
    approval: approvalModeFor(bot),
    sends: bot.outbound?.policy ?? "ask",
    servers: listed,
    nativeLimited: Boolean((allow && !allow.includes("native:*")) || bot.toolScope?.deny?.some((selector) => selector.startsWith("native:"))),
    toolsOff: bot.toolsOff?.length ?? 0,
    apps,
    confidential: Boolean(bot.confidential),
  };
}
