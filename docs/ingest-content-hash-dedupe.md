# Ingest content-hash dedupe

2026-12-28 AnySignal audit: 39 entity references, 14 duplicate rows — the
same facts re-filed by successive chat sessions, because direct ingest
(`memoryService.saveEntry`) had no idempotency. The semantic-conversion
path already deduped by content key; chat/manual/importer writes did not.

## Identity

A journaled fact is identified by `sha256(normalized content)` +
occurred-date bucket (`apps/server/src/services/ingestion/contentHashDedupe.ts`):

- Normalization is case/punctuation/whitespace/accent-insensitive, so
  formatting-only re-filings hash identically.
- The bucket is precision-aware (`2026`, `2026-12`, `2026-12-18`,
  `undated`). A month-precision row and a day-precision row inside that
  month are the same fact; an undated row only dedupes against undated
  rows — dedupe never manufactures an occurrence date.
- Normalized content under 20 characters is exempt (short notes repeat
  legitimately). Encrypted entries are exempt. Callers can pass
  `allowDuplicate: true` to force a second row.

## Ingest behavior

`saveEntry` stamps `metadata.content_hash` + `metadata.occurred_bucket`
on new rows. Before inserting, it looks for a live row with the same
hash and a compatible bucket (indexed metadata lookup; legacy unstamped
rows via a bounded occurred-period scan). On a hit it merges provenance
into the keeper — source message/unit/utterance/session ids, sources,
tags, `dedupe_hits` — and returns the keeper without inserting or
re-running entity/ER ingestion. Keeper content and date are never
rewritten. Lookup failure never blocks journaling.

Known limit: two concurrent identical filings can both miss the lookup
and insert; the backfill below collapses that residue. There is no
unique constraint because soft-archived duplicates legitimately share a
hash with their keeper.

## Backfill

```bash
cd apps/server
npx tsx src/scripts/backfillContentHashDedupe.ts           # dry-run (default)
npx tsx src/scripts/backfillContentHashDedupe.ts --apply   # all users
npx tsx src/scripts/backfillContentHashDedupe.ts --apply <userId>
```

Earliest-filed row per group is the keeper and absorbs the provenance
union. Losers are soft-archived (`metadata.archived`,
`merged_into`, `archived_reason: 'duplicate_content_hash'`) — never
deleted, reversible by clearing those keys. `character_memories` links
on losers are repointed to the keeper, or soft-archived when the keeper
already links that character. Idempotent: a second run plans zero
groups. Apply migration `20261228200000_journal_content_hash_index.sql`
for the indexed lookup; code is correct before it lands.
