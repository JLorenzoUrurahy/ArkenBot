import type { Bot } from "@/state/store";
import { t } from "@/lib/i18n";
import { Switch } from "../SettingsPrimitives";

export function ConfidentialCard({ bot, patch }: { bot: Bot; patch: (patch: { confidential: boolean }) => void }) {
  const on = bot.confidential === true;
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl bg-card p-4" data-testid="access-confidential">
      <div>
        <div className="text-[15px] font-medium text-ink">{t("confidential.title")}</div>
        <div className="mt-0.5 text-[13px] text-ink-secondary">{t(on ? "confidential.on" : "confidential.off")}</div>
      </div>
      <Switch checked={on} aria-label={t("confidential.switch")} onClick={() => patch({ confidential: !on })} />
    </div>
  );
}
