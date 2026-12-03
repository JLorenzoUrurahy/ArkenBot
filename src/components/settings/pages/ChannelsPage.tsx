import { useCallback, useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api } from "@/state/api";
import {
  CHANNELS_CONTACTS_ROUTE, CHANNELS_LINK_ROUTE, CHANNELS_LOG_ROUTE, CHANNELS_PENDING_ROUTE, CHANNELS_ROUTE, CHANNELS_SETTINGS_ROUTE,
  CHANNELS_TEST_ROUTE, CHANNELS_WHATSAPP_CHECK_ROUTE, type ChannelContact, type ChannelId, type ChannelLink, type ChannelLogEntry, type ChannelsState, type EmailProvider,
} from "../../../../shared/channels";
import { Select } from "../../Select";
import { SettingRow, SettingsGroup, SettingsRows, Switch } from "../../SettingsPrimitives";

const field = "w-full rounded-lg border border-hairline/40 bg-inset px-3 py-2 text-[13px] text-ink placeholder:text-ink-secondary focus:outline-none disabled:opacity-50";
const CHANNEL_LABEL: Record<ChannelId, LocaleKey> = {
  push: "settings.channels.channel.push", email: "settings.channels.channel.email", telegram: "settings.channels.channel.telegram",
  whatsapp: "settings.channels.channel.whatsapp",
};
const STATUS_LABEL: Record<ChannelLogEntry["status"], LocaleKey> = {
  sent: "settings.channels.log.sent", failed: "settings.channels.log.failed", pending: "settings.channels.log.pending", rejected: "settings.channels.log.rejected",
};

const errorText = (error: unknown) => {
  const message = (error as { body?: { error?: unknown } }).body?.error;
  return typeof message === "string" ? message : t("settings.channels.error");
};

export function ChannelsPage() {
  const [state, setState] = useState<ChannelsState | null>(null);
  const [log, setLog] = useState<ChannelLogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setState(await api<ChannelsState>(CHANNELS_ROUTE, { background: true }));
      setLog((await api<{ entries: ChannelLogEntry[] }>(`${CHANNELS_LOG_ROUTE}?limit=50`, { background: true })).entries);
    } catch (failure) {
      setError(errorText(failure));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      if (done) setNotice(done);
      await load();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  const save = (patch: Record<string, unknown>, done?: string) => run(() => api(CHANNELS_SETTINGS_ROUTE, { method: "PUT", body: JSON.stringify(patch) }), done);

  if (!state) return error ? <p className="px-1 text-[13px] text-danger">{error}</p> : null;
  return <>
    {(error || notice) && <p role="status" className={`px-1 text-[13px] ${error ? "text-danger" : "text-ink-secondary"}`}>{error ?? notice}</p>}
    <EmailGroup state={state} busy={busy} save={save} test={() => run(() => api(CHANNELS_TEST_ROUTE, { method: "POST", body: "{}" }), t("settings.channels.email.testSent"))} />
    <WhatsAppGroup state={state} busy={busy} save={save} run={run} />
    <TelegramGroup state={state} busy={busy} save={save} run={run} />
    <NoticesGroup state={state} busy={busy} save={save} />
    <ContactsGroup contacts={state.contacts} telegram={state.telegram.hasToken} busy={busy} run={run} />
    {state.pending.length > 0 && (
      <SettingsGroup label={t("settings.channels.pending.title")} block="channels-pending">
        <SettingsRows>
          {state.pending.map((pending) => (
            <SettingRow key={pending.id}
              title={t("settings.channels.pending.row", { bot: pending.botName, contact: pending.contactName })}
              subtitle={<span className="whitespace-pre-wrap">{pending.subject ? `${pending.subject}\n` : ""}{pending.message}</span>}>
              <div className="flex gap-2">
                <button type="button" className="ui-button ui-button-primary" disabled={busy}
                  onClick={() => void run(() => api(`${CHANNELS_PENDING_ROUTE}/${pending.id}/approve`, { method: "POST", body: "{}" }), t("settings.channels.pending.approved"))}>
                  {t("settings.channels.pending.approve")}
                </button>
                <button type="button" className="ui-button" disabled={busy}
                  onClick={() => void run(() => api(`${CHANNELS_PENDING_ROUTE}/${pending.id}/reject`, { method: "POST", body: "{}" }))}>
                  {t("settings.channels.pending.reject")}
                </button>
              </div>
            </SettingRow>
          ))}
        </SettingsRows>
      </SettingsGroup>
    )}
    <SettingsGroup label={t("settings.channels.log.title")} block="channels-log">
      <SettingsRows>
        {log.length === 0 ? <SettingRow title={t("settings.channels.log.empty")}>{null}</SettingRow> : log.map((entry) => (
          <SettingRow key={entry.id}
            title={`${t(CHANNEL_LABEL[entry.channel])} → ${entry.recipient === "you" ? t("settings.channels.log.you") : entry.recipient}`}
            subtitle={`${new Date(entry.at).toLocaleString()} · ${entry.botName ?? "ArkenBot"} · ${entry.preview}${entry.detail ? ` · ${entry.detail}` : ""}`}>
            <span className={`text-[12px] ${entry.status === "failed" ? "text-danger" : "text-ink-secondary"}`}>{t(STATUS_LABEL[entry.status])}</span>
          </SettingRow>
        ))}
      </SettingsRows>
    </SettingsGroup>
  </>;
}

