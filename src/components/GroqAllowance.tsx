import { useEffect, useState } from "react";
import { api } from "@/state/store";
import { t } from "@/lib/i18n";
import { SettingRow, SettingsGroup, SettingsRows } from "./SettingsPrimitives";

interface ModelAllowance {
  model: string;
  requests: { limit: number; used: number; resetsAt: number | null } | null;
  tokens: { limit: number; used: number; limitKnown: boolean };
  tokensAMinute: number | null;
  heldUntil: number | null;
}

const percent = (used: number, limit: number) => Math.min(100, Math.round(used / limit * 100));
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function GroqAllowance() {
  const [models, setModels] = useState<ModelAllowance[]>([]);
  useEffect(() => {
    let cancelled = false;
    api<{ models: ModelAllowance[] }>("/api/groq-allowance").then((report) => { if (!cancelled) setModels(report.models ?? []); }, () => {});
    return () => { cancelled = true; };
  }, []);
  if (!models.length) return null;
  return (
    <SettingsGroup label={t("groqAllowance.title")} block="groq-allowance" description={t("groqAllowance.help")}>
      <SettingsRows>
        {models.map((entry) => (
          <SettingRow key={entry.model} title={entry.model}
            subtitle={entry.heldUntil ? t("groqAllowance.held", { when: clock(entry.heldUntil) }) : entry.tokensAMinute ? t("groqAllowance.minute", { tokens: entry.tokensAMinute.toLocaleString() }) : undefined}>
            <span className="text-right text-[13px] leading-5 text-ink-secondary">
              {entry.requests ? t("groqAllowance.requests", { used: percent(entry.requests.used, entry.requests.limit), limit: entry.requests.limit.toLocaleString() }) : t("groqAllowance.requestsUnknown")}
              <br />
              {t(entry.tokens.limitKnown ? "groqAllowance.tokens" : "groqAllowance.tokensEstimated", { used: percent(entry.tokens.used, entry.tokens.limit), limit: entry.tokens.limit.toLocaleString() })}
            </span>
          </SettingRow>
        ))}
      </SettingsRows>
    </SettingsGroup>
  );
}
