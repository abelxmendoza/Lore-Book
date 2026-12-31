-- Content-hash dedupe at ingest (2026-12-28 AnySignal audit).
-- memoryService.saveEntry stamps metadata.content_hash (sha256 of
-- normalized content) + metadata.occurred_bucket on every new journal
-- row and looks up re-filings by that hash before inserting. This
-- expression index makes the lookup an index scan instead of a scan.
-- Code works before this migration is applied (legacy fallback is a
-- bounded occurred-period scan); applying it only speeds the fast path.
-- No unique constraint: soft-archived duplicates legitimately share a
-- hash with their keeper, and month/day bucket compatibility is
-- application-level. Idempotency is enforced in code + backfill.

CREATE INDEX IF NOT EXISTS journal_entries_user_content_hash_idx
  ON public.journal_entries (user_id, (metadata ->> 'content_hash'))
  WHERE metadata ->> 'content_hash' IS NOT NULL;