function EmailGroup({ state, busy, save, test }: { state: ChannelsState; busy: boolean; save: (patch: Record<string, unknown>, done?: string) => Promise<void>; test: () => void }) {
  const [provider, setProvider] = useState<EmailProvider>(state.email.provider);
  const [secret, setSecret] = useState("");
  const [from, setFrom] = useState(state.email.from ?? "");
  useEffect(() => setProvider(state.email.provider), [state.email.provider]);
  const saved = provider === "resend" ? state.email.hasResendKey : provider === "smtp" ? state.email.hasSmtpUrl : true;
  const submit = () => save({
    email: { provider, from: from.trim() || null, ...(secret.trim() ? (provider === "resend" ? { resendKey: secret } : { smtpUrl: secret }) : {}) },
  }, t("settings.channels.saved")).then(() => setSecret(""));
  return (
    <SettingsGroup label={t("settings.channels.email.title")} block="channels-email"
      description={t(state.email.ready ? "settings.channels.email.ready" : "settings.channels.email.notReady")}>
      <SettingsRows>
        <SettingRow title={t("settings.channels.email.provider")}
          subtitle={provider === "inherit" ? t(state.email.inheritsFrom ? "settings.channels.email.inheritOn" : "settings.channels.email.inheritOff") : undefined}>
          <Select value={provider} disabled={busy} aria-label={t("settings.channels.email.provider")} onChange={(e) => setProvider(e.target.value as EmailProvider)}>
            <option value="inherit">{t("settings.channels.email.inherit")}</option>
            <option value="resend">Resend</option>
            <option value="smtp">SMTP</option>
          </Select>
        </SettingRow>
        {provider !== "inherit" && (
          <div className="flex flex-col gap-2 px-4 py-3">
            <label className="text-[12px] font-medium text-ink-secondary" htmlFor="channels-secret">
              {t(provider === "resend" ? "settings.channels.email.resendKey" : "settings.channels.email.smtpUrl")}
            </label>
            <input id="channels-secret" type="password" autoComplete="off" className={field} value={secret} disabled={busy}
              placeholder={saved ? t("settings.channels.email.keySaved") : provider === "resend" ? "re_..." : "smtps://user:password@smtp.example.com:465"}
              onChange={(e) => setSecret(e.target.value)} />
          </div>
        )}
        <div className="flex flex-col gap-2 px-4 py-3">
          <label className="text-[12px] font-medium text-ink-secondary" htmlFor="channels-from">{t("settings.channels.email.from")}</label>
          <input id="channels-from" className={field} value={from} disabled={busy} placeholder="ArkenBot <avisos@seudominio.com>" onChange={(e) => setFrom(e.target.value)} />
          <div className="flex gap-2">
            <button type="button" className="ui-button ui-button-primary" disabled={busy} onClick={() => void submit()}>{t("settings.channels.save")}</button>
            <button type="button" className="ui-button" disabled={busy || !state.email.ready || !state.ownerEmail} onClick={test}>{t("settings.channels.email.test")}</button>
          </div>
        </div>
      </SettingsRows>
    </SettingsGroup>
  );
}

