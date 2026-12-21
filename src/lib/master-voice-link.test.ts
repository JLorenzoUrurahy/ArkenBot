// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { MASTER_VOICE_PAGE, masterBotOf, takeMasterVoiceAsk, takeMasterVoiceFromLocation } from "./master-voice-link";

afterEach(() => {
  takeMasterVoiceAsk();
  history.replaceState(null, "", "/");
});

describe("the main bot's call link", () => {
  it("is taken once from its address, which goes back to the app's own", () => {
    history.replaceState(null, "", MASTER_VOICE_PAGE);
    takeMasterVoiceFromLocation();
    expect(location.pathname).toBe("/");
    expect(takeMasterVoiceAsk()).toBe(true);
    expect(takeMasterVoiceAsk()).toBe(false);
  });

  it("is not asked from any other address", () => {
    history.replaceState(null, "", "/message");
    takeMasterVoiceFromLocation();
    expect(location.pathname).toBe("/message");
    expect(takeMasterVoiceAsk()).toBe(false);
  });

  it("calls the Chief of Staff, else the default bot, else the first bot shown", () => {
    const helper = { id: "helper" };
    const fallback = { id: "default", defaultBot: {} };
    const chief = { id: "chief", chiefOfStaff: true };
    const hidden = { id: "hidden", chiefOfStaff: true, defaultBot: {}, hidden: true };
    expect(masterBotOf([helper, fallback, chief, hidden])?.id).toBe("chief");
    expect(masterBotOf([helper, fallback, hidden])?.id).toBe("default");
    expect(masterBotOf([hidden, helper])?.id).toBe("helper");
    expect(masterBotOf([{ id: "plain", chiefOfStaff: true }, { id: "own", chiefOfStaff: true, defaultBot: {} }])?.id).toBe("own");
    expect(masterBotOf([])).toBeUndefined();
  });
});
