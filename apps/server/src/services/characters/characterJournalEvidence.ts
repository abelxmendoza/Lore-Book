/**
 * Journal-evidence fallback for provenance + "From your chats".
 *
 * A person can be well-evidenced in the journal (identity derivation links
 * her moments, the Characters card counts them) while having zero
 * provenance_edges and zero chat messages that name her — e.g. every entry
 * says "my mother" and never her name. Provenance then reported
 * 0 mentions / no source utterances and chat mentions reported no messages,
 * contradicting the card and the Info tab's own memory count.
 *
 * These pure builders turn the identity loader's already-derived shared
 * memories (uniqueness-guarded by characterEvidenceDerivation, so kinship
 * phrases only link when exactly one card carries the role) into the
 * provenance / chat-mention shapes, marked `source: 'journal'` so the UI
 * never presents a journal entry as a clickable chat thread. Callers fetch
 * journal rows for the uuid entry ids; event-only moments (entry_id is an
 * `event:<id>` key, not a journal uuid) fall back to the ref summary.
 */
import type { CharacterChatMention } from './characterChatMentions';

export type JournalEvidenceRef = {
  id: string;
  entry_id: string;
  date?: string;
  summary?: string;
  occurredAt?: string | null;
  mentionedAt?: string | null;
  recordedAt?: string | null;
};