function NoticesGroup({ state, busy, save }: { state: ChannelsState; busy: boolean; save: (patch: Record<string, unknown>, done?: string) => Promise<void> }) {
  const [ownerEmail, setOwnerEmail] = useState(state.ownerEmail ?? "");
  const toggle = (channel: ChannelId) => {
    const next = state.defaults.includes(channel) ? state.defaults.filter((one) => one !== channel) : [...state.defaults, channel];
    void save({ defaults: next });
  };
  return (
    <SettingsGroup label={t("settings.channels.notices.title")} block="channels-notices" description={t("settings.channels.notices.line")}>
      <SettingsRows>
        <div className="flex flex-col gap-2 px-4 py-3">
          <label className="text-[12px] font-medium text-ink-secondary" htmlFor="channels-owner">{t("settings.channels.notices.ownerEmail")}</label>
          <div className="flex gap-2">
            <input id="channels-owner" type="email" className={field} value={ownerEmail} disabled={busy} onChange={(e) => setOwnerEmail(e.target.value)} />
            <button type="button" className="ui-button" disabled={busy} onClick={() => void save({ ownerEmail: ownerEmail.trim() || null }, t("settings.channels.saved"))}>{t("settings.channels.save")}</button>
          </div>
        </div>
        {(["push", "email", "whatsapp", "telegram"] as const).map((channel) => (
          <SettingRow key={channel} title={t(CHANNEL_LABEL[channel])}>
            <Switch checked={state.defaults.includes(channel)} disabled={busy} aria-label={t(CHANNEL_LABEL[channel])} onClick={() => toggle(channel)} />
          </SettingRow>
        ))}
        <SettingRow title={t("settings.channels.notices.botsChoose")} subtitle={t("settings.channels.notices.botsChooseLine")}>
          <Switch checked={state.botsChoose} disabled={busy} aria-label={t("settings.channels.notices.botsChoose")} onClick={() => void save({ botsChoose: !state.botsChoose })} />
        </SettingRow>
      </SettingsRows>
    </SettingsGroup>
  );
}

function LinkShown({ link, line }: { link: ChannelLink; line: string }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3 text-[13px]">
      <span className="text-ink-secondary">{line}</span>
      <a className="break-all text-accent underline" href={link.url} target="_blank" rel="noreferrer">{link.url}</a>
    </div>
  );
}

type Run = (work: () => Promise<unknown>, done?: string) => Promise<void>;

function WhatsAppGroup({ state, busy, save, run }: { state: ChannelsState; busy: boolean; save: (patch: Record<string, unknown>, done?: string) => Promise<void>; run: Run }) {
  const whatsapp = state.whatsapp;
  const [serverUrl, setServerUrl] = useState(whatsapp.serverUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [instance, setInstance] = useState(whatsapp.instance ?? "");
  const [ownerNumber, setOwnerNumber] = useState(whatsapp.ownerNumber ?? "");
  const [managerUrl, setManagerUrl] = useState(whatsapp.managerUrl);
  const configured = Boolean(whatsapp.serverUrl && whatsapp.instance && whatsapp.hasApiKey);
  const status = whatsapp.problem ?? (!configured ? t("settings.channels.whatsapp.notSet")
    : whatsapp.connection === "open" ? t("settings.channels.whatsapp.connected")
      : t("settings.channels.whatsapp.notConnected", { state: whatsapp.connection ?? "?" }));
  const input = (id: string, label: LocaleKey, value: string, set: (value: string) => void, extra: Record<string, string> = {}) => (
    <div className="flex flex-col gap-2 px-4 py-3">
      <label className="text-[12px] font-medium text-ink-secondary" htmlFor={id}>{t(label)}</label>
      <input id={id} className={field} value={value} disabled={busy} onChange={(e) => set(e.target.value)} {...extra} />
    </div>
  );
  const submit = () => save({
    whatsapp: { serverUrl, instance, ownerNumber: ownerNumber.trim() || null, managerUrl: managerUrl.trim() || null, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) },
  }, t("settings.channels.saved")).then(() => setApiKey(""));
  return (
    <SettingsGroup label={t("settings.channels.whatsapp.title")} block="channels-whatsapp" description={t("settings.channels.whatsapp.line")}>
      <SettingsRows>
        <SettingRow title={t("settings.channels.whatsapp.title")}
          subtitle={configured && !whatsapp.webhook && !whatsapp.problem ? `${status} ${t("settings.channels.whatsapp.webhookOff")}` : status}>
          <div className="flex flex-wrap gap-2">
            <a className="ui-button ui-button-primary" href={whatsapp.managerUrl} target="_blank" rel="noreferrer">{t("settings.channels.whatsapp.setupNumber")}</a>
            {configured && <button type="button" className="ui-button" disabled={busy} onClick={() => void run(() => api(CHANNELS_WHATSAPP_CHECK_ROUTE, { method: "POST", body: "{}" }))}>{t("settings.channels.whatsapp.check")}</button>}
          </div>
        </SettingRow>
        {input("channels-wa-server", "settings.channels.whatsapp.serverUrl", serverUrl, setServerUrl, { placeholder: "https://evo.hatidefense.com", inputMode: "url" })}
        {input("channels-wa-key", "settings.channels.whatsapp.apiKey", apiKey, setApiKey, { type: "password", autoComplete: "off", placeholder: whatsapp.hasApiKey ? t("settings.channels.email.keySaved") : "" })}
        {input("channels-wa-instance", "settings.channels.whatsapp.instance", instance, setInstance)}
        {input("channels-wa-owner", "settings.channels.whatsapp.ownerNumber", ownerNumber, setOwnerNumber, { inputMode: "tel", placeholder: "5511999999999" })}
        {input("channels-wa-manager", "settings.channels.whatsapp.managerUrl", managerUrl, setManagerUrl, { inputMode: "url" })}
        <div className="flex gap-2 px-4 py-3">
          <button type="button" className="ui-button ui-button-primary" disabled={busy || !serverUrl.trim() || !instance.trim() || (!apiKey.trim() && !whatsapp.hasApiKey)} onClick={() => void submit()}>{t("settings.channels.save")}</button>
          {(configured || whatsapp.serverUrl) && <button type="button" className="ui-button" disabled={busy} onClick={() => void save({ whatsapp: null })}>{t("settings.channels.whatsapp.forget")}</button>}
        </div>
      </SettingsRows>
    </SettingsGroup>
  );
}

