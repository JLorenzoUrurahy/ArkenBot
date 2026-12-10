import type { UsageRow } from "./usage-ledger.ts";

export interface SectionWeight {
  id: string;
  /** Turns whose prompt carried this section. */
  turns: number;
  totalBytes: number;
  /** Over the turns that carried it. */
  averageBytes: number;
  /** Of every measured section byte in the period. */
  share: number;
}

export interface PromptProfile {
  turns: number;
  /** Turns booked with a per-section breakdown; older rows only have the two halves, or nothing. */
  sectionedTurns: number;
  averageSystemBytes: number | null;
  averageStableBytes: number | null;
  averageVolatileBytes: number | null;
  /** Bytes / 4: a local estimate, not a provider count. */
  estimatedSystemTokens: number | null;
  sections: SectionWeight[];
  /** As the providers reported them. */
  reported: { input: number; cachedInput: number; output: number; cachedShare: number | null };
}

const BYTES_PER_TOKEN = 4;

const average = (total: number, count: number): number | null => (count ? Math.round(total / count) : null);

export function profilePrompts(rows: readonly UsageRow[], { top = 12 }: { top?: number } = {}): PromptProfile {
  let halvesTurns = 0;
  let stable = 0;
  let volatile = 0;
  let sectionedTurns = 0;
  let sectionBytes = 0;
  const bySection = new Map<string, { turns: number; bytes: number }>();
  let input = 0;
  let cachedInput = 0;
  let output = 0;
  for (const row of rows) {
    input += row.input;
    cachedInput += row.cachedInput ?? 0;
    output += row.output;
    const prompt = row.promptBytes;
    if (!prompt) continue;
    halvesTurns += 1;
    stable += prompt.stable;
    volatile += prompt.volatile;
    if (!prompt.sections) continue;
    sectionedTurns += 1;
    for (const [id, bytes] of Object.entries(prompt.sections)) {
      const seen = bySection.get(id) ?? { turns: 0, bytes: 0 };
      seen.turns += 1;
      seen.bytes += bytes;
      sectionBytes += bytes;
      bySection.set(id, seen);
    }
  }
  const sections = [...bySection]
    .map(([id, { turns, bytes }]) => ({
      id, turns, totalBytes: bytes, averageBytes: Math.round(bytes / turns), share: sectionBytes ? bytes / sectionBytes : 0,
    }))
    .sort((a, b) => b.totalBytes - a.totalBytes || a.id.localeCompare(b.id))
    .slice(0, top);
  const averageSystemBytes = average(stable + volatile, halvesTurns);
  return {
    turns: rows.length,
    sectionedTurns,
    averageSystemBytes,
    averageStableBytes: average(stable, halvesTurns),
    averageVolatileBytes: average(volatile, halvesTurns),
    estimatedSystemTokens: averageSystemBytes === null ? null : Math.ceil(averageSystemBytes / BYTES_PER_TOKEN),
    sections,
    reported: { input, cachedInput, output, cachedShare: input ? cachedInput / input : null },
  };
}
