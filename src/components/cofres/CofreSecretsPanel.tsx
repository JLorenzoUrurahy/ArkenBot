import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, Lock, LockOpen, Trash2 } from "lucide-react";

import {
  SECRETS_ITEMS_ROUTE, SECRETS_LOCK_ROUTE, SECRETS_LOG_ROUTE, SECRETS_PASSWORD_ROUTE, SECRETS_RECOVER_ROUTE, SECRETS_ROUTE, SECRETS_SETTINGS_ROUTE,
  SECRETS_SETUP_ROUTE, SECRETS_UNLOCK_ROUTE, type SecretAccess, type SecretKind, type SecretsState,
} from "../../../shared/cofre-secrets";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import type { LocaleKey } from "@/locales";
import { api } from "@/state/api";
import { problemText } from "./problem-text";
import { Select } from "../Select";

const field = "min-w-0 rounded-lg bg-inset px-3 py-2 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent";
const KINDS: Record<SecretKind, LocaleKey> = { login: "cofreSecrets.kind.login", card: "cofreSecrets.kind.card", note: "cofreSecrets.kind.note", key: "cofreSecrets.kind.key" };
const LOCK_MINUTES = [1, 5, 15, 30, 60, 240];
const EMPTY_ITEM = { name: "", kind: "login" as SecretKind, username: "", secret: "", url: "", notes: "" };
type Content = { username?: string; secret: string; url?: string; notes?: string };

const post = <T,>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });

export function CofreSecretsPanel() {
  const [state, setState] = useState<SecretsState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [forgot, setForgot] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState("");
  const [item, setItem] = useState(EMPTY_ITEM);
  const [shown, setShown] = useState<Record<string, Content>>({});
  const [log, setLog] = useState<SecretAccess[]>([]);

  const load = useCallback(async () => {
    try {
      const next = await api<SecretsState>(SECRETS_ROUTE);
      setState(next);
      if (next.open) setLog((await api<{ entries: SecretAccess[] }>(`${SECRETS_LOG_ROUTE}?limit=50`)).entries);
      else setShown({});
    } catch (error) { setProblem(problemText(error)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async (work: () => Promise<unknown>) => {
    setProblem(null);
    try { await work(); } catch (error) { setProblem(problemText(error)); }
    await load();
  };
  const withRecovery = (path: string, body: unknown) => run(async () => {
    const answer = await post<{ recovery: string }>(path, body);
    setRecovery(answer.recovery);
    setPassword(""); setConfirm(""); setRecoveryInput(""); setForgot(false);
  });
  const submit = (event: FormEvent, work: () => Promise<unknown>) => { event.preventDefault(); void work(); };

  if (!state) return problem ? <p role="alert" className="text-[13px] text-danger">{problem}</p> : null;
  const alert = problem && <p role="alert" className="mb-3 text-[13px] text-danger">{problem}</p>;
  const passwordFields = (
    <>
      <input className={field} type="password" autoComplete="new-password" aria-label={t("cofreSecrets.password")} placeholder={t("cofreSecrets.password")} value={password} onChange={(event) => setPassword(event.target.value)} />
      <input className={field} type="password" autoComplete="new-password" aria-label={t("cofreSecrets.confirm")} placeholder={t("cofreSecrets.confirm")} value={confirm} onChange={(event) => setConfirm(event.target.value)} />
      {confirm && confirm !== password && <p className="text-[12px] text-danger">{t("cofreSecrets.mismatch")}</p>}
    </>
  );
  const newPasswordReady = password.length >= 10 && password === confirm;

  if (recovery) {
    return (
      <section data-cofre-recovery="" className="mx-auto max-w-lg rounded-xl border border-hairline/40 bg-card p-4">
        <h2 className="text-[16px] font-semibold text-ink">{t("cofreSecrets.recovery.title")}</h2>
        <p className="mt-1 text-[13px] text-ink-secondary">{t("cofreSecrets.recovery.body")}</p>
        <p className="my-4 select-all break-all rounded-lg bg-inset p-3 text-center font-mono text-[15px] text-ink">{recovery}</p>
        <button type="button" className="ui-button ui-button-primary" onClick={() => setRecovery(null)}>{t("cofreSecrets.recovery.done")}</button>
      </section>
    );
  }

  if (!state.set) {
    return (
      <form className="mx-auto flex max-w-lg flex-col gap-2 rounded-xl border border-hairline/40 bg-card p-4" onSubmit={(event) => submit(event, () => withRecovery(SECRETS_SETUP_ROUTE, { password }))}>
        <h2 className="text-[16px] font-semibold text-ink">{t("cofreSecrets.setUp.title")}</h2>
        <p className="text-[13px] text-ink-secondary">{t("cofreSecrets.setUp.body")}</p>
        {alert}
        {passwordFields}
        <button type="submit" className="ui-button ui-button-primary self-start" disabled={!newPasswordReady}>{t("cofreSecrets.setUp.go")}</button>
      </form>
    );
  }

  if (!state.open) {
    return forgot ? (
      <form className="mx-auto flex max-w-lg flex-col gap-2 rounded-xl border border-hairline/40 bg-card p-4" onSubmit={(event) => submit(event, () => withRecovery(SECRETS_RECOVER_ROUTE, { recovery: recoveryInput, password }))}>
        <h2 className="text-[16px] font-semibold text-ink">{t("cofreSecrets.forgot")}</h2>
        {alert}
        <input className={`${field} font-mono`} aria-label={t("cofreSecrets.recovery.key")} placeholder={t("cofreSecrets.recovery.key")} value={recoveryInput} onChange={(event) => setRecoveryInput(event.target.value)} />
        {passwordFields}
        <div className="flex gap-2">
          <button type="submit" className="ui-button ui-button-primary" disabled={!newPasswordReady || !recoveryInput.trim()}>{t("cofreSecrets.recover")}</button>
          <button type="button" className="ui-button" onClick={() => setForgot(false)}>{t("common.cancel")}</button>
        </div>
      </form>
    ) : (
      <form className="mx-auto flex max-w-lg flex-col gap-2 rounded-xl border border-hairline/40 bg-card p-4" onSubmit={(event) => submit(event, () => run(async () => { await post(SECRETS_UNLOCK_ROUTE, { password }); setPassword(""); }))}>
        <h2 className="flex items-center gap-2 text-[16px] font-semibold text-ink"><Lock size={16} />{t("cofreSecrets.locked")}</h2>
        <p className="text-[13px] text-ink-secondary">{t("cofreSecrets.lockedBody", { count: state.items.length })}</p>
        {alert}
        <input autoFocus className={field} type="password" autoComplete="current-password" aria-label={t("cofreSecrets.password")} placeholder={t("cofreSecrets.password")} value={password} onChange={(event) => setPassword(event.target.value)} />
        <div className="flex gap-2">
          <button type="submit" className="ui-button ui-button-primary" disabled={!password}><LockOpen size={15} />{t("cofreSecrets.unlock")}</button>
          <button type="button" className="ui-button" onClick={() => { setPassword(""); setForgot(true); }}>{t("cofreSecrets.forgot")}</button>
        </div>
      </form>
    );
  }

  const reveal = (id: string) => {
    if (shown[id]) return setShown(({ [id]: _gone, ...rest }) => rest);
    void api<{ content: Content }>(`${SECRETS_ITEMS_ROUTE}/${id}`).then((answer) => setShown((all) => ({ ...all, [id]: answer.content })), (error) => setProblem(problemText(error)));
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-cofre-secrets="open">
      <div className="lg:col-span-2">{alert}</div>
      <section aria-label={t("cofreSecrets.items")} className="rounded-xl border border-hairline/40 bg-card p-3">
        <header className="mb-2 flex items-center gap-2">
          <h2 className="flex-1 text-[15px] font-semibold text-ink">{t("cofreSecrets.items")}</h2>
          <button type="button" className="ui-button" onClick={() => void run(() => post(SECRETS_LOCK_ROUTE, {}))}><Lock size={15} />{t("cofreSecrets.lock")}</button>
        </header>
        <ul className="mb-3 flex flex-col gap-1">
          {state.items.length === 0 && <li className="text-[13px] text-ink-secondary">{t("cofreSecrets.empty")}</li>}
          {state.items.map((one) => (
            <li key={one.id} data-secret-item={one.name} className="rounded-lg px-1 py-1">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-ink">{one.name}</span>
                  <span className="block text-[12px] text-ink-secondary">{t(KINDS[one.kind])}</span>
                </span>
                <button type="button" className="ui-icon-button" aria-label={t(shown[one.id] ? "cofreSecrets.hide" : "cofreSecrets.show")} onClick={() => reveal(one.id)}>{shown[one.id] ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                <button type="button" className="ui-icon-button" aria-label={t("common.delete")} onClick={() => { if (window.confirm(t("cofreSecrets.deleteConfirm", { name: one.name }))) void run(() => api(`${SECRETS_ITEMS_ROUTE}/${one.id}`, { method: "DELETE" })); }}><Trash2 size={15} /></button>
              </div>
              {shown[one.id] && (
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 rounded-lg bg-inset p-2 text-[12px]">
                  {shown[one.id]!.username && <><dt className="text-ink-secondary">{t("cofreSecrets.username")}</dt><dd className="select-all break-all text-ink">{shown[one.id]!.username}</dd></>}
                  <dt className="text-ink-secondary">{t("cofreSecrets.secret")}</dt><dd className="select-all break-all font-mono text-ink">{shown[one.id]!.secret}</dd>
                  {shown[one.id]!.url && <><dt className="text-ink-secondary">{t("cofreSecrets.url")}</dt><dd className="break-all text-ink">{shown[one.id]!.url}</dd></>}
                  {shown[one.id]!.notes && <><dt className="text-ink-secondary">{t("cofreSecrets.notes")}</dt><dd className="whitespace-pre-wrap text-ink">{shown[one.id]!.notes}</dd></>}
                </dl>
              )}
            </li>
          ))}
        </ul>
        <form className="flex flex-col gap-2 border-t border-hairline/40 pt-3" onSubmit={(event) => submit(event, () => run(async () => { await post(SECRETS_ITEMS_ROUTE, item); setItem(EMPTY_ITEM); }))}>
          <h3 className="text-[13px] font-medium text-ink">{t("cofreSecrets.add")}</h3>
          <div className="flex gap-2">
            <input className={`${field} flex-1`} aria-label={t("cofreSecrets.name")} placeholder={t("cofreSecrets.name")} value={item.name} onChange={(event) => setItem({ ...item, name: event.target.value })} />
            <Select aria-label={t("cofreSecrets.kind")} value={item.kind} onChange={(event) => setItem({ ...item, kind: event.target.value as SecretKind })}>
              {(Object.keys(KINDS) as SecretKind[]).map((kind) => <option key={kind} value={kind}>{t(KINDS[kind])}</option>)}
            </Select>
          </div>
          <input className={field} autoComplete="off" aria-label={t("cofreSecrets.username")} placeholder={t("cofreSecrets.username")} value={item.username} onChange={(event) => setItem({ ...item, username: event.target.value })} />
          <input className={field} type="password" autoComplete="new-password" aria-label={t("cofreSecrets.secret")} placeholder={t("cofreSecrets.secret")} value={item.secret} onChange={(event) => setItem({ ...item, secret: event.target.value })} />
          <input className={field} inputMode="url" aria-label={t("cofreSecrets.url")} placeholder={t("cofreSecrets.url")} value={item.url} onChange={(event) => setItem({ ...item, url: event.target.value })} />
          <textarea className={field} rows={2} aria-label={t("cofreSecrets.notes")} placeholder={t("cofreSecrets.notes")} value={item.notes} onChange={(event) => setItem({ ...item, notes: event.target.value })} />
          <button type="submit" className="ui-button ui-button-primary self-start" disabled={!item.name.trim() || !item.secret}>{t("common.add")}</button>
        </form>
      </section>

      <div className="flex flex-col gap-4">
        <section aria-label={t("cofreSecrets.settings")} className="rounded-xl border border-hairline/40 bg-card p-3">
          <h2 className="mb-2 text-[15px] font-semibold text-ink">{t("cofreSecrets.settings")}</h2>
          <label className="flex items-center gap-2 text-[13px] text-ink">
            {t("cofreSecrets.lockAfter")}
            <Select value={state.lockMinutes} onChange={(event) => void run(() => post(SECRETS_SETTINGS_ROUTE, { lockMinutes: Number(event.target.value) }))}>
              {LOCK_MINUTES.map((minutes) => <option key={minutes} value={minutes}>{t("cofreSecrets.minutes", { count: minutes })}</option>)}
            </Select>
          </label>
          <form className="mt-3 flex flex-col gap-2" onSubmit={(event) => submit(event, () => withRecovery(SECRETS_PASSWORD_ROUTE, { password }))}>
            <h3 className="text-[13px] font-medium text-ink">{t("cofreSecrets.changePassword")}</h3>
            {passwordFields}
            <button type="submit" className="ui-button self-start" disabled={!newPasswordReady}>{t("cofreSecrets.changePassword")}</button>
          </form>
        </section>
        <section aria-label={t("cofreSecrets.log")} className="rounded-xl border border-hairline/40 bg-card p-3">
          <h2 className="mb-2 text-[15px] font-semibold text-ink">{t("cofreSecrets.log")}</h2>
          <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto" data-secret-log={log.length}>
            {log.map((entry, index) => (
              <li key={`${entry.at}-${index}`} className="text-[12px] text-ink-secondary">
                <span className="text-ink">{entry.who}</span> · {entry.action}{entry.item ? ` · ${entry.item}` : ""}{entry.detail ? ` · ${entry.detail}` : ""} · {relativeTime(entry.at, Date.now())}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
