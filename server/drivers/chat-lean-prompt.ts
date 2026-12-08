import type { SendTurnInput } from "../contracts.ts";

const GUIDE_TOOLS: Readonly<Record<string, readonly string[]>> = {
  credential: ["request_credential", "mcp_server", "start_thread", "list_threads", "burst", "show_widget"],
  routine: ["trigger", "trigger_info", "delete_trigger", "check_back", "wait_until"],
  profile: ["propose_profile", "propose_model"],
  learn: ["skill_manage", "skills_list"],
  "memory-rules": ["memory_update", "memory_log"],
  "computer-selection": ["select_computer"],
  plan: ["select_computer"],
};

const lists = (listed: readonly string[], tool: string) => listed.some((name) => name === tool || name.endsWith(`_${tool}`));

/** A turn's prompt for a small token allowance: each section that only explains tools is sent once one of them is listed. */
export class LeanPrompt {
  private readonly guides: ReadonlyArray<{ tools: readonly string[]; text: string }>;
  readonly turn: SendTurnInput;

  constructor(turn: SendTurnInput) {
    this.guides = (turn.systemSections ?? []).flatMap((section) => (GUIDE_TOOLS[section.id] ? [{ tools: GUIDE_TOOLS[section.id]!, text: section.text }] : []));
    const without = (text: string | undefined) => (text === undefined ? undefined : this.guides.reduce((rest, guide) => rest.split(guide.text).join(""), text));
    this.turn = { ...turn, system: without(turn.system), systemStable: without(turn.systemStable), systemVolatile: without(turn.systemVolatile) };
  }

  guidesFor(listed: readonly string[]): string {
    return this.guides.filter((guide) => guide.tools.some((tool) => lists(listed, tool))).map((guide) => guide.text).join("");
  }
}
