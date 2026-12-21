// @vitest-environment happy-dom
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState, Bot } from "@/state/store";

const fixture = vi.hoisted(() => ({ hydrated: true, bots: [] as Array<Partial<Bot>>, dispatch: vi.fn(), media: { phase: "idle", botId: null as string | null } }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({ state: { ...original.initialState, hydrated: fixture.hydrated, bots: fixture.bots } as AppState, dispatch: fixture.dispatch }),
  };
});

vi.mock("@/lib/live-call-media", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/live-call-media")>()),
  useLiveMedia: () => fixture.media,
}));

const { MasterVoiceLink, PRESS_RETRY_MS, PRESS_TRIES, TAP_AFTER_MS } = await import("./MasterVoiceLink");
const { onCallStartRequest } = await import("@/lib/call-start-request");
const { endCall, startCall } = await import("@/lib/call");
const { MASTER_VOICE_PAGE, takeMasterVoiceAsk, takeMasterVoiceFromLocation } = await import("@/lib/master-voice-link");

let root: Root;
let container: HTMLDivElement;
const press = vi.fn();
let stopListening = () => {};
const bot = (id: string, extra: Partial<Bot> = {}): Partial<Bot> => ({ id, name: id, threadId: `thread-${id}`, ...extra });
const sheet = () => document.querySelector("[data-master-voice]");
const render = () => act(() => root.render(createElement(MasterVoiceLink)));
const askFromAddress = () => {
  history.replaceState(null, "", MASTER_VOICE_PAGE);
  takeMasterVoiceFromLocation();
};

beforeEach(() => {
  vi.useFakeTimers();
  fixture.hydrated = true;
  fixture.bots = [bot("helper"), bot("master", { chiefOfStaff: true })];
  fixture.dispatch.mockClear();
  fixture.media = { phase: "idle", botId: null };
  press.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  stopListening();
  stopListening = () => {};
  endCall();
  takeMasterVoiceAsk();
  history.replaceState(null, "", "/");
  vi.useRealTimers();
});

describe("the /master/voz link", () => {
  it("opens the main bot and presses its call button, with no sheet once the call is on", () => {
    stopListening = onCallStartRequest("master", press);
    askFromAddress();
    render();
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "select", id: "master" });
    expect(press).toHaveBeenCalledExactlyOnceWith(undefined);
    act(() => startCall("master"));
    act(() => vi.advanceTimersByTime(TAP_AFTER_MS * 2));
    expect(sheet()).toBeNull();
  });

  it("waits for the app's bots, and for the call button to be on screen", () => {
    fixture.hydrated = false;
    askFromAddress();
    render();
    expect(fixture.dispatch).not.toHaveBeenCalled();
    fixture.hydrated = true;
    render();
    expect(press).not.toHaveBeenCalled();
    stopListening = onCallStartRequest("master", press);
    act(() => vi.advanceTimersByTime(PRESS_RETRY_MS));
    expect(press).toHaveBeenCalledOnce();
  });

  it("offers one large start button when the call does not begin, which presses again", () => {
    stopListening = onCallStartRequest("master", press);
    askFromAddress();
    render();
    expect(sheet()).toBeNull();
    act(() => vi.advanceTimersByTime(TAP_AFTER_MS));
    expect(sheet()?.textContent).toContain("master");
    const start = document.querySelector<HTMLButtonElement>("[data-master-voice] button[aria-label]");
    act(() => start?.click());
    expect(press).toHaveBeenCalledTimes(2);
    expect(sheet()).toBeNull();
  });

  it("waits while a Live call opens the microphone, and offers the start button once it fails", () => {
    stopListening = onCallStartRequest("master", press);
    askFromAddress();
    render();
    fixture.media = { phase: "starting", botId: "master" };
    act(() => startCall("master"));
    act(() => vi.advanceTimersByTime(TAP_AFTER_MS * 2));
    expect(sheet()).toBeNull();
    fixture.media = { phase: "failed", botId: "master" };
    act(() => endCall("master"));
    act(() => vi.advanceTimersByTime(TAP_AFTER_MS));
    expect(sheet()).not.toBeNull();
  });

  it("leaves a Live call that went live alone", () => {
    stopListening = onCallStartRequest("master", press);
    askFromAddress();
    render();
    fixture.media = { phase: "live", botId: "master" };
    act(() => startCall("master"));
    act(() => vi.advanceTimersByTime(TAP_AFTER_MS * 2));
    expect(sheet()).toBeNull();
  });

  it("offers the start button when no call button ever shows up, and closes on Not now", () => {
    askFromAddress();
    render();
    act(() => vi.advanceTimersByTime(PRESS_RETRY_MS * PRESS_TRIES));
    expect(sheet()).not.toBeNull();
    const buttons = document.querySelectorAll<HTMLButtonElement>("[data-master-voice] button");
    act(() => buttons[buttons.length - 1]?.click());
    expect(sheet()).toBeNull();
  });

  it("does nothing when the app was opened at any other address", () => {
    stopListening = onCallStartRequest("master", press);
    render();
    act(() => vi.advanceTimersByTime(TAP_AFTER_MS * 2));
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(press).not.toHaveBeenCalled();
    expect(sheet()).toBeNull();
  });
});