function TelegramGroup({ state, busy, save, run }: { state: ChannelsState; busy: boolean; save: (patch: Record<string, unknown>, done?: string) => Promise<void>; run: Run }) {
  const [token, setToken] = useState("");
  const [link, setLink] = useState<ChannelLink | null>(null);
  const telegram = state.telegram;
  const status = telegram.problem ? t("settings.channels.telegram.problem", { problem: telegram.problem })
    : telegram.botUsername ? t("settings.channels.telegram.connected", { name: telegram.botUsername }) : t("settings.channels.telegram.notConnected");
  return (
    <SettingsGroup label={t("settings.channels.telegram.title")} block="channels-telegram" description={t("settings.channels.telegram.line")}>
      <SettingsRows>
        <SettingRow title={t("settings.channels.telegram.title")} subtitle={status}>
          {telegram.hasToken && (
            <button type="button" className="ui-button" disabled={busy} onClick={() => void save({ telegramToken: null }).then(() => setLink(null))}>{t("settings.channels.telegram.forget")}</button>
          )}
        </SettingRow>
        <div className="flex flex-col gap-2 px-4 py-3">
          <label className="text-[12px] font-medium text-ink-secondary" htmlFor="channels-telegram-token">{t("settings.channels.telegram.token")}</label>
          <div className="flex gap-2">
            <input id="channels-telegram-token" type="password" autoComplete="off" className={field} value={token} disabled={busy}
              placeholder={telegram.hasToken ? t("settings.channels.email.keySaved") : "123456789:AA..."} onChange={(e) => setToken(e.target.value)} />
            <button type="button" className="ui-button ui-button-primary" disabled={busy || !token.trim()}
              onClick={() => void save({ telegramToken: token.trim() }, t("settings.channels.saved")).then(() => setToken(""))}>{t("settings.channels.save")}</button>
          </div>
        </div>
        {telegram.hasToken && (
          <SettingRow title={t(telegram.ownerLinked ? "settings.channels.telegram.linkedYou" : "settings.channels.telegram.linkYou")}>
            {telegram.ownerLinked
              ? <button type="button" className="ui-button" disabled={busy} onClick={() => void run(() => api(CHANNELS_LINK_ROUTE, { method: "DELETE", body: JSON.stringify({ contactId: null }) }))}>{t("settings.channels.telegram.unlink")}</button>
              : <button type="button" className="ui-button ui-button-primary" disabled={busy} onClick={() => void run(async () => setLink(await api<ChannelLink>(CHANNELS_LINK_ROUTE, { method: "POST", body: JSON.stringify({ contactId: null }) })))}>{t("settings.channels.telegram.linkYou")}</button>}
          </SettingRow>
        )}
        {link && !telegram.ownerLinked && <LinkShown link={link} line={t("settings.channels.telegram.linkReady")} />}
      </SettingsRows>
    </SettingsGroup>
  );
}

