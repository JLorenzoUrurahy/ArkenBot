import { replaceUrl } from "@/lib/replace-url";

/** A page that asks for pairing comes back to itself once paired, unless the address already names where to go. */
export function returnHereAfterPairing(page: string): void {
  const params = new URLSearchParams(location.search);
  if (params.has("next")) return;
  params.set("next", page);
  replaceUrl(`${location.pathname}?${params}${location.hash}`);
}
