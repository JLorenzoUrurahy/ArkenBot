import type { CallMode } from "./call-mode";

// The Simple composer picks a call mode from its + menu, away from the call button that owns the start logic
// (voice set-up, Live key and Pro prompts, the unavailable help). The button listens here and starts the call
// exactly as its own call-mode menu would. Without a mode it starts as a press of the button itself would.
const listeners = new Map<string, Set<(mode?: CallMode) => void>>();

/** False when no call button for this target is on screen to hear it. */
export function requestCallStart(targetId: string, mode?: CallMode): boolean {
  const heard = Array.from(listeners.get(targetId) ?? []);
  for (const listener of heard) listener(mode);
  return heard.length > 0;
}

export function onCallStartRequest(targetId: string, listener: (mode?: CallMode) => void): () => void {
  const set = listeners.get(targetId) ?? new Set();
  set.add(listener);
  listeners.set(targetId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(targetId) === set) listeners.delete(targetId);
  };
}
