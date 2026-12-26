/**
 * Truth gate for lore collection — fast by default, careful where it counts.
 *
 * Every collected entry gets a confidence score and provenance label.
 * High-confidence, uncontradicted lore auto-accepts (no review friction).
 * Anything that contradicts another entry in the same collection batch —
 * or reads as low-confidence inference — is preserved exactly as-is and
 * flagged for the Memory Review Queue to settle later. Nothing here ever
 * overwrites, edits, or deletes existing lore: contradictions keep both
 * sides until the user decides. Review is batched, never blocking import.
 */

export type TruthDecision = 'auto_accept' | 'review_later';

export type TruthAssessment = {
  decision: TruthDecision;
  /** 0..1 — how strongly this entry is evidenced. */
  confidence: number;
  /** Provenance label carried with the entry (import:email, dev_session:…). */
  provenance: string;
  /** Machine-readable reasons, e.g. 'contradicts_batch_entry:3'. */
  flags: string[];
};

/** At/above this, with no contradiction flags, lore auto-accepts. */
export const AUTO_ACCEPT_CONFIDENCE = 0.85;

/**
 * Confidence by provenance: first-hand records the user exported beat
 * agent inference. Unknown sources sit in the middle and review later.
 */
export function confidenceForProvenance(provenance: string): number {
  const p = provenance.toLowerCase();
  if (p.includes('correction') || p.includes('user_stated')) return 1;
  if (/import:(email|chatgpt|google-maps-timeline|spotify-playlist|social)/.test(p)) return 0.9;
  if (p.startsWith('import')) return 0.85;
  if (p.startsWith('dev_session')) return 0.8;
  if (p.includes('infer') || p.includes('guess') || p.includes('agent')) return 0.5;
  return 0.7;
}

type Fact = { slot: string; value: string };

const FACT_PATTERNS: Array<[string, RegExp]> = [
  ['lives_in', /\blives? in ([A-Z][\w .'-]{1,40}?)(?:[.,;]|$)/],
  ['works_at', /\bworks? (?:at|for) ([A-Z][\w .&'-]{1,40}?)(?:[.,;]|$)/],
  ['born_in', /\bborn in ([A-Z][\w .'-]{1,40}?)(?:[.,;]|$)/],
  ['relationship', /\b(?:is|am) (single|married|engaged|divorced|in a relationship)\b/i],
  ['school', /\b(?:attends?|studies at|goes to) ([A-Z][\w .'-]{1,40}?)(?:[.,;]|$)/],
];

function extractFacts(text: string): Fact[] {
  const facts: Fact[] = [];
  for (const [slot, pattern] of FACT_PATTERNS) {
    const match = pattern.exec(text);
    if (match) facts.push({ slot, value: match[1].trim().toLowerCase() });
  }
  return facts;
}

const NEGATION = /\b(never|not|no longer|isn't|wasn't|don't|doesn't|didn't)\b/i;

/**
 * Assess a whole collection batch at once (batch contradiction detection):
 * entries claiming different values for the same life slot, or negating a
 * sibling entry's fact, flag each other for later review. Both sides are
 * preserved — the gate only labels, it never rewrites.
 */
export function assessTruthBatch(
  entries: Array<{ text: string; source?: string }>,
): TruthAssessment[] {
  const factsByEntry = entries.map((e) => extractFacts(e.text));
  const flags: string[][] = entries.map(() => []);

  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      for (const a of factsByEntry[i]) {
        for (const b of factsByEntry[j]) {
          if (a.slot === b.slot && a.value !== b.value) {
            flags[i].push(`contradicts_batch_entry:${j}:${a.slot}`);
            flags[j].push(`contradicts_batch_entry:${i}:${a.slot}`);
          }
        }
      }
      // One entry negating a fact another asserts ("never lived in X").
      const negates = (x: number, y: number) =>
        NEGATION.test(entries[x].text) &&
        factsByEntry[y].some((f) => entries[x].text.toLowerCase().includes(f.value));
      if (negates(i, j)) flags[i].push(`negates_batch_entry:${j}`);
      if (negates(j, i)) flags[j].push(`negates_batch_entry:${i}`);
    }
  }

  return entries.map((entry, i) => {
    const provenance = entry.source?.trim() || 'import';
    const confidence = confidenceForProvenance(provenance);
    const entryFlags = [...new Set(flags[i])];
    if (confidence < AUTO_ACCEPT_CONFIDENCE) entryFlags.push('low_confidence_provenance');
    return {
      decision:
        confidence >= AUTO_ACCEPT_CONFIDENCE && entryFlags.length === 0
          ? 'auto_accept'
          : 'review_later',
      confidence,
      provenance,
      flags: entryFlags,
    };
  });
}
