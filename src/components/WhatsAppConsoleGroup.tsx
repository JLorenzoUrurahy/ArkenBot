import { useEffect, useState } from "react";
import { openExternalLink } from "@/lib/app-links";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { EVOLUTION_ROUTE, type EvolutionAnswer } from "../../shared/evolution";
import { SettingsGroup, SettingsLinkRow, SettingsRows } from "./SettingsPrimitives";

/** The WhatsApp console beside this server, for an admin, when the server runs one. Evolution API's licence asks that a
 * product built on it says so where its administrators can see: the row's subtitle does. */
export function WhatsAppConsoleGroup() {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void api<EvolutionAnswer>(EVOLUTION_ROUTE, { background: true }).then(
      (answer) => { if (current) setUrl(answer.url); },
      () => {},
    );
    return () => { current = false; };
  }, []);
  if (!url) return null;
  return (
    <SettingsGroup label={t("settings.whatsapp.title")} block="whatsapp">
      <SettingsRows>
        <SettingsLinkRow title={t("settings.whatsapp.console")} subtitle={t("settings.whatsapp.credit")} external onClick={() => void openExternalLink(url)} />
      </SettingsRows>
    </SettingsGroup>
  );
}
