import type { Bot, InstanceInfo } from "@/state/store";
import { sameFields, useStoreSelector } from "@/state/store-select";
import { t } from "@/lib/i18n";
import { modelLabel } from "@/lib/model-label";
import { SettingRow, SettingsGroup, SettingsRows } from "./SettingsPrimitives";

type Selection = Bot["modelSelection"];

export function ModelsByBot() {
  const state = useStoreSelector((s) => ({ bots: s.bots, instances: s.instances }), sameFields);
  const bots = state.bots.filter((bot) => !bot.hidden);
  if (!bots.length) return null;
  const named = (selection: Selection) => {
    const instance: InstanceInfo | undefined = state.instances.find((one) => one.instanceId === selection.instanceId);
    return `${instance?.displayName ?? selection.instanceId} · ${modelLabel(instance, selection.model)}`;
  };
  return (
    <SettingsGroup label={t("modelsByBot.title")} block="models-by-bot" description={t("modelsByBot.help")}>
      <SettingsRows>
        {bots.map((bot) => (
          <SettingRow key={bot.id} title={bot.confidential ? t("modelsByBot.confidential", { name: bot.name }) : bot.name}
            subtitle={bot.fallback?.length ? t("modelsByBot.backups", { list: bot.fallback.map(named).join(" → ") }) : t("modelsByBot.noBackup")}>
            <span className="text-right text-[13px] leading-5 text-ink-secondary">{named(bot.modelSelection)}</span>
          </SettingRow>
        ))}
      </SettingsRows>
    </SettingsGroup>
  );
}
