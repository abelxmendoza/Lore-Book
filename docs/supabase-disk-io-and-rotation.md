# Supabase Disk IO + legacy password rotation

Plain-language summary: production (`lorekeeper`) warned on 2026-12-25 that
its Disk IO budget was depleting. That is a *rate* budget, not disk-full, and
the fix is to do less database work per minute — not to buy a bigger compute
add-on first. Separately, the legacy `lorebookDB` project's database password
was committed in plaintext in `scripts/push-migrations.sh`; that script now
takes `SUPABASE_DB_URL` from the environment, and **the legacy password
rotation was completed on 2026-12-26** (dashboard reset by the owner), so
the value retained in git history is no longer a live credential. Do not
re-rotate it as a pending cleanup item; production `lorekeeper` was not
touched.

## Projects (do not confuse them)

- Production: `lorekeeper`, ref `cshtthzpgkmrbcsfghyq` — the Disk IO warning.
  Backend on Railway, frontend on Vercel. Do not rotate this password as part
  of the legacy cleanup; that would break live connections until every env
  var is updated.
- Legacy: `lorebookDB`, ref `mwtyckyguduigflpnqss`, via Vercel Marketplace,
  paused 2026-12-04. Its password was the plaintext in `push-migrations.sh`.
  Rotating it does not affect production.

## Likely Disk IO drivers (2026-12-25)

1. Large imports + re-weave in one day: ChatGPT export (37 stories), Gmail
   Takeout (104 stories from 125,302 messages), and a 90-entry date-fix
   re-weave. Each story runs ingestion: entity/relationship extraction,
   embeddings, and graph writes — write-heavy by design.
2. Memory extraction sweep every 60 seconds filtering
   `conversation_sessions` on JSON metadata
   (`metadata->>extractionStatus`) with no supporting index: up to 1,440
   scans/day even when idle. Now 5 minutes by default
   (`MEMORY_EXTRACTION_INTERVAL_MS` to override, minimum 60s), with an
   overlap guard so ticks cannot stack during a long batch.
3. Life-arc proposal rebuild every 15 minutes; now overlap-guarded.
4. Many deploys/restarts in one day: each boot re-runs schema probes and
   ingestion-queue recovery. Harmless alone, additive during import days.
5. Group detection is already disabled by default
   (`ENABLE_GROUP_DETECTION` unset) — keep it that way until its memory/IO
   bounds land.

## No-charge fixes, in order

1. Ship the sweep-cadence + overlap-guard change (this change). No upgrade.
2. Check the dashboard before buying anything:
   - Settings -> Infrastructure -> Disk IO (daily) and
     Reports -> Database (hourly) for project `cshtthzpgkmrbcsfghyq`.
   - Confirm whether consumption fell back after the import day. A one-day
     import spike that recovers needs no compute upgrade.
3. If a specific query dominates (Reports -> Query Performance /
   `pg_stat_statements`), add a targeted index in a reviewed migration.
   Candidate if the extraction sweep still dominates:
   an expression index on `(metadata->>'extractionStatus')` for
   `conversation_sessions`. Do not apply SQL ad hoc to silence checks;
   follow the migration-ledger rules in `AGENTS.md`.
4. Avoid back-to-back bulk imports + re-weaves on the same day; let the
   budget refill between them. Disk IO budget refills over time when usage
   drops below baseline.
5. Only consider a compute add-on upgrade if sustained (multi-day) usage —
   not an import spike — keeps depleting the budget. That is a paid change
   and needs explicit owner approval.

## Rotate the legacy password — DONE 2026-12-26 (kept for the record)

Removing plaintext from `main` does not un-leak it: the old value remains in
git history, so rotation was the actual fix. **Completed 2026-12-26** via
the dashboard steps below; the old value is dead. Re-running these steps is
only needed if a new legacy credential is ever exposed.

1. Supabase Dashboard -> project `lorebookDB` (`mwtyckyguduigflpnqss`).
   If paused, restore/unpause only if needed to reach settings; do not
   upgrade its plan.
2. Settings -> Database -> Reset database password. Generate a new one.
   Do not paste it into chat, files, or commits.
3. Check anything that referenced the legacy project (Vercel Marketplace
   integration env vars for `lorebookDB`) and update or remove stale values.
   Production `lorekeeper` env vars must not be touched.
4. Verify production health afterwards:
   `https://lore-book-production.up.railway.app/health` and
   `https://lorebookai.com`.
5. Future migration runs: pass `SUPABASE_DB_URL` at run time only
   (see `scripts/push-migrations.sh` header).
