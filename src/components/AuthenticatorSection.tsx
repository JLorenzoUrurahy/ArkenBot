import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { copyText } from "@/lib/copy-text";
import { api } from "@/state/api";
import {
  AUTHENTICATOR_CONFIRM_ROUTE, AUTHENTICATOR_ENROL_ROUTE, AUTHENTICATOR_MODE_ROUTE, AUTHENTICATOR_ROUTE,
  type AuthenticatorEnrolDone, type AuthenticatorEnrolStart, type AuthenticatorModeName, type AuthenticatorState,
} from "../../shared/authenticator";
import { Select } from "./Select";
import { SettingRow, SettingsRows } from "./SettingsPrimitives";

const MODES: { value: AuthenticatorModeName; label: LocaleKey }[] = [
  { value: "off", label: "settings.authenticator.mode.off" },
  { value: "second-factor", label: "settings.authenticator.mode.secondFactor" },
  { value: "only", label: "settings.authenticator.mode.only" },
];

const PROBLEMS: Record<string, LocaleKey> = {
  needAdmin: "settings.authenticator.error.needAdmin",
  expired: "settings.authenticator.error.expired",
  name: "settings.authenticator.error.name",
  nameTaken: "settings.authenticator.error.nameTaken",
  codeWrong: "settings.authenticator.error.codeWrong",
};

function problemText(error: unknown): string {
  const problem = (error as { body?: { problem?: unknown } }).body?.problem;
  return t(typeof problem === "string" && PROBLEMS[problem] ? PROBLEMS[problem]! : "settings.authenticator.error.generic");
}

const field = "w-full rounded-lg border border-hairline/40 bg-inset px-3 py-2 text-[13px] text-ink placeholder:text-ink-secondary focus:outline-none disabled:opacity-50";

/** Sign-in with an authenticator app: how this server uses it (an admin's choice) and each person's own setup. */
export function AuthenticatorSection() {
  const [state, setState] = useState<AuthenticatorState | null>(null);
  const [setup, setSetup] = useState<AuthenticatorEnrolStart | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setState(await api<AuthenticatorState>(AUTHENTICATOR_ROUTE, { background: true }));
    } catch {
      setState(null);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(problemText(failure));
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;

  const changeMode = (mode: AuthenticatorModeName) => run(async () => {
    await api(AUTHENTICATOR_MODE_ROUTE, { method: "PUT", body: JSON.stringify({ mode }) });
    await load();
  });
  const start = () => run(async () => {
    setRecovery(null);
    setCode("");
    setSetup(await api<AuthenticatorEnrolStart>(AUTHENTICATOR_ENROL_ROUTE, { method: "POST", body: "{}" }));
  });
  const confirm = () => run(async () => {
    const done = await api<AuthenticatorEnrolDone>(AUTHENTICATOR_CONFIRM_ROUTE, { method: "POST", body: JSON.stringify({ name, code }) });
    setSetup(null);
    setRecovery(done.recoveryCodes);
    await load();
  });
  const remove = (id: string) => run(async () => {
    await api(`${AUTHENTICATOR_ROUTE}/${id}`, { method: "DELETE" });
    await load();
  });

  return (
    <SettingsRows>
      {state.canManage && (
        <SettingRow title={t("settings.authenticator.mode.title")} subtitle={t("settings.authenticator.mode.subtitle")}>
          <Select value={state.mode} disabled={busy} aria-label={t("settings.authenticator.mode.title")} onChange={(e) => void changeMode(e.target.value as AuthenticatorModeName)}>
            {MODES.map((mode) => <option key={mode.value} value={mode.value}>{t(mode.label)}</option>)}
          </Select>
        </SettingRow>
      )}
      {state.entries.map((entry) => (
        <SettingRow key={entry.id} title={entry.name}
          subtitle={t("settings.authenticator.entry", { who: entry.email ?? t("settings.authenticator.noEmail"), left: entry.recoveryLeft })}>
          <button type="button" className="ui-button" disabled={busy} onClick={() => void remove(entry.id)}>{t("settings.authenticator.remove")}</button>
        </SettingRow>
      ))}
      {!setup && (
        <SettingRow title={t("settings.authenticator.setUp")} subtitle={t("settings.authenticator.setUpLine")}
          message={error && !setup ? <span className="text-danger">{error}</span> : undefined}>
          <button type="button" className="ui-button" disabled={busy} onClick={() => void start()}>{t("settings.authenticator.start")}</button>
        </SettingRow>
      )}
      {setup && (
        <div className="flex flex-col gap-3 px-4 py-4">
          <p className="text-[13px] text-ink-secondary">{t("settings.authenticator.scan")}</p>
          <div className="self-start rounded-lg bg-white p-2">
            <QRCodeSVG value={setup.uri} size={180} level="M" marginSize={1} bgColor="#ffffff" fgColor="#111111" />
          </div>
          <p className="text-[12px] text-ink-secondary">{t("settings.authenticator.manual")} <code className="select-all break-all rounded bg-inset px-1.5 py-0.5 text-ink">{setup.secret}</code></p>
          <label className="text-[12px] font-medium text-ink-secondary" htmlFor="authenticator-name">{t("settings.authenticator.name")}</label>
          <input id="authenticator-name" className={field} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} disabled={busy} autoComplete="off" />
          <p className="-mt-2 text-[12px] text-ink-secondary">{t("settings.authenticator.nameLine")}</p>
          <label className="text-[12px] font-medium text-ink-secondary" htmlFor="authenticator-code">{t("settings.authenticator.code")}</label>
          <input id="authenticator-code" className={`${field} font-mono tracking-[0.12em]`} value={code} inputMode="numeric" autoComplete="one-time-code"
            placeholder="123456" onChange={(e) => setCode(e.target.value)} disabled={busy} />
          {error ? <p className="text-[13px] text-danger">{error}</p> : null}
          <div className="flex gap-2">
            <button type="button" className="ui-button ui-button-primary" disabled={busy || !name.trim() || !/^\d{6}$/.test(code.trim())} onClick={() => void confirm()}>
              {t("settings.authenticator.confirm")}
            </button>
            <button type="button" className="ui-button" disabled={busy} onClick={() => { setSetup(null); setError(null); }}>{t("settings.authenticator.cancel")}</button>
          </div>
        </div>
      )}
      {recovery && (
        <div className="flex flex-col gap-2 px-4 py-4">
          <p className="text-[13px] font-medium text-ink">{t("settings.authenticator.recoveryTitle")}</p>
          <p className="text-[13px] text-ink-secondary">{t("settings.authenticator.recoveryLine")}</p>
          <pre className="select-all rounded-lg bg-inset px-3 py-2 font-mono text-[13px] text-ink">{recovery.join("\n")}</pre>
          <div className="flex gap-2">
            <button type="button" className="ui-button" onClick={() => void copyText(recovery.join("\n"))}>{t("settings.authenticator.copy")}</button>
            <button type="button" className="ui-button" onClick={() => setRecovery(null)}>{t("settings.authenticator.done")}</button>
          </div>
        </div>
      )}
    </SettingsRows>
  );
}
