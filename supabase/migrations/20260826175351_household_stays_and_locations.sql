-- Production ledger alias (no schema changes).
--
-- GitHub Supabase Preview compares schema_migrations.version to filenames in
-- supabase/migrations/. Production recorded this migration at 20260826175351
-- while the canonical repo file remains:
--   20260826000000_household_stays_and_locations.sql
--
-- This file exists so the version check can see 20260826175351. Do not copy or
-- re-run the canonical payload. Do not treat this as permission to
-- supabase db push, migration repair, or apply SQL to production.

DO $production_ledger_alias$
BEGIN
  NULL;
END
$production_ledger_alias$;
