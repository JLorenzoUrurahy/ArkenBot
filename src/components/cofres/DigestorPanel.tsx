import { useEffect, useState } from "react";

import { DIGESTOR_ROUTE, DIGESTOR_SOURCES, type DigestorSettings, type DigestorState } from "../../../shared/digestor";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { problemText } from "./problem-text";
import { Select } from "../Select";

const field = "min-w-0 rounded-lg bg-inset px-3 py-2 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent";
const label = "flex flex-col gap-1 text-[13px] text-ink-secondary";
const FREQUENCY_KEY = { daily: "digestor.frequency.daily", weekdays: "digestor.frequency.weekdays", weekly: "digestor.frequency.weekly" } as const;
const SOURCE_KEY = { email: "digestor.source.email", calendar: "digestor.source.calendar", cofres: "digestor.source.cofres", notices: "digestor.source.notices" } as const;
const WEEKDAY = (day: number) => new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(undefined, { weekday: "long", timeZone: "UTC" });

export function DigestorPanel() {
  const [state, setState] = useState<DigestorState | null>(null);
  const [draft, setDraft] = useState<DigestorSettings | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    void api<DigestorState>(DIGESTOR_ROUTE).then((next) => { setState(next); setDraft(next.settings); }, (error) => setProblem(problemText(error)));
  }, []);
  if (!state || !draft) return problem ? <p role="alert" className="text-[13px] text-danger">{problem}</p> : null;
  const set = (patch: Partial<DigestorSettings>) => { setDraft({ ...draft, ...patch }); setSaved(false); };
  const save = async () => {
    setProblem(null);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    try {
      const next = await api<DigestorState>(DIGESTOR_ROUTE, { method: "PUT", body: JSON.stringify({ ...draft, timeZone: zone || draft.timeZone }) });
      setState(next); setDraft(next.settings); setSaved(true);
    } catch (error) { setProblem(problemText(error)); }
  };

  return (
    <section aria-label={t("digestor.title")} className="flex max-w-2xl flex-col gap-4 rounded-xl border border-hairline/40 bg-card p-4" data-digestor="">
      <p className="text-[13px] text-ink-secondary">{t("digestor.intro")}</p>
      <label className="flex items-center gap-2 text-[14px] text-ink">
        <input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
        {t("digestor.enabled")}
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>{t("digestor.frequency")}
          <Select className="w-full" value={draft.frequency} onChange={(event) => set({ frequency: event.target.value as DigestorSettings["frequency"] })}>
            {(["daily", "weekdays", "weekly"] as const).map((one) => <option key={one} value={one}>{t(FREQUENCY_KEY[one])}</option>)}
          </Select>
        </label>
        {draft.frequency === "weekly" && (
          <label className={label}>{t("digestor.weekday")}
            <Select className="w-full" value={draft.weekday} onChange={(event) => set({ weekday: Number(event.target.value) })}>
              {[0, 1, 2, 3, 4, 5, 6].map((day) => <option key={day} value={day}>{WEEKDAY(day)}</option>)}
            </Select>
          </label>
        )}
        <label className={label}>{t("digestor.at")}
          <input className={field} type="time" value={draft.at} onChange={(event) => set({ at: event.target.value })} />
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>{t("digestor.quietFrom")}
          <input className={field} type="time" value={draft.quietFrom} onChange={(event) => set({ quietFrom: event.target.value })} />
        </label>
        <label className={label}>{t("digestor.quietTo")}
          <input className={field} type="time" value={draft.quietTo} onChange={(event) => set({ quietTo: event.target.value })} />
        </label>
        <label className={label}>{t("digestor.dailyLimit")}
          <input className={field} type="number" min={1} max={50} value={draft.dailyLimit} onChange={(event) => set({ dailyLimit: Number(event.target.value) })} />
        </label>
      </div>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 text-[13px] text-ink-secondary">{t("digestor.sources")}</legend>
        {DIGESTOR_SOURCES.map((one) => (
          <label key={one} className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={draft.sources[one]} onChange={(event) => set({ sources: { ...draft.sources, [one]: event.target.checked } })} />
            {t(SOURCE_KEY[one])}
          </label>
        ))}
      </fieldset>
      <p className="text-[12px] text-ink-tertiary">{t("digestor.connectHint")}</p>
      {problem && <p role="alert" className="text-[13px] text-danger">{problem}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="ui-button ui-button-primary" onClick={() => void save()}>{t("common.save")}</button>
        {saved && <span role="status" className="text-[13px] text-ink-secondary">{t("digestor.saved")}</span>}
        <span className="text-[12px] text-ink-tertiary">{t("digestor.status", { last: state.lastRun ?? "—", sent: state.sentToday, limit: state.settings.dailyLimit })}</span>
      </div>
    </section>
  );
}
