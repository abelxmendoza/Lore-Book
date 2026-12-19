import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const migrationsUrl = new URL('../../supabase/migrations/', import.meta.url);
const baseline = readFileSync(
  new URL('20260807040000_production_schema_baseline.sql', migrationsUrl),
  'utf8',
);
const evidencePolicy = readFileSync(
  new URL('20260807040300_optimize_assertion_evidence_rls.sql', migrationsUrl),
  'utf8',
);
const temporalParallelism = readFileSync(
  new URL('20260814043224_temporal_parallelism.sql', migrationsUrl),
  'utf8',
);

test('active migration chain starts from the production schema baseline', () => {
  const files = readdirSync(migrationsUrl)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  assert.deepEqual(files, [
    '20260807040000_production_schema_baseline.sql',
    '20260807040100_narrative_moments_kind_expand.sql',
    '20260807040200_knowledge_kernel_foundation.sql',
    '20260807040300_optimize_assertion_evidence_rls.sql',
    '20260807093500_system_knowledge_content_tracking_explanation.sql',
    '20260814043224_temporal_parallelism.sql',
    '20260814064107_cross_thread_canonical_chronology.sql',
    '20260815000000_organizations_add_software_group_type.sql',
    '20260815010000_organization_relationship_temporal_history.sql',
    '20260816000000_conversation_sessions_primary_entity.sql',
    '20260816010000_entity_timeline_events.sql',
    '20260817000000_entity_timeline_events_org_fields.sql',
    '20260817010000_episodes_primary_entity.sql',
    '20260817020000_character_timeline_events_thread_source.sql',
    '20260817030000_entity_timeline_events_episode_source.sql',
    '20260817042454_episodes_primary_entity.sql',
    '20260817042526_character_timeline_events_episode_source.sql',
    '20260817042542_entity_timeline_events_episode_source.sql',
    '20260817060000_organization_relationship_history_rls.sql',
    '20260817201555_organization_relationship_history_rls.sql',
    '20260820003718_revoke_anon_security_definer_rpcs.sql',
    '20260820010000_character_relationship_history.sql',
    '20260820015515_harden_export_views_and_epiphany_insert.sql',
    '20260821120000_journal_occurrence_nullable.sql',
    '20260821194550_drop_character_timeline_events.sql',
    '20260822100000_suggestion_dismissal_organizations.sql',
    '20260822184817_revoke_anon_security_definer_rpcs.sql',
    '20260822184825_harden_export_views_and_epiphany_insert.sql',
    '20260824173159_enforce_chat_message_session_fk.sql',
    '20260825000000_episodes_primary_entity_organization.sql',
    '20260825023416_suggestion_dismissal_organizations.sql',
    '20260825023542_episodes_primary_entity_organization.sql',
    '20260826000000_household_stays_and_locations.sql',
    '20260826175351_household_stays_and_locations.sql',
    '20260829044443_document_fact_search.sql',
    '20260829102802_narrative_saga_projection_hardening.sql',
    '20260831201558_life_arc_proposals.sql',
    '20260831_romantic_intimacy_log.sql',
    '20261127000000_agent_session_summaries.sql',
    '20261127081307_agent_session_summaries.sql',
    '20261127090000_hivemind.sql',
    '20261127161401_hivemind.sql',
    '20261216213000_mcp_oauth_revocations.sql',
    '20261219010000_timeline_events_and_entry_ir_canon.sql',
  ]);
});

test('temporal relations are tenant-isolated and explicitly granted', () => {
  assert.match(temporalParallelism, /ALTER TABLE public\.canonical_temporal_relations ENABLE ROW LEVEL SECURITY/i);
  assert.match(temporalParallelism, /TO authenticated\s+USING \(\(select auth\.uid\(\)\) = user_id\)/i);
  assert.match(temporalParallelism, /REVOKE ALL ON TABLE public\.canonical_temporal_relations FROM anon/i);
  assert.match(temporalParallelism, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.canonical_temporal_relations TO authenticated/i);
  assert.match(temporalParallelism, /GRANT ALL ON TABLE public\.canonical_temporal_relations TO service_role/i);
});

test('baseline is replayable SQL without data or psql-only commands', () => {
  assert.match(baseline, /CREATE SCHEMA IF NOT EXISTS public/i);
  assert.match(baseline, /CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public/i);
  assert.match(baseline, /CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public/i);
  assert.doesNotMatch(baseline, /^\\(?:un)?restrict\b/m);
  assert.doesNotMatch(baseline, /^(?:INSERT INTO|COPY |UPDATE |DELETE FROM)\b/im);
  assert.doesNotMatch(baseline, /ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin/i);
});

test('baseline retains production RLS and grants', () => {
  assert.match(baseline, /ALTER TABLE public\.characters ENABLE ROW LEVEL SECURITY/i);
  assert.match(baseline, /CREATE POLICY .* ON public\.characters/i);
  assert.match(baseline, /GRANT ALL ON TABLE public\.characters TO authenticated/i);
  assert.doesNotMatch(baseline, /GRANT .* ON TABLE public\.api_rate_limit_buckets TO anon/i);
  assert.doesNotMatch(baseline, /GRANT .* ON TABLE public\.api_rate_limit_buckets TO authenticated/i);
  assert.match(baseline, /GRANT ALL ON TABLE public\.api_rate_limit_buckets TO service_role/i);
});

test('evidence ownership policy uses the optimized auth lookup', () => {
  assert.match(evidencePolicy, /TO authenticated/i);
  assert.match(evidencePolicy, /USING \(\(SELECT auth\.uid\(\)\) = user_id\)/i);
  assert.match(evidencePolicy, /WITH CHECK \(\(SELECT auth\.uid\(\)\) = user_id\)/i);
});