function ContactsGroup({ contacts, telegram, busy, run }: { contacts: ChannelContact[]; telegram: boolean; busy: boolean; run: Run }) {
  const [editing, setEditing] = useState<ChannelContact | "new" | null>(null);
  const [link, setLink] = useState<{ contact: ChannelContact; link: ChannelLink } | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [canCommand, setCanCommand] = useState(false);
  const [sendFreely, setSendFreely] = useState(false);
  const open = (contact: ChannelContact | "new") => {
    setEditing(contact);
    setName(contact === "new" ? "" : contact.name);
    setEmail(contact === "new" ? "" : contact.email ?? "");
    setWhatsapp(contact === "new" ? "" : contact.whatsapp ?? "");
    setCanCommand(contact === "new" ? false : contact.canCommand);
    setSendFreely(contact === "new" ? false : contact.sendFreely);
  };
  const submit = () => run(async () => {
    const body = JSON.stringify({ name, email: email.trim() || null, whatsapp: whatsapp.trim() || null, canCommand, sendFreely });
    if (editing === "new") await api(CHANNELS_CONTACTS_ROUTE, { method: "POST", body });
    else if (editing) await api(`${CHANNELS_CONTACTS_ROUTE}/${editing.id}`, { method: "PUT", body });
    setEditing(null);
  }, t("settings.channels.saved"));
  return (
    <SettingsGroup label={t("settings.channels.contacts.title")} block="channels-contacts" description={t("settings.channels.contacts.line")}>
      <SettingsRows>
        {contacts.map((contact) => (
          <SettingRow key={contact.id} title={contact.name}
            subtitle={[contact.email, contact.whatsapp ? `WhatsApp +${contact.whatsapp}` : null, contact.telegram ? t("settings.channels.contacts.telegramLinked") : null, contact.canCommand ? t("settings.channels.contacts.canCommand") : null, contact.sendFreely ? t("settings.channels.contacts.sendFreely") : null].filter(Boolean).join(" · ")}>
            <div className="flex flex-wrap gap-2">
              {telegram && (contact.telegram
                ? <button type="button" className="ui-button" disabled={busy} onClick={() => void run(() => api(CHANNELS_LINK_ROUTE, { method: "DELETE", body: JSON.stringify({ contactId: contact.id }) }))}>{t("settings.channels.telegram.unlink")}</button>
                : <button type="button" className="ui-button" disabled={busy} onClick={() => void run(async () => setLink({ contact, link: await api<ChannelLink>(CHANNELS_LINK_ROUTE, { method: "POST", body: JSON.stringify({ contactId: contact.id }) }) }))}>{t("settings.channels.contacts.linkTelegram")}</button>)}
              <button type="button" className="ui-button" disabled={busy} onClick={() => open(contact)}>{t("settings.channels.contacts.edit")}</button>
              <button type="button" className="ui-button" disabled={busy} onClick={() => void run(() => api(`${CHANNELS_CONTACTS_ROUTE}/${contact.id}`, { method: "DELETE" }))}>{t("settings.channels.contacts.remove")}</button>
            </div>
          </SettingRow>
        ))}
        {link && !contacts.find((one) => one.id === link.contact.id)?.telegram && <LinkShown link={link.link} line={t("settings.channels.contacts.linkFor", { name: link.contact.name })} />}
        {editing ? (
          <div className="flex flex-col gap-2 px-4 py-3">
            <label className="text-[12px] font-medium text-ink-secondary" htmlFor="contact-name">{t("settings.channels.contacts.name")}</label>
            <input id="contact-name" className={field} value={name} maxLength={80} disabled={busy} onChange={(e) => setName(e.target.value)} />
            <label className="text-[12px] font-medium text-ink-secondary" htmlFor="contact-email">{t("settings.channels.contacts.email")}</label>
            <input id="contact-email" type="email" className={field} value={email} disabled={busy} onChange={(e) => setEmail(e.target.value)} />
            <label className="text-[12px] font-medium text-ink-secondary" htmlFor="contact-whatsapp">{t("settings.channels.contacts.whatsapp")}</label>
            <input id="contact-whatsapp" inputMode="tel" className={field} value={whatsapp} disabled={busy} placeholder="5511999999999" onChange={(e) => setWhatsapp(e.target.value)} />
            <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={canCommand} onChange={(e) => setCanCommand(e.target.checked)} />{t("settings.channels.contacts.canCommand")}</label>
            <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={sendFreely} onChange={(e) => setSendFreely(e.target.checked)} />{t("settings.channels.contacts.sendFreely")}</label>
            <div className="flex gap-2">
              <button type="button" className="ui-button ui-button-primary" disabled={busy || !name.trim()} onClick={() => void submit()}>{t("settings.channels.save")}</button>
              <button type="button" className="ui-button" disabled={busy} onClick={() => setEditing(null)}>{t("settings.channels.cancel")}</button>
            </div>
          </div>
        ) : (
          <SettingRow title={t("settings.channels.contacts.add")}>
            <button type="button" className="ui-button" disabled={busy} onClick={() => open("new")}>{t("settings.channels.contacts.addButton")}</button>
          </SettingRow>
        )}
      </SettingsRows>
    </SettingsGroup>
  );
}
