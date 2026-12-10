/** The home panel: one window per kind of thing the person keeps an eye on, in an order they can change. */
export const PAINEL_LAYOUT_ROUTE = "/api/cofres/painel";
export const COFRES_RECENT_ROUTE = "/api/cofres/recent";

export const PAINEL_WINDOWS = ["tasks", "routines", "reminders", "todos", "notices", "projects", "files", "brainstorm", "secrets"] as const;
export type PainelWindow = (typeof PAINEL_WINDOWS)[number];

export interface PainelLayout {
  /** "auto": windows with the most needing attention come first; "custom": `order` as the person arranged it. */
  mode: "auto" | "custom";
  order: PainelWindow[];
  /** Always first, in either mode. */
  pinned: PainelWindow[];
  hidden: PainelWindow[];
}

export const DEFAULT_PAINEL_LAYOUT: PainelLayout = { mode: "auto", order: [...PAINEL_WINDOWS], pinned: [], hidden: [] };

const known = (value: unknown): PainelWindow[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<PainelWindow>();
  for (const one of value) if ((PAINEL_WINDOWS as readonly unknown[]).includes(one)) seen.add(one as PainelWindow);
  return [...seen];
};

/** Whatever was stored or sent, as a layout naming every window exactly once in `order`. */
export function painelLayoutOf(value: unknown): PainelLayout {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const order = known(raw.order);
  for (const one of PAINEL_WINDOWS) if (!order.includes(one)) order.push(one);
  return { mode: raw.mode === "custom" ? "custom" : "auto", order, pinned: known(raw.pinned), hidden: known(raw.hidden) };
}

/** The windows to show, in order: pinned first, then by `weight` (highest first) in auto mode or as arranged. */
export function painelOrder(layout: PainelLayout, weight: (window: PainelWindow) => number): PainelWindow[] {
  const shown = layout.order.filter((one) => !layout.hidden.includes(one));
  const rest = shown.filter((one) => !layout.pinned.includes(one));
  const ranked = layout.mode === "auto" ? rest.map((one, at) => ({ one, at, w: weight(one) })).sort((a, b) => b.w - a.w || a.at - b.at).map(({ one }) => one) : rest;
  return [...layout.pinned.filter((one) => shown.includes(one)), ...ranked];
}