export type JournalEvidenceRow = {
  id: string;
  content?: string | null;
  summary?: string | null;
  created_at?: string | null;
  date?: string | null;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * journal_entries.id is a uuid column: feeding it derived moment keys
 * (`event:<id>`, `journal:<id>`) makes PostgREST reject the whole `.in()`
 * query, silently emptying every hydrated memory in the batch.
 */
export function isJournalEntryId(value: string | null | undefined): boolean {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function refDate(ref: JournalEvidenceRef, row?: JournalEvidenceRow): string {
  return (
    ref.occurredAt ||
    ref.date ||
    row?.date ||
    ref.mentionedAt ||
    ref.recordedAt ||
    row?.created_at ||
    ''
  );
}

function refContent(ref: JournalEvidenceRef, row?: JournalEvidenceRow): string {
  const content = typeof row?.content === 'string' ? row.content.trim() : '';
  if (content) return content;
  const summary =
    (typeof row?.summary === 'string' && row.summary.trim()) ||
    (typeof ref.summary === 'string' && ref.summary.trim()) ||
    '';
  return summary;
}

/** Distinct evidence refs, first occurrence wins (same moment, many keys). */
function distinctRefs(refs: JournalEvidenceRef[]): JournalEvidenceRef[] {
  const seen = new Set<string>();
  const out: JournalEvidenceRef[] = [];
  for (const ref of refs ?? []) {
    const key = ref.entry_id || ref.id;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

export function journalEvidenceMentions(input: {
  refs: JournalEvidenceRef[];
  rowsById?: Map<string, JournalEvidenceRow>;
  characterName: string;
}): CharacterChatMention[] {
  const mentions: CharacterChatMention[] = [];
  for (const ref of distinctRefs(input.refs)) {
    const row = input.rowsById?.get(ref.entry_id);
    const content = refContent(ref, row);
    if (!content) continue;
    mentions.push({
      messageId: ref.entry_id || ref.id,
      sessionId: `journal:${ref.entry_id || ref.id}`,
      content,
      createdAt: refDate(ref, row),
      sessionTitle: 'From your journal',
      matchedName: input.characterName,
      role: 'user',
      source: 'journal',
    });
  }
  return mentions.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

export type JournalProvenanceFallback = {
  mentionCount: number;
  firstMentionedAt: string | null;
  lastMentionedAt: string | null;
  sourceUtterances: Array<{ id: string; content: string; created_at: string }>;
};

export function provenanceFromJournalEvidence(input: {
  refs: JournalEvidenceRef[];
  rowsById?: Map<string, JournalEvidenceRow>;
}): JournalProvenanceFallback {
  const refs = distinctRefs(input.refs);
  const utterances = refs
    .map((ref) => {
      const row = input.rowsById?.get(ref.entry_id);
      return {
        id: ref.entry_id || ref.id,
        content: refContent(ref, row),
        created_at: refDate(ref, row),
      };
    })
    .filter((utterance) => utterance.content.length > 0)
    .sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
  const dates = utterances
    .map((utterance) => utterance.created_at)
    .filter((date) => date && !Number.isNaN(new Date(date).getTime()));
  return {
    // Count distinct evidence moments even when a row's text did not load,
    // so the number matches the identity/card memory count.
    mentionCount: refs.length,
    firstMentionedAt: dates[0] ?? null,
    lastMentionedAt: dates[dates.length - 1] ?? null,
    sourceUtterances: utterances.slice(0, 20),
  };
}

/**
 * Round 10: one mention count for "How LoreBook knows them".
 *
 * Provenance edges only exist for chat-named mentions (Rosa: 2), while the
 * card/Info count derives from all evidence (Rosa: 5). The old merge only
 * consulted journal evidence when edges were zero, so a partial edge count
 * froze the surface below the card. Always merge: the count is the max of
 * edges, distinct journal moments, and the identity evidence count — the
 * same number the card and Info render.
 */
export function mergeProvenanceEvidence(input: {
  edgeMentionCount: number;
  edgeFirstMentionedAt?: string | null;
  edgeLastMentionedAt?: string | null;
  journalFallback?: JournalProvenanceFallback | null;
  identityMemoryCount?: number | null;
}): {
  mentionCount: number;
  firstMentionedAt: string | null;
  lastMentionedAt: string | null;
  evidenceSource: 'provenance_edges' | 'journal' | 'none';
} {
  const journal = input.journalFallback ?? null;
  const mentionCount = Math.max(
    input.edgeMentionCount ?? 0,
    journal?.mentionCount ?? 0,
    input.identityMemoryCount ?? 0,
  );
  const firsts = [input.edgeFirstMentionedAt, journal?.firstMentionedAt].filter(
    (date): date is string => Boolean(date),
  );
  const lasts = [input.edgeLastMentionedAt, journal?.lastMentionedAt].filter(
    (date): date is string => Boolean(date),
  );
  return {
    mentionCount,
    firstMentionedAt: firsts.sort()[0] ?? null,
    lastMentionedAt: lasts.sort()[lasts.length - 1] ?? null,
    evidenceSource:
      input.edgeMentionCount > 0 && input.edgeMentionCount >= mentionCount
        ? 'provenance_edges'
        : journal || mentionCount > 0
          ? 'journal'
          : 'none',
  };
}

function normalizedMentionText(content: string): string {
  return content
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Round 10: "From your chats" (What I Know) merges chat mentions with the
 * journal evidence moments instead of either/or. Chat-only showed 2 for a
 * person with 5 evidence moments because only two messages named her; the
 * rest said "my mother". A journal moment whose text is the same utterance
 * as a chat mention (exact, or one containing the other) counts once —
 * chat wins, since it links to a real thread.
 */
export function mergeChatAndJournalMentions(
  chatMentions: CharacterChatMention[],
  journalMentions: CharacterChatMention[],
): CharacterChatMention[] {
  const chatTexts = chatMentions.map((mention) => normalizedMentionText(mention.content));
  const merged = [...chatMentions];
  for (const journalMention of journalMentions) {
    const text = normalizedMentionText(journalMention.content);
    if (!text) continue;
    const duplicate = chatTexts.some(
      (chatText) =>
        chatText === text ||
        (Math.min(chatText.length, text.length) >= 20 &&
          (chatText.includes(text) || text.includes(chatText))),
    );
    if (!duplicate) merged.push(journalMention);
  }
  return merged.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}
