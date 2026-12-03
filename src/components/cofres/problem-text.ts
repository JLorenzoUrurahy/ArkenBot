import { t } from "@/lib/i18n";
import { ApiError } from "@/state/api";

/** The server's own words for a refusal, or a general failure line. */
export function problemText(error: unknown): string {
  const body = error instanceof ApiError ? error.body : null;
  return typeof body?.error === "string" ? body.error : t("teamFiles.error.failed");
}
